// Public Stats, Standings and Schedule data for the player app (/api/public). No auth, cached.
//   GET /stats/season  the season stats payload (src/shared/stats.ts), 10 min under market:stats:… so every
//                      market: clear (sync jobs, live final stats, completions, panel writes) clears it too.
//                      Sent with an ETag: a browser that already has this version gets 304 and no body.
//   GET /standings     regular-season table (src/game/standings.ts), 60 s under public: (cleared by the sync jobs)
//   GET /schedule      every Round with its Turns and games, 60 s under public: (cleared by Round/Turn writes)
import { createHash } from 'node:crypto';
import { Router } from 'express';
import { prisma } from '../db.js';
import { num } from '../game/fields.js';
import { DEFAULT_COMPETITION } from '../game/rules.js';
import { loadGameSettings } from '../game/settings-routes.js';
import { asUpcoming, loadSimView, notHidden } from '../game/sim-view.js';
import { computeStandings } from '../game/standings.js';
import { cached } from '../lib/cache.js';
import { isAllowedImageUrl } from '../shared/images.js';
import {
  coachPoints,
  STATS_PAYLOAD_VERSION,
  type ScheduleResponse,
  type SeasonStats,
  type StandingsResponse,
  type StatLine,
  type StatsClub,
  type StatsGame,
  type StatsPlayer,
} from '../shared/stats.js';
import { playerSelect, toPlayerView } from '../userteams/state.js';

export const statsRouter = Router();

const STATS_TTL = 600;
const TTL = 60;
const isoDay = (d: Date) => d.toISOString().slice(0, 10);

const clubSelect = { code: true, name: true, abbreviatedName: true, tvCode: true, crestUrl: true } as const;
type ClubRow = { code: string; name: string; abbreviatedName: string | null; tvCode: string | null; crestUrl: string | null };
const toClub = (t: ClubRow): StatsClub => ({
  code: t.code,
  name: t.name,
  shortName: t.abbreviatedName ?? t.name,
  tvCode: t.tvCode,
  crestUrl: isAllowedImageUrl(t.crestUrl) ? t.crestUrl : null,
});

/** The season's clubs: the ones in its schedule. */
async function seasonClubs(season: string): Promise<StatsClub[]> {
  const rows = await prisma.elgTeam.findMany({
    where: { OR: [{ homeGames: { some: { seasonCode: season } } }, { awayGames: { some: { seasonCode: season } } }] },
    select: clubSelect,
    orderBy: { name: 'asc' },
  });
  return rows.map(toClub);
}

/** Builds the payload from the raw box scores, so every synced game counts before the engine scores it. */
// No build time in it: the ETag hashes the body, so the same data must give the same text after every rebuild.
export async function buildSeasonStats(season: string): Promise<SeasonStats> {
  const sim = await loadSimView(season);
  const [clubs, storedGames, turnGames, rounds, gamePlayers, stats] = await Promise.all([
    seasonClubs(season),
    prisma.elgGame.findMany({
      where: { seasonCode: season },
      orderBy: [{ gameday: 'asc' }, { tipOffAt: { sort: 'asc', nulls: 'last' } }, { game: 'asc' }],
      select: {
        gameCode: true,
        gameday: true,
        homeCode: true,
        awayCode: true,
        homeScore: true,
        awayScore: true,
        overtimes: true,
        played: true,
        tipOffAt: true,
        confirmedDate: true,
        confirmedTime: true,
      },
    }),
    prisma.turnGame.findMany({
      where: { game: { seasonCode: season } },
      select: { gameCode: true, turn: { select: { number: true } } },
    }),
    prisma.round.findMany({
      where: { competition: DEFAULT_COMPETITION, seasonCode: season },
      orderBy: { number: 'asc' },
      select: { number: true, name: true, phase: true, turns: { orderBy: { number: 'asc' }, select: { number: true, gameDate: true } } },
    }),
    prisma.player.findMany({
      where: { competition: DEFAULT_COMPETITION, seasonCode: season },
      select: { ...playerSelect(season), initialValue: true },
      orderBy: { id: 'asc' },
    }),
    prisma.elgPlayerGameStat.findMany({
      where: { game: { seasonCode: season, played: true }, ...notHidden(sim) },
      select: {
        gameCode: true,
        playerCode: true,
        isHome: true,
        timePlayed: true,
        points: true,
        fieldGoalsMade2: true,
        fieldGoalsAttempted2: true,
        fieldGoalsMade3: true,
        fieldGoalsAttempted3: true,
        freeThrowsMade: true,
        freeThrowsAttempted: true,
        offensiveRebounds: true,
        defensiveRebounds: true,
        assistances: true,
        steals: true,
        turnovers: true,
        blocksFavour: true,
        blocksAgainst: true,
        foulsCommited: true,
        foulsReceived: true,
        plusMinus: true,
      },
      orderBy: [{ gameCode: 'asc' }, { playerCode: 'asc' }],
    }),
  ]);

  const games = asUpcoming(storedGames, sim);
  const turnOf = new Map(turnGames.map((t) => [t.gameCode, t.turn.number]));
  const gameIndex = new Map(games.map((g, i) => [g.gameCode, i]));
  const outGames: StatsGame[] = games.map((g) => ({
    code: g.gameCode,
    round: g.gameday,
    turn: turnOf.get(g.gameCode) ?? null,
    home: g.homeCode,
    away: g.awayCode,
    homeScore: g.homeScore,
    awayScore: g.awayScore,
    overtimes: g.overtimes,
    played: g.played,
    tipOffAt: g.tipOffAt?.toISOString() ?? null,
    confirmed: g.confirmedDate && g.confirmedTime,
  }));

  const players: StatsPlayer[] = gamePlayers.map((row) => {
    const v = toPlayerView(row, sim);
    const initialValue = num(row.initialValue);
    return {
      id: v.id,
      code: v.code,
      surname: v.surname,
      firstName: v.firstName,
      position: v.position,
      club: v.teamCode,
      price: v.price,
      initialValue,
      plus: v.price !== null && initialValue !== null ? Math.round((v.price - initialValue) * 10) / 10 : null,
      availabilityStatus: v.availabilityStatus,
      availability: v.availability,
      active: v.active,
      headshotUrl: v.headshotUrl,
    };
  });
  const playerIndex = new Map(players.map((p, i) => [p.code, i]));

  const lines: StatLine[] = [];
  for (const s of stats) {
    const g = gameIndex.get(s.gameCode);
    if (g === undefined) continue;
    lines.push([
      g,
      playerIndex.get(s.playerCode) ?? -1,
      s.isHome ? 1 : 0,
      s.timePlayed,
      s.points,
      s.fieldGoalsMade2,
      s.fieldGoalsAttempted2,
      s.fieldGoalsMade3,
      s.fieldGoalsAttempted3,
      s.freeThrowsMade,
      s.freeThrowsAttempted,
      s.offensiveRebounds,
      s.defensiveRebounds,
      s.assistances,
      s.steals,
      s.turnovers,
      s.blocksFavour,
      s.blocksAgainst,
      s.foulsCommited,
      s.foulsReceived,
      s.plusMinus,
    ]);
  }

  // Head coaches: every played game of their current club (the official site scores coaches the same way).
  const coachLines: [number, number, number][] = [];
  players.forEach((p, pi) => {
    if (p.position !== 'HC') return;
    outGames.forEach((g, gi) => {
      if (!g.played || g.homeScore === null || g.awayScore === null) return;
      if (g.home === p.club) coachLines.push([gi, pi, coachPoints(g.homeScore, g.awayScore, g.overtimes)]);
      else if (g.away === p.club) coachLines.push([gi, pi, coachPoints(g.awayScore, g.homeScore, g.overtimes)]);
    });
  });

  return {
    version: STATS_PAYLOAD_VERSION,
    season,
    clubs,
    rounds: rounds.map((r) => ({ number: r.number, name: r.name, phase: r.phase, turns: r.turns.map((t) => ({ number: t.number, gameDate: isoDay(t.gameDate) })) })),
    games: outGames,
    players,
    lines,
    coachLines,
  };
}

/** The payload as stored: its JSON text and the ETag of that text. */
interface StoredStats {
  etag: string;
  body: string;
}

export function statsEtag(body: string): string {
  return `"s${STATS_PAYLOAD_VERSION}-${createHash('sha1').update(body).digest('base64url')}"`;
}

/**
 * Whether the request's If-None-Match names this ETag. Compared here rather than with Express's req.fresh: a
 * fetch() that sets If-None-Match itself also sends Cache-Control: no-cache, and req.fresh then never matches.
 */
export function etagMatches(header: string | undefined, etag: string): boolean {
  if (!header) return false;
  return header.split(',').some((tag) => tag.trim().replace(/^W\//, '') === etag);
}

/** Builds running on this instance, by cache key: requests that miss the cache together share one build. */
const building = new Map<string, Promise<StoredStats>>();

export async function loadSeasonStats(): Promise<StoredStats> {
  const { seasonCode } = await loadGameSettings();
  // The version is in the key: after a deploy that changes the shape, no instance serves a copy of the old one.
  const key = `market:stats:v${STATS_PAYLOAD_VERSION}:${DEFAULT_COMPETITION}:${seasonCode}`;
  return cached<StoredStats>(key, STATS_TTL, () => {
    let build = building.get(key);
    if (!build) {
      build = buildSeasonStats(seasonCode)
        .then((stats) => {
          const body = JSON.stringify(stats);
          return { etag: statsEtag(body), body };
        })
        .finally(() => building.delete(key));
      building.set(key, build);
    }
    return build;
  });
}

statsRouter.get('/stats/season', async (req, res) => {
  const { etag, body } = await loadSeasonStats();
  // Public sports data: the browser may keep it but must ask again each time (the ETag answers 304 when unchanged).
  res.set('Cache-Control', 'private, no-cache');
  res.set('ETag', etag);
  if (etagMatches(req.get('If-None-Match'), etag)) {
    res.status(304).end();
    return;
  }
  res.type('application/json').send(body);
});

// ---------------------------------------------------------------------------
// GET /standings
// ---------------------------------------------------------------------------

export async function standingsData(): Promise<StandingsResponse> {
  return cached<StandingsResponse>('public:standings', TTL, async () => {
    const { seasonCode } = await loadGameSettings();
    const sim = await loadSimView(seasonCode);
    const [clubs, storedGames] = await Promise.all([
      seasonClubs(seasonCode),
      prisma.elgGame.findMany({
        where: { seasonCode, round: 'RS' },
        select: {
          gameCode: true,
          homeCode: true,
          awayCode: true,
          homeScore: true,
          awayScore: true,
          overtimes: true,
          homeOtPoints: true,
          awayOtPoints: true,
          played: true,
          tipOffAt: true,
          date: true,
          game: true,
        },
      }),
    ]);
    const rows = computeStandings(
      clubs.map((c) => c.code),
      asUpcoming(storedGames, sim).map((g) => ({
        home: g.homeCode,
        away: g.awayCode,
        homeScore: g.homeScore,
        awayScore: g.awayScore,
        overtimes: g.overtimes,
        homeOtPoints: g.homeOtPoints,
        awayOtPoints: g.awayOtPoints,
        played: g.played,
        // The game number breaks ties between games of the same day.
        when: (g.tipOffAt ?? g.date).getTime() + g.game,
      })),
    );
    const lastRound = await prisma.elgGame.aggregate({ where: { seasonCode, round: 'RS', played: true, ...notHidden(sim) }, _max: { gameday: true } });
    return { season: seasonCode, afterRound: lastRound._max.gameday ?? null, clubs, rows };
  });
}

statsRouter.get('/standings', async (_req, res) => {
  res.json(await standingsData());
});

// ---------------------------------------------------------------------------
// GET /schedule
// ---------------------------------------------------------------------------

export async function scheduleData(): Promise<ScheduleResponse> {
  return cached<ScheduleResponse>('public:schedule', TTL, async () => {
    const settings = await loadGameSettings();
    const season = settings.seasonCode;
    const sim = await loadSimView(season);
    const [clubs, rounds] = await Promise.all([
      seasonClubs(season),
      prisma.round.findMany({
        where: { competition: DEFAULT_COMPETITION, seasonCode: season },
        orderBy: { number: 'asc' },
        select: {
          number: true,
          name: true,
          phase: true,
          status: true,
          turns: {
            orderBy: { number: 'asc' },
            select: {
              number: true,
              gameDate: true,
              lockAt: true,
              games: {
                select: {
                  outcome: true,
                  game: {
                    select: {
                      gameCode: true,
                      homeCode: true,
                      awayCode: true,
                      homeScore: true,
                      awayScore: true,
                      overtimes: true,
                      played: true,
                      tipOffAt: true,
                      confirmedDate: true,
                      confirmedTime: true,
                    },
                  },
                },
              },
            },
          },
        },
      }),
    ]);
    const byTipOff = (a: { tipOffAt: string | null; code: string }, b: { tipOffAt: string | null; code: string }) =>
      (a.tipOffAt ?? '9999').localeCompare(b.tipOffAt ?? '9999') || a.code.localeCompare(b.code);
    return {
      season,
      currentRound: settings.currentRound?.number ?? null,
      clubs,
      rounds: rounds.map((r) => ({
        number: r.number,
        name: r.name,
        phase: r.phase,
        status: r.status,
        turns: r.turns.map((t) => ({
          number: t.number,
          gameDate: isoDay(t.gameDate),
          lockAt: t.lockAt?.toISOString() ?? null,
          games: t.games
            .map(({ outcome, game }) => ({ outcome, g: asUpcoming([game], sim)[0]! }))
            .map(({ outcome, g }) => ({
              code: g.gameCode,
              home: g.homeCode,
              away: g.awayCode,
              homeScore: g.homeScore,
              awayScore: g.awayScore,
              overtimes: g.overtimes,
              played: g.played,
              outcome,
              tipOffAt: g.tipOffAt?.toISOString() ?? null,
              confirmed: g.confirmedDate && g.confirmedTime,
            }))
            .sort(byTipOff),
        })),
      })),
    };
  });
}

statsRouter.get('/schedule', async (_req, res) => {
  res.json(await scheduleData());
});
