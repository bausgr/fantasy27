// One injury run: fetch → parse → match → write, all or nothing.
// Safety: fewer than MIN_CLUBS clubs or no rows parsed stops the run with an error and changes nothing (a broken or
// changed page would otherwise set every player to Ready).
// Writes, in one transaction: the report rows (replacing the last run's), then the availability of every game player
// whose source is SCRAPER: the status of his matched row, or READY when he isn't listed. ADMIN players are left
// alone. availability_updated_at changes only with the status. `locked` is ignored (it belongs to the sync and the
// build job). A failed run records its error on game_settings and throws.
import type { Db } from '../db.js';
import type { AvailabilityStatus } from '../generated/prisma/client.js';
import { DEFAULT_COMPETITION } from '../game/rules.js';
import { invalidate } from '../lib/cache.js';
import { createFetchHtml, type FetchHtml } from './fetch.js';
import { matchClub, matchPlayer, normalizeName } from './match.js';
import { parseInjuryReport } from './parse.js';

export const MIN_CLUBS = 15;

export interface InjuryRunResult {
  clubs: number;
  rows: number;
  matched: number;
  unmatched: number;
  /** Game players whose status changed. */
  changed: number;
  sourceUpdatedAt: string | null;
}

/** Worst status first, so a player listed twice keeps the more serious one. */
const SEVERITY: Record<AvailabilityStatus, number> = {
  OUT: 6,
  DOUBTFUL: 5,
  UNCERTAIN: 4,
  QUESTIONABLE: 3,
  GAME_TIME: 2,
  EXPECTED: 1,
  READY: 0,
};

/** The more serious of two statuses. */
export const worseStatus = (a: AvailabilityStatus, b: AvailabilityStatus) => (SEVERITY[b] > SEVERITY[a] ? b : a);

const shortError = (err: unknown) => (err instanceof Error ? err.message : String(err)).split('\n')[0]!.slice(0, 500);

export async function runInjuries(db: Db, options: { fetchHtml?: FetchHtml; now?: Date } = {}): Promise<InjuryRunResult> {
  const now = options.now ?? new Date();
  const fetchHtml = options.fetchHtml ?? createFetchHtml();
  try {
    const settings = await db.gameSettings.findUnique({ where: { competition: DEFAULT_COMPETITION }, select: { seasonCode: true } });
    if (!settings) throw new Error('No game settings yet.');
    const season = settings.seasonCode;

    const page = parseInjuryReport(await fetchHtml());
    const rowCount = page.clubs.reduce((s, c) => s + c.rows.length, 0);
    if (page.clubs.length < MIN_CLUBS || rowCount === 0) {
      throw new Error(`The report looks broken (${page.clubs.length} clubs, ${rowCount} rows): nothing changed.`);
    }

    const [clubs, players, aliases] = await Promise.all([
      db.elgTeam.findMany({
        where: { OR: [{ homeGames: { some: { seasonCode: season } } }, { awayGames: { some: { seasonCode: season } } }] },
        select: { code: true, name: true, abbreviatedName: true },
      }),
      db.player.findMany({
        where: { competition: DEFAULT_COMPETITION, seasonCode: season },
        select: { id: true, teamCode: true, availabilityStatus: true, availabilitySource: true, elgPlayer: { select: { name: true } } },
      }),
      db.injuryAlias.findMany({ where: { competition: DEFAULT_COMPETITION }, select: { teamCode: true, nameKey: true, playerId: true } }),
    ]);
    const matchClubs = clubs.map((c) => ({ code: c.code, name: c.name, shortName: c.abbreviatedName }));
    const matchPlayers = players.map((p) => ({ id: p.id, club: p.teamCode, name: p.elgPlayer.name }));
    const aliasesByClub = new Map<string, Map<string, number>>();
    for (const a of aliases) {
      const map = aliasesByClub.get(a.teamCode) ?? new Map<string, number>();
      map.set(a.nameKey, a.playerId);
      aliasesByClub.set(a.teamCode, map);
    }

    const target = new Map<number, AvailabilityStatus>();
    const reportRows = page.clubs.flatMap((club) => {
      const teamCode = matchClub(club.slug, club.name, matchClubs);
      return club.rows.map((row) => {
        const match = teamCode ? matchPlayer(row.playerName, teamCode, matchPlayers, aliasesByClub.get(teamCode)) : null;
        if (match) {
          target.set(match.playerId, worseStatus(target.get(match.playerId) ?? 'READY', row.status));
        }
        return {
          competition: DEFAULT_COMPETITION,
          seasonCode: season,
          teamName: club.name.slice(0, 200),
          teamCode,
          positionText: row.position?.slice(0, 20) ?? null,
          playerName: row.playerName.slice(0, 200),
          status: row.status,
          statusText: row.statusText.slice(0, 50),
          roundText: row.roundText?.slice(0, 100) ?? null,
          comments: row.comments,
          playerId: match?.playerId ?? null,
          scrapedAt: now,
        };
      });
    });

    const updates = players
      .filter((p) => p.availabilitySource === 'SCRAPER')
      .map((p) => ({ id: p.id, status: target.get(p.id) ?? ('READY' as const), was: p.availabilityStatus }))
      .filter((u) => u.status !== u.was);

    await db.$transaction(async (tx) => {
      // The settings row first: its row lock makes a second run (the tick's and Run now at once) wait until this one
      // commits, so its delete then sees these rows and the report never holds two runs' rows.
      await tx.gameSettings.update({
        where: { competition: DEFAULT_COMPETITION },
        data: { injuryLastRunAt: now, injuryError: null, injurySourceUpdatedAt: page.updatedAt },
      });
      await tx.injuryReport.deleteMany({ where: { competition: DEFAULT_COMPETITION, seasonCode: season } });
      await tx.injuryReport.createMany({ data: reportRows });
      // One write per (old, new) status pair, and only rows still the scraper's with the status read above: an
      // admin edit made meanwhile wins.
      const groups = new Map<string, { was: AvailabilityStatus; status: AvailabilityStatus; ids: number[] }>();
      for (const u of updates) {
        const key = `${u.was}>${u.status}`;
        const group = groups.get(key) ?? { was: u.was, status: u.status, ids: [] };
        group.ids.push(u.id);
        groups.set(key, group);
      }
      for (const g of groups.values()) {
        await tx.player.updateMany({
          where: { id: { in: g.ids }, availabilitySource: 'SCRAPER', availabilityStatus: g.was },
          data: { availabilityStatus: g.status, availabilityUpdatedAt: now },
        });
      }
    }, { timeout: 30_000 });
    // Always: the comments are shown too, and they change without the status.
    await invalidate('market:');

    const matched = reportRows.filter((r) => r.playerId !== null).length;
    return {
      clubs: page.clubs.length,
      rows: reportRows.length,
      matched,
      unmatched: reportRows.length - matched,
      changed: updates.length,
      sourceUpdatedAt: page.updatedAt?.toISOString() ?? null,
    };
  } catch (err) {
    try {
      await db.gameSettings.updateMany({
        where: { competition: DEFAULT_COMPETITION },
        data: { injuryLastRunAt: now, injuryError: shortError(err) },
      });
    } catch (recordErr) {
      console.error('Injury run: could not record the error:', recordErr);
    }
    throw err;
  }
}

/** The name key an alias is stored under (the report name, normalised). */
export const aliasKey = (reportName: string) => normalizeName(reportName);
