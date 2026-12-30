// The live poller (Phase 6). It fetches ONLY the current Turn's games that have tipped off, two small calls per game:
// the header (is it over?) and the numbers. While the game is on these come from the live site's box score, because
// the header and the stats of api-live.euroleague.net stay at 0-0 until the end (seen on 2026-12-29); once the header
// says played, from api-live. Without numbers nothing is stored, so a failed fetch never puts a game back to 0-0.
// Snapshots go into the insert-only elg_live_games and elg_live_stats (nothing is overwritten); the elg_games score
// and status follow them unless the row is locked. A game that reports final keeps being fetched for the grace period
// (live_grace_minutes), then its final stats are written through the normal sync path for that game only.
import type { Db } from '../db.js';
import type { EuroleagueApi } from '../euroleague/client.js';
import type { ApiGameStats, ApiLiveBoxscore, ApiSeasonGame } from '../euroleague/schemas.js';
import { DEFAULT_COMPETITION } from '../game/rules.js';
import { describeError } from '../sync/errors.js';
import { extraPeriodCount, overtimePoints } from '../sync/mappers.js';
import { syncGameStats } from '../sync/stats.js';

export interface LiveResult {
  /** Games fetched live this run. */
  games: number;
  /** Stat lines stored as snapshots. */
  lines: number;
  /** Games that reported final for the first time. */
  finals: string[];
  /** Games whose final stats were written (grace period over). */
  finalStats: string[];
  /** One line per game that failed (also kept in game_settings.live_error). */
  errors: string[];
}

const MINUTE = 60_000;

const liveScore = (value: number | null | undefined) => (typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : null);

/** One game's score as stored: on elg_live_games and elg_games. */
interface Score {
  homeScore: number | null;
  awayScore: number | null;
  overtimes: number;
  homeOtPoints: number;
  awayOtPoints: number;
}
interface Clubs {
  homeCode: string;
  awayCode: string;
}

const headerScore = (header: ApiSeasonGame): Score => ({
  homeScore: liveScore(header.local.score),
  awayScore: liveScore(header.road.score),
  overtimes: extraPeriodCount(header.local, header.road),
  homeOtPoints: overtimePoints(header.local),
  awayOtPoints: overtimePoints(header.road),
});

/** The score in the live box score: the sum of each side's quarters and overtimes (Extra1, Extra2, …). */
export function boxscoreScore(box: ApiLiveBoxscore): Score {
  const sides = box.ByQuarter.map((quarters) => {
    const periods = Object.entries(quarters).flatMap(([key, value]) => (/^(Quarter|Extra)\d+$/.test(key) && typeof value === 'number' ? [{ extra: key.startsWith('Extra'), value }] : []));
    const extra = periods.filter((p) => p.extra);
    const sum = (list: typeof periods) => list.reduce((total, p) => total + p.value, 0);
    return { score: sum(periods), ot: sum(extra), overtimes: extra.length };
  });
  const [home, away] = [sides[0]!, sides[1]!];
  return { homeScore: home.score, awayScore: away.score, overtimes: Math.max(home.overtimes, away.overtimes), homeOtPoints: home.ot, awayOtPoints: away.ot };
}

/** The live box score's players as snapshot lines (without the game and the time). */
export function boxscoreLines(box: ApiLiveBoxscore, clubs: Clubs) {
  return box.Stats.flatMap((side, i) =>
    side.PlayersStats.map((p) => ({
      playerCode: p.Player_ID,
      teamCode: i === 0 ? clubs.homeCode : clubs.awayCode,
      isHome: i === 0,
      timePlayed: p.Minutes,
      valuation: p.Valuation,
      points: p.Points,
      totalRebounds: p.TotalRebounds,
      assistances: p.Assistances,
      steals: p.Steals,
      blocksFavour: p.BlocksFavour,
      foulsReceived: p.FoulsReceived,
      turnovers: p.Turnovers,
      blocksAgainst: p.BlocksAgainst,
      foulsCommited: p.FoulsCommited,
      fieldGoalsMade2: p.FieldGoalsMade2,
      fieldGoalsAttempted2: p.FieldGoalsAttempted2,
      fieldGoalsMade3: p.FieldGoalsMade3,
      fieldGoalsAttempted3: p.FieldGoalsAttempted3,
      freeThrowsMade: p.FreeThrowsMade,
      freeThrowsAttempted: p.FreeThrowsAttempted,
    })),
  );
}

/** The same lines from the stats of api-live.euroleague.net. */
function statsLines(stats: ApiGameStats, clubs: Clubs) {
  const sides = [
    { lines: stats.local.players, teamCode: clubs.homeCode, isHome: true },
    { lines: stats.road.players, teamCode: clubs.awayCode, isHome: false },
  ];
  return sides.flatMap((side) =>
    side.lines.map(({ player, stats: s }) => ({
      playerCode: player.person.code,
      teamCode: side.teamCode,
      isHome: side.isHome,
      timePlayed: s.timePlayed,
      valuation: s.valuation,
      points: s.points,
      totalRebounds: s.totalRebounds,
      assistances: s.assistances,
      steals: s.steals,
      blocksFavour: s.blocksFavour,
      foulsReceived: s.foulsReceived,
      turnovers: s.turnovers,
      blocksAgainst: s.blocksAgainst,
      foulsCommited: s.foulsCommited,
      fieldGoalsMade2: s.fieldGoalsMade2,
      fieldGoalsAttempted2: s.fieldGoalsAttempted2,
      fieldGoalsMade3: s.fieldGoalsMade3,
      fieldGoalsAttempted3: s.fieldGoalsAttempted3,
      freeThrowsMade: s.freeThrowsMade,
      freeThrowsAttempted: s.freeThrowsAttempted,
    })),
  );
}

/** One poll of the current Turn. Never throws for a single game: failures are collected in `errors`. */
export async function pollLive(db: Db, api: EuroleagueApi, now: Date = new Date()): Promise<LiveResult> {
  const result: LiveResult = { games: 0, lines: 0, finals: [], finalStats: [], errors: [] };
  const settings = await db.gameSettings.findUnique({
    where: { competition: DEFAULT_COMPETITION },
    select: { seasonCode: true, currentTurnId: true, liveGraceMinutes: true },
  });
  if (!settings?.currentTurnId) return result;
  const graceMs = settings.liveGraceMinutes * MINUTE;

  const games = await db.turnGame.findMany({
    where: { turnId: settings.currentTurnId, outcome: 'PLAYED', statsFinalAt: null, game: { tipOffAt: { lte: now } } },
    select: {
      gameCode: true,
      finalAt: true,
      game: { select: { game: true, seasonCode: true, homeCode: true, awayCode: true, locked: true } },
    },
    orderBy: { gameCode: 'asc' },
  });

  for (const tg of games) {
    const { game } = tg;
    try {
      // Grace period over: the final stats, once, through the sync path. Retried next tick if the API has none yet.
      if (tg.finalAt && now.getTime() - new Date(tg.finalAt).getTime() >= graceMs) {
        const rows = await syncGameStats(db, api, game.seasonCode, { gameCode: tg.gameCode, game: game.game, homeCode: game.homeCode, awayCode: game.awayCode });
        if (rows !== null) {
          await db.turnGame.update({ where: { gameCode: tg.gameCode }, data: { statsFinalAt: now } });
          result.finalStats.push(tg.gameCode);
        }
        continue;
      }

      const header = await api.getGame(game.seasonCode, game.game);
      const box = header?.played ? null : await api.getLiveBoxscore(game.seasonCode, game.game);
      if (box?.Stats[0]?.PlayersStats[0]?.Team === game.awayCode) throw new Error('the live box score has the clubs the other way round');
      // Without the live box score, the header counts once it is final or has points of its own.
      const fromHeader = header && (header.played || (header.local.score ?? 0) > 0 || (header.road.score ?? 0) > 0) ? headerScore(header) : null;
      const score = box ? boxscoreScore(box) : fromHeader;
      if (score) {
        const { homeScore, awayScore, overtimes } = score;
        const gameStatus = header?.gameStatus ?? null;
        await db.elgLiveGame.create({ data: { gameCode: tg.gameCode, fetchedAt: now, homeScore, awayScore, gameStatus, overtimes } });
        if (!game.locked) {
          await db.elgGame.update({
            where: { gameCode: tg.gameCode },
            data: { ...score, gameStatus, ...(header?.played && { played: true }) },
          });
        }
      }
      if (header?.played && !tg.finalAt) {
        await db.turnGame.update({ where: { gameCode: tg.gameCode }, data: { finalAt: now } });
        result.finals.push(tg.gameCode);
      }

      const stats = box || !fromHeader ? null : await api.getGameStats(game.seasonCode, game.game);
      const lines = box ? boxscoreLines(box, game) : stats ? statsLines(stats, game) : [];
      if (lines.length > 0) await db.elgLiveStat.createMany({ data: lines.map((line) => ({ gameCode: tg.gameCode, fetchedAt: now, ...line })) });
      result.lines += lines.length;
      result.games += 1;
    } catch (error) {
      result.errors.push(`${tg.gameCode}: ${describeError(error).split('\n')[0]}`);
    }
  }

  // The poll's end (never before its start): the tick's next claim counts the interval from here, so a slow poll is
  // only overlapped by the next one when it alone takes longer than the whole interval.
  const endedAt = new Date(Math.max(now.getTime(), Date.now()));
  await db.gameSettings.update({
    where: { competition: DEFAULT_COMPETITION },
    data: { lastLivePollAt: endedAt, liveError: result.errors.length > 0 ? result.errors.join('; ').slice(0, 1000) : null },
  });
  return result;
}

/** Whether every game of the Turn is over: final, or postponed/cancelled. A Turn without games never is. */
export async function allGamesFinal(db: Db, turnId: number): Promise<boolean> {
  const games = await db.turnGame.findMany({ where: { turnId }, select: { outcome: true, finalAt: true } });
  return games.length > 0 && games.every((g) => g.outcome !== 'PLAYED' || g.finalAt !== null);
}

/**
 * What still stops "Complete Turn": played games without their final stats (stats_synced_at; the same check as
 * f27_complete_turn). Empty when completion can start.
 */
export async function completionBlockers(db: Db, turnId: number): Promise<string[]> {
  const games = await db.turnGame.findMany({
    where: { turnId },
    select: { gameCode: true, outcome: true, statsFinalAt: true, game: { select: { statsSyncedAt: true } } },
    orderBy: { gameCode: 'asc' },
  });
  if (games.length === 0) return ['This Turn has no games.'];
  const blockers: string[] = [];
  for (const g of games) {
    if (g.outcome !== 'PLAYED') continue;
    if (g.game.statsSyncedAt === null) blockers.push(`${g.gameCode}: no final stats yet.`);
    // Stats written by the sync at the final whistle aren't final yet: completion waits for the engine's write after
    // the grace period (or Re-fetch final stats), so the API's late corrections are in. Completion can't be undone.
    else if (g.statsFinalAt === null)
      blockers.push(`${g.gameCode}: final stats not confirmed yet (the grace period after the final whistle is still running, or use Re-fetch final stats).`);
  }
  return blockers;
}
