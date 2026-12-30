// Phase 6 engine in TS, against fakes (no database, no network): the exact-second lock, the TS scoring port
// (same coach bands and multipliers as the SQL engine), the live poller (current Turn only, insert-only
// snapshots, locked rows kept, grace period), the tick's steps and its single-runner lock, the ticker switch,
// the cron secret check and the Round reminders (once per user and Round, 24 h before the first lock).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cronAuthorized } from '../src/engine/cron-routes.js';
import { allGamesFinal, boxscoreScore, completionBlockers, pollLive } from '../src/engine/live.js';
import { lineupScores } from '../src/engine/live-scores.js';
import { claimRoundReminders, deliverRoundReminders, formatDeadline, REMINDER_LEAD_MS, resetReminderPause, sendRoundReminders } from '../src/engine/reminders.js';
import { effectiveStatus, lockReached } from '../src/engine/status.js';
import { runTick, TICK_CLAIM_TIMEOUT_MS, TICK_LOCK_KEY, tickClaims, tickSteps } from '../src/engine/tick.js';
import { startTicker, tickerEnabled } from '../src/engine/ticker.js';
import { gameStatsResponseSchema, liveBoxscoreSchema, seasonGameSchema } from '../src/euroleague/schemas.js';
import { coachScore, lineupPoints } from '../src/game/scoring.js';
import { clearMemoryCache } from '../src/lib/cache.js';
import { createFakeApi } from './fakes.js';
import { fixtureJson } from './helpers.js';

const syncGameStats = vi.hoisted(() => vi.fn());
vi.mock('../src/sync/stats.js', () => ({ syncGameStats }));
const sendEmail = vi.hoisted(() => vi.fn(async (): Promise<'sent' | 'refused' | 'failed'> => 'sent'));
vi.mock('../src/lib/email/index.js', () => ({ sendEmail }));
// The ticker and the cron route import the shared client; these tests pass their own fakes instead.
vi.mock('../src/db.js', () => ({ prisma: {} }));

const NOW = new Date('2026-12-17T19:00:00Z');
const minutes = (n: number) => new Date(NOW.getTime() + n * 60_000);

type Fn = ReturnType<typeof vi.fn>;
const model = () => ({ findUnique: vi.fn(), findFirst: vi.fn(), findMany: vi.fn(), create: vi.fn(), createMany: vi.fn(), update: vi.fn(), updateMany: vi.fn(), deleteMany: vi.fn(), count: vi.fn() });
const MODELS = ['gameSettings', 'turnGame', 'turn', 'elgLiveGame', 'elgLiveStat', 'elgGame', 'user', 'roundReminderLog', 'job'] as const;
type Fake = Record<(typeof MODELS)[number], ReturnType<typeof model>> & { $queryRaw: Fn; $executeRaw: Fn; $transaction: Fn };
function fakeDb(): Fake {
  const db = {} as Fake;
  for (const name of MODELS) db[name] = model();
  db.$queryRaw = vi.fn(async () => []);
  db.$executeRaw = vi.fn(async () => 0);
  db.$transaction = vi.fn(async (fn: (tx: unknown) => unknown) => fn(db));
  return db;
}
const asDb = (db: Fake) => db as never;

beforeEach(() => {
  clearMemoryCache();
  syncGameStats.mockReset();
  sendEmail.mockReset().mockResolvedValue('sent');
  resetReminderPause();
});

// ---------------------------------------------------------------------------

describe('clearEngineCaches', () => {
  it('clears the settings before the data built from them, so no request can store the old status again', async () => {
    const order: string[] = [];
    vi.doMock('../src/lib/cache.js', () => ({
      invalidate: async (prefix: string) => {
        order.push(`${prefix} start`);
        await new Promise((resolve) => setTimeout(resolve, 5));
        order.push(`${prefix} end`);
      },
    }));
    vi.resetModules();
    try {
      const { clearEngineCaches } = await import('../src/engine/sql.js');
      await clearEngineCaches();
    } finally {
      vi.doUnmock('../src/lib/cache.js');
      vi.resetModules();
    }
    expect(order.slice(0, 2)).toEqual(['settings: start', 'settings: end']);
    expect(order.filter((o) => o.endsWith('end')).sort()).toEqual(['live: end', 'market: end', 'public: end', 'rank-before: end', 'rank: end', 'settings: end']);
  });
});

describe('effectiveStatus: the exact-second lock', () => {
  const lockAt = new Date('2026-12-17T19:30:00Z');
  it('locks an open status at the lock second, not a millisecond before', () => {
    expect(effectiveStatus({ status: 'TRADES_OPEN', currentTurn: { lockAt } }, new Date(lockAt.getTime() - 1))).toBe('TRADES_OPEN');
    expect(effectiveStatus({ status: 'TRADES_OPEN', currentTurn: { lockAt } }, lockAt)).toBe('GAME_LOCKED');
    expect(effectiveStatus({ status: 'SUBS_OPEN', currentTurn: { lockAt: lockAt.toISOString() } }, minutes(60))).toBe('GAME_LOCKED');
  });
  it('keeps locked statuses, and an open status without a lock time or Turn', () => {
    expect(effectiveStatus({ status: 'CHECK_LIVE_SCORES', currentTurn: { lockAt } }, minutes(600))).toBe('CHECK_LIVE_SCORES');
    expect(effectiveStatus({ status: 'TRADES_OPEN', currentTurn: { lockAt: null } }, NOW)).toBe('TRADES_OPEN');
    expect(effectiveStatus({ status: 'SUBS_OPEN', currentTurn: null }, NOW)).toBe('SUBS_OPEN');
    expect(lockReached(undefined, NOW)).toBe(false);
  });
});

describe('TS scoring (same rules as the SQL engine)', () => {
  it.each([
    [80, 75, 0, 10], [80, 70, 0, 10], [81, 70, 0, 20], [90, 70, 0, 20], [91, 70, 0, 25],
    [70, 75, 0, -5], [70, 80, 0, -5], [70, 81, 0, -10], [70, 90, 0, -10], [70, 91, 0, -20],
    [100, 75, 1, 10], [75, 100, 2, -5],
  ])('coach %i–%i (%i OT) → %i', (own, opp, ot, expected) => {
    expect(coachScore(own, opp, ot)).toBe(expected);
  });
  it('gives a coach 0 without a result or on a tie', () => {
    expect(coachScore(null, 70)).toBe(0);
    expect(coachScore(70, 70)).toBe(0);
  });
  it('doubles the captain (not on a postponed game\'s average), halves the bench, rounds half away from zero', () => {
    expect(lineupPoints(19.8, 'STARTER', true)).toBe(39.6);
    expect(lineupPoints(15, 'STARTER', true, 'POSTPONED')).toBe(15);
    expect(lineupPoints(15, 'STARTER', true, 'CANCELLED')).toBe(30);
    expect(lineupPoints(20.9, 'BENCH', false)).toBe(10.5);
    expect(lineupPoints(-2.7, 'BENCH', false)).toBe(-1.4);
    expect(lineupPoints(7, 'SIXTH', false)).toBe(7);
    expect(lineupPoints(10, 'COACH', false)).toBe(10);
  });
  it('totals a lineup from the rounded slot points; slots without a score stay null', () => {
    const scored = lineupScores(
      { captainPlayerId: 1, slots: [
        { slot: 1, position: 'G', role: 'STARTER', playerId: 1 },
        { slot: 4, position: 'G', role: 'BENCH', playerId: 4 },
        { slot: 5, position: 'F', role: 'STARTER', playerId: 11 },
      ] },
      { turnId: 7, final: false, players: { '1': { base: 19.8, dnp: false, outcome: 'PLAYED' }, '4': { base: 20.9, dnp: false, outcome: 'PLAYED' } } },
    );
    expect(scored.slots.map((s) => s.points)).toEqual([39.6, 10.5, null]);
    expect(scored.total).toBe(50.1);
  });
});

// ---------------------------------------------------------------------------

const header = (over: Record<string, unknown> = {}) =>
  seasonGameSchema.parse({ ...(fixtureJson('games-v2.json') as { data: unknown[] }).data[0] as object, played: false, gameStatus: 'Live', ...over });
const stats = gameStatsResponseSchema.parse(fixtureJson('stats.json'));
const statLines = stats.local.players.length + stats.road.players.length;

/** The live site's box score as it answers during a game: quarters so far, one player per side. */
const livePlayer = (code: string, team: string, over: Record<string, unknown> = {}) => ({
  Player_ID: `P${code}   `, Team: `${team}  `, Minutes: '12:34', Points: 9, FieldGoalsMade2: 3, FieldGoalsAttempted2: 4, FieldGoalsMade3: 1, FieldGoalsAttempted3: 2, FreeThrowsMade: 0,
  FreeThrowsAttempted: 1, TotalRebounds: 5, Assistances: 2, Steals: 1, Turnovers: 1, BlocksFavour: 0, BlocksAgainst: 0, FoulsCommited: 2, FoulsReceived: 3, Valuation: 14, ...over,
});
const boxscore = (over: Record<string, unknown> = {}) =>
  liveBoxscoreSchema.parse({
    Live: true,
    ByQuarter: [{ Team: 'BARCELONA', Quarter1: 20, Quarter2: 11, Quarter3: 0, Quarter4: 0 }, { Team: 'PARTIZAN', Quarter1: 18, Quarter2: 15, Quarter3: 0, Quarter4: 0 }],
    Stats: [{ PlayersStats: [livePlayer('013506', 'BAR')] }, { PlayersStats: [livePlayer('001234', 'PAR', { Minutes: 'DNP', Points: 0 })] }],
    ...over,
  });

const turnGame = (code: string, over: Record<string, unknown> = {}) => ({
  gameCode: code,
  finalAt: null,
  game: { game: Number(code.split('_')[1]), seasonCode: 'E2026', homeCode: 'BAR', awayCode: 'PAR', locked: false },
  ...over,
});

describe('pollLive', () => {
  let db: Fake;
  beforeEach(() => {
    db = fakeDb();
    db.gameSettings.findUnique.mockResolvedValue({ seasonCode: 'E2026', currentTurnId: 7, liveGraceMinutes: 30 });
  });

  it('asks only for the current Turn\'s played games that have tipped off and still lack final stats', async () => {
    db.turnGame.findMany.mockResolvedValue([]);
    await pollLive(asDb(db), createFakeApi({}), NOW);
    expect(db.turnGame.findMany.mock.calls[0]![0].where).toEqual({ turnId: 7, outcome: 'PLAYED', statsFinalAt: null, game: { tipOffAt: { lte: NOW } } });
  });

  it('records the poll\'s end as the last poll, so the next claim counts the interval from there', async () => {
    db.turnGame.findMany.mockResolvedValue([]);
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      // A poll that started at NOW and ended 90 s later.
      vi.setSystemTime(new Date(NOW.getTime() + 90_000));
      await pollLive(asDb(db), createFakeApi({}), NOW);
      expect(db.gameSettings.update).toHaveBeenCalledWith({ where: { competition: 'E' }, data: { lastLivePollAt: new Date(NOW.getTime() + 90_000), liveError: null } });
      // Never before the poll's own start (a test or a server clock behind the tick's `now`).
      vi.setSystemTime(new Date(NOW.getTime() - 60_000));
      await pollLive(asDb(db), createFakeApi({}), NOW);
      expect(db.gameSettings.update).toHaveBeenLastCalledWith({ where: { competition: 'E' }, data: { lastLivePollAt: NOW, liveError: null } });
    } finally {
      vi.useRealTimers();
    }
  });

  it('does nothing without a current Turn', async () => {
    db.gameSettings.findUnique.mockResolvedValue({ seasonCode: 'E2026', currentTurnId: null, liveGraceMinutes: 30 });
    expect(await pollLive(asDb(db), createFakeApi({}), NOW)).toMatchObject({ games: 0 });
    expect(db.turnGame.findMany).not.toHaveBeenCalled();
  });

  it('inserts a header and stat snapshot, and follows the score on elg_games', async () => {
    db.turnGame.findMany.mockResolvedValue([turnGame('E2026_379')]);
    const getGame = vi.fn(async () => header({ local: { club: { code: 'BAR' }, score: 41, partials: { extraPeriods: {} } }, road: { club: { code: 'PAR' }, score: 38, partials: { extraPeriods: {} } } }));
    const result = await pollLive(asDb(db), createFakeApi({ getGame, getGameStats: async () => stats }), NOW);
    expect(getGame).toHaveBeenCalledWith('E2026', 379);
    expect(db.elgLiveGame.create).toHaveBeenCalledWith({ data: { gameCode: 'E2026_379', fetchedAt: NOW, homeScore: 41, awayScore: 38, gameStatus: 'Live', overtimes: 0 } });
    expect(db.elgGame.update).toHaveBeenCalledWith({ where: { gameCode: 'E2026_379' }, data: { homeScore: 41, awayScore: 38, overtimes: 0, homeOtPoints: 0, awayOtPoints: 0, gameStatus: 'Live' } });
    const rows = db.elgLiveStat.createMany.mock.calls[0]![0].data as { isHome: boolean; teamCode: string; fetchedAt: Date }[];
    expect(rows).toHaveLength(statLines);
    expect(rows.filter((r) => r.isHome).every((r) => r.teamCode === 'BAR')).toBe(true);
    expect(rows.every((r) => r.fetchedAt === NOW)).toBe(true);
    expect(result).toEqual({ games: 1, lines: statLines, finals: [], finalStats: [], errors: [] });
    // Insert-only: snapshots are never updated or deleted.
    expect(db.elgLiveGame.update).not.toHaveBeenCalled();
    expect(db.elgLiveStat.update).not.toHaveBeenCalled();
  });

  it('leaves a locked elg_games row alone but still snapshots it', async () => {
    db.turnGame.findMany.mockResolvedValue([turnGame('E2026_379', { game: { ...turnGame('E2026_379').game, locked: true } })]);
    await pollLive(asDb(db), createFakeApi({ getGame: async () => header(), getLiveBoxscore: async () => boxscore() }), NOW);
    expect(db.elgLiveGame.create).toHaveBeenCalled();
    expect(db.elgGame.update).not.toHaveBeenCalled();
  });

  it('takes the score and the players from the live site while the game is on: the header still says 0-0', async () => {
    db.turnGame.findMany.mockResolvedValue([turnGame('E2026_379')]);
    const getGameStats = vi.fn(async () => stats);
    const getLiveBoxscore = vi.fn(async () => boxscore());
    const zero = header({ local: { club: { code: 'BAR' }, score: 0, partials: { extraPeriods: {} } }, road: { club: { code: 'PAR' }, score: 0, partials: { extraPeriods: {} } } });
    const result = await pollLive(asDb(db), createFakeApi({ getGame: async () => zero, getGameStats, getLiveBoxscore }), NOW);
    expect(getLiveBoxscore).toHaveBeenCalledWith('E2026', 379);
    expect(getGameStats).not.toHaveBeenCalled();
    expect(db.elgLiveGame.create.mock.calls[0]![0].data).toMatchObject({ homeScore: 31, awayScore: 33, overtimes: 0 });
    expect(db.elgGame.update.mock.calls[0]![0].data).toMatchObject({ homeScore: 31, awayScore: 33 });
    expect(db.elgGame.update.mock.calls[0]![0].data).not.toHaveProperty('played');
    expect(db.elgLiveStat.createMany.mock.calls[0]![0].data).toEqual([
      expect.objectContaining({ gameCode: 'E2026_379', fetchedAt: NOW, playerCode: '013506', teamCode: 'BAR', isHome: true, timePlayed: 754, points: 9, totalRebounds: 5, valuation: 14 }),
      expect.objectContaining({ playerCode: '001234', teamCode: 'PAR', isHome: false, timePlayed: 0, points: 0 }),
    ]);
    expect(result).toMatchObject({ games: 1, lines: 2, finals: [], errors: [] });
  });

  it('adds the overtimes of the live site to the score', () => {
    const quarters = { Quarter1: 20, Quarter2: 20, Quarter3: 20, Quarter4: 20 };
    const box = boxscore({ ByQuarter: [{ Team: 'BARCELONA', ...quarters, Extra1: 10, Extra2: 7 }, { Team: 'PARTIZAN', ...quarters, Extra1: 10, Extra2: 4 }] });
    expect(boxscoreScore(box)).toEqual({ homeScore: 97, awayScore: 94, overtimes: 2, homeOtPoints: 17, awayOtPoints: 14 });
  });

  it('stores nothing when the live site has no answer, fails or swaps the clubs, so a score never falls back to 0-0', async () => {
    db.turnGame.findMany.mockResolvedValue([turnGame('E2026_379')]);
    const zero = async () => header({ local: { club: { code: 'BAR' }, score: 0 }, road: { club: { code: 'PAR' }, score: 0 } });
    expect(await pollLive(asDb(db), createFakeApi({ getGame: zero }), NOW)).toMatchObject({ lines: 0, errors: [] });
    const failing = async () => {
      throw new Error('HTTP 503');
    };
    expect((await pollLive(asDb(db), createFakeApi({ getGame: zero, getLiveBoxscore: failing }), NOW)).errors).toEqual([expect.stringContaining('503')]);
    const swapped = async () => boxscore({ Stats: [{ PlayersStats: [livePlayer('001234', 'PAR')] }, { PlayersStats: [livePlayer('013506', 'BAR')] }] });
    expect((await pollLive(asDb(db), createFakeApi({ getGame: zero, getLiveBoxscore: swapped }), NOW)).errors).toEqual([expect.stringContaining('the other way round')]);
    expect(db.elgLiveGame.create).not.toHaveBeenCalled();
    expect(db.elgGame.update).not.toHaveBeenCalled();
    expect(db.elgLiveStat.createMany).not.toHaveBeenCalled();
  });

  it('leaves the live site alone once the game is reported as played', async () => {
    db.turnGame.findMany.mockResolvedValue([turnGame('E2026_379')]);
    const getLiveBoxscore = vi.fn(async () => boxscore());
    await pollLive(asDb(db), createFakeApi({ getGame: async () => header({ played: true }), getGameStats: async () => stats, getLiveBoxscore }), NOW);
    expect(getLiveBoxscore).not.toHaveBeenCalled();
    expect(db.elgLiveStat.createMany.mock.calls[0]![0].data).toHaveLength(statLines);
  });

  it('marks a game final the first time it reports played, and counts overtimes and their points', async () => {
    db.turnGame.findMany.mockResolvedValue([turnGame('E2026_379')]);
    const final = header({ played: true, gameStatus: 'Result', local: { club: { code: 'BAR' }, score: 90, partials: { extraPeriods: { 1: 10 } } }, road: { club: { code: 'PAR' }, score: 88, partials: { extraPeriods: { 1: 8 } } } });
    const result = await pollLive(asDb(db), createFakeApi({ getGame: async () => final, getGameStats: async () => stats }), NOW);
    expect(db.turnGame.update).toHaveBeenCalledWith({ where: { gameCode: 'E2026_379' }, data: { finalAt: NOW } });
    expect(db.elgGame.update.mock.calls[0]![0].data).toMatchObject({ overtimes: 1, homeOtPoints: 10, awayOtPoints: 8, played: true });
    expect(result.finals).toEqual(['E2026_379']);
  });

  it('keeps fetching a final game during the grace period, then writes its final stats once', async () => {
    db.turnGame.findMany.mockResolvedValue([turnGame('E2026_379', { finalAt: minutes(-29) })]);
    await pollLive(asDb(db), createFakeApi({ getGame: async () => header({ played: true }), getGameStats: async () => stats }), NOW);
    expect(syncGameStats).not.toHaveBeenCalled();
    expect(db.turnGame.update).not.toHaveBeenCalled(); // already final

    db.turnGame.findMany.mockResolvedValue([turnGame('E2026_379', { finalAt: minutes(-30) })]);
    syncGameStats.mockResolvedValue(24);
    const getGame = vi.fn();
    const result = await pollLive(asDb(db), createFakeApi({ getGame }), NOW);
    expect(syncGameStats).toHaveBeenCalledWith(db, expect.anything(), 'E2026', { gameCode: 'E2026_379', game: 379, homeCode: 'BAR', awayCode: 'PAR' });
    expect(db.turnGame.update).toHaveBeenCalledWith({ where: { gameCode: 'E2026_379' }, data: { statsFinalAt: NOW } });
    expect(getGame).not.toHaveBeenCalled();
    expect(result.finalStats).toEqual(['E2026_379']);
  });

  it('retries the final stats next time when the API has none yet', async () => {
    db.turnGame.findMany.mockResolvedValue([turnGame('E2026_379', { finalAt: minutes(-60) })]);
    syncGameStats.mockResolvedValue(null);
    const result = await pollLive(asDb(db), createFakeApi({}), NOW);
    expect(db.turnGame.update).not.toHaveBeenCalled();
    expect(result.finalStats).toEqual([]);
  });

  it('collects a failing game and carries on with the next', async () => {
    db.turnGame.findMany.mockResolvedValue([turnGame('E2026_1'), turnGame('E2026_2')]);
    const getGame = vi.fn(async (_s: string, n: number) => {
      if (n === 1) throw new Error('HTTP 503');
      return header();
    });
    const result = await pollLive(asDb(db), createFakeApi({ getGame, getGameStats: async () => null }), NOW);
    expect(result.games).toBe(1);
    expect(result.errors).toEqual([expect.stringMatching(/^E2026_1: .*503/)]);
    expect(db.gameSettings.update.mock.calls[0]![0].data.liveError).toMatch(/E2026_1/);
  });
});

describe('allGamesFinal and completionBlockers', () => {
  it('needs every played game final; postponed and cancelled games count as over', async () => {
    const db = fakeDb();
    db.turnGame.findMany.mockResolvedValue([{ outcome: 'PLAYED', finalAt: NOW }, { outcome: 'POSTPONED', finalAt: null }]);
    expect(await allGamesFinal(asDb(db), 7)).toBe(true);
    db.turnGame.findMany.mockResolvedValue([{ outcome: 'PLAYED', finalAt: NOW }, { outcome: 'PLAYED', finalAt: null }]);
    expect(await allGamesFinal(asDb(db), 7)).toBe(false);
    db.turnGame.findMany.mockResolvedValue([]);
    expect(await allGamesFinal(asDb(db), 7)).toBe(false);
  });
  it('lists played games without final stats, and a Turn without games', async () => {
    const db = fakeDb();
    db.turnGame.findMany.mockResolvedValue([
      { gameCode: 'E2026_1', outcome: 'PLAYED', statsFinalAt: NOW, game: { statsSyncedAt: NOW } },
      { gameCode: 'E2026_2', outcome: 'PLAYED', statsFinalAt: null, game: { statsSyncedAt: null } },
      { gameCode: 'E2026_3', outcome: 'CANCELLED', statsFinalAt: null, game: { statsSyncedAt: null } },
      // Synced at the final whistle (npm run sync, the Stats job) but the grace period isn't over: not final yet.
      { gameCode: 'E2026_4', outcome: 'PLAYED', statsFinalAt: null, game: { statsSyncedAt: NOW } },
    ]);
    expect(await completionBlockers(asDb(db), 7)).toEqual([
      'E2026_2: no final stats yet.',
      expect.stringMatching(/^E2026_4: final stats not confirmed yet \(the grace period/),
    ]);
    db.turnGame.findMany.mockResolvedValue([]);
    expect(await completionBlockers(asDb(db), 7)).toEqual(['This Turn has no games.']);
  });
});

// ---------------------------------------------------------------------------

describe('the tick', () => {
  let db: Fake;
  let settings: Record<string, unknown>;
  beforeEach(() => {
    db = fakeDb();
    settings = { status: 'TRADES_OPEN', liveEnabled: true, livePollMinutes: 5, lastLivePollAt: null, currentTurn: { id: 7, lockAt: minutes(1) } };
    db.gameSettings.findUnique.mockImplementation(async ({ select }: { select: Record<string, unknown> }) =>
      // pollLive and the reminders read their own fields.
      'liveGraceMinutes' in select ? { seasonCode: 'E2026', currentTurnId: 7, liveGraceMinutes: 30 } : 'currentRound' in select ? null : settings,
    );
    db.turnGame.findMany.mockResolvedValue([]);
    db.gameSettings.updateMany.mockResolvedValue({ count: 1 });
    let portions = [{ last_id: 40, stored: 10 }, { last_id: 52, stored: 2 }];
    db.$queryRaw.mockImplementation(async (sql: TemplateStringsArray) => {
      const text = sql.join('?');
      if (text.includes('f27_close_turn')) settings = { ...settings, status: 'GAME_LOCKED', currentTurn: closedTurn };
      if (text.includes('f27_store_lineups')) {
        const [next = { last_id: null, stored: 0 }, ...rest] = portions;
        portions = rest;
        return [next];
      }
      return [{ locked: true }];
    });
  });
  const closedTurn = { id: 7, lockAt: minutes(1), status: 'LOCKED', lineupsAt: null };
  const engineCalls = () => sqlCalls().flatMap((s) => /f27_\w+/.exec(s)?.[0] ?? []);
  const sqlCalls = () => db.$queryRaw.mock.calls.map((c) => (c[0] as TemplateStringsArray).join('?'));

  it('does nothing before the lock time', async () => {
    const result = await tickSteps(asDb(db), createFakeApi({}), NOW);
    expect(result).toEqual({ errors: [] });
    expect(sqlCalls()).toEqual([]);
  });

  it('closes the current Turn once its lock time has passed, stores the lineups in portions, then polls at once', async () => {
    const result = await tickSteps(asDb(db), createFakeApi({}), minutes(1));
    expect(engineCalls()).toEqual(['f27_close_turn', 'f27_store_lineups', 'f27_store_lineups', 'f27_store_lineups', 'f27_finish_lineups']);
    expect(db.$queryRaw.mock.calls[0]![1]).toBe(7);
    // Each portion starts after the last team of the one before.
    expect(db.$queryRaw.mock.calls.slice(1, 4).map((c) => c[2])).toEqual([0, 40, 52]);
    expect(result).toMatchObject({ locked: 7, lineups: 12, live: { games: 0 }, errors: [] });
  });

  it('only closes the Turn in the claims: the lineups wait until their transaction is over', async () => {
    const claims = await tickClaims(asDb(db), minutes(1));
    expect(claims).toMatchObject({ locked: 7, lineupsDue: 7 });
    expect(engineCalls()).toEqual(['f27_close_turn']);
  });

  it('goes on with lineups an earlier tick left halfway, and not once they are all stored', async () => {
    settings = { ...settings, status: 'GAME_LOCKED', lastLivePollAt: minutes(1), currentTurn: closedTurn };
    const result = await tickSteps(asDb(db), createFakeApi({}), minutes(2));
    expect(result.locked).toBeUndefined();
    expect(result.lineups).toBe(12);

    db.$queryRaw.mockClear();
    settings = { ...settings, currentTurn: { ...closedTurn, lineupsAt: minutes(2) } };
    expect((await tickSteps(asDb(db), createFakeApi({}), minutes(2))).lineups).toBeUndefined();
    expect(engineCalls()).toEqual([]);
  });

  it('stores no lineups while teams can still change, even if the Turn was set to locked by hand', async () => {
    settings = { ...settings, currentTurn: { ...closedTurn, lockAt: minutes(60) } };
    expect((await tickSteps(asDb(db), createFakeApi({}), NOW)).lineups).toBeUndefined();
    expect(engineCalls()).toEqual([]);
  });

  it('reports lineups that could not be stored, and still polls the games', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    settings = { ...settings, status: 'GAME_LOCKED', currentTurn: closedTurn };
    db.$queryRaw.mockRejectedValue(new Error('connection lost'));
    const result = await tickSteps(asDb(db), createFakeApi({}), minutes(2));
    expect(result.errors).toEqual(['lineups: connection lost']);
    expect(result.live).toBeDefined();
    vi.mocked(console.error).mockRestore();
  });

  it('never locks again in a locked status', async () => {
    settings = { ...settings, status: 'GAME_LOCKED', lastLivePollAt: minutes(-1) };
    await tickSteps(asDb(db), createFakeApi({}), minutes(5));
    expect(sqlCalls().some((s) => s.includes('f27_close_turn'))).toBe(false);
  });

  it('polls only every livePollMinutes, and not with the live switch off', async () => {
    settings = { ...settings, status: 'GAME_LOCKED', lastLivePollAt: minutes(-2) };
    expect((await tickSteps(asDb(db), createFakeApi({}), NOW)).live).toBeUndefined();
    settings = { ...settings, lastLivePollAt: minutes(-5) };
    expect((await tickSteps(asDb(db), createFakeApi({}), NOW)).live).toBeDefined();
    settings = { ...settings, liveEnabled: false, lastLivePollAt: null };
    expect((await tickSteps(asDb(db), createFakeApi({}), NOW)).live).toBeUndefined();
  });

  it('never polls while trades or substitutions are open', async () => {
    settings = { ...settings, status: 'SUBS_OPEN' };
    expect((await tickSteps(asDb(db), createFakeApi({}), NOW)).live).toBeUndefined();
  });

  it('switches to Check results when every game is final, only from Live games of the same Turn', async () => {
    settings = { ...settings, status: 'GAME_LOCKED', liveEnabled: false };
    db.turnGame.findMany.mockResolvedValue([{ outcome: 'PLAYED', finalAt: NOW }]);
    const result = await tickSteps(asDb(db), createFakeApi({}), NOW);
    expect(result.checkLiveScores).toBe(true);
    expect(db.gameSettings.updateMany).toHaveBeenCalledWith({
      where: { competition: 'E', status: 'GAME_LOCKED', currentTurnId: 7 },
      data: { status: 'CHECK_LIVE_SCORES', statusChangedAt: NOW },
    });
    settings = { ...settings, status: 'CHECK_LIVE_SCORES' };
    db.gameSettings.updateMany.mockClear();
    await tickSteps(asDb(db), createFakeApi({}), NOW);
    expect(db.gameSettings.updateMany).not.toHaveBeenCalled();
  });

  it('keeps going after a failing step and reports it', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    db.$queryRaw.mockRejectedValue(new Error('function f27_close_turn failed\nDETAIL: x'));
    const result = await tickSteps(asDb(db), createFakeApi({}), minutes(2));
    expect(result.locked).toBeUndefined();
    expect(result.errors).toEqual(['lock: function f27_close_turn failed']);
    vi.mocked(console.error).mockRestore();
  });

  it('runs each claim in its own savepoint, and undoes only the failed one', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    settings = { ...settings, status: 'GAME_LOCKED' };
    db.gameSettings.updateMany.mockRejectedValueOnce(new Error('live claim failed'));
    const claims = await tickClaims(asDb(db), NOW);
    expect(claims.liveDue).toBeUndefined();
    expect(claims.errors).toEqual(['live: live claim failed']);
    expect(db.$executeRaw.mock.calls.map((c) => (c[0] as TemplateStringsArray).join('?'))).toEqual([
      'SAVEPOINT f27_claim', 'ROLLBACK TO SAVEPOINT f27_claim', // the live poll
      'SAVEPOINT f27_claim', 'RELEASE SAVEPOINT f27_claim', // the reminders
    ]);
    vi.mocked(console.error).mockRestore();
  });

  it('acts on nothing when a failed claim can\'t be undone', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    db.$executeRaw.mockImplementation(async (sql: TemplateStringsArray) => {
      if (sql.join('?').startsWith('ROLLBACK')) throw new Error('connection lost');
      return 0;
    });
    db.$queryRaw.mockRejectedValue(new Error('function f27_close_turn failed'));
    await expect(tickSteps(asDb(db), createFakeApi({}), minutes(2))).rejects.toThrow('connection lost');
    expect(db.gameSettings.updateMany).not.toHaveBeenCalled();
    vi.mocked(console.error).mockRestore();
  });

  it('runs its claims under a short transaction-level advisory lock, and skips when another server holds it', async () => {
    db.$queryRaw.mockResolvedValueOnce([{ locked: false }]);
    expect(await runTick(asDb(db), createFakeApi({}), () => NOW)).toEqual({ skipped: 'busy', errors: [] });
    expect(sqlCalls()[0]).toContain('pg_try_advisory_xact_lock');
    expect(db.$queryRaw.mock.calls[0]![1]).toBe(TICK_LOCK_KEY);
    expect(db.$transaction.mock.calls[0]![1]).toMatchObject({ timeout: TICK_CLAIM_TIMEOUT_MS });
    expect(TICK_CLAIM_TIMEOUT_MS).toBeLessThanOrEqual(30_000);
  });

  it('skips while a season simulation runs, and resumes once that job is stale', async () => {
    const started = (minutesAgo: number) => ({ id: 3, type: 'season-sim', status: 'RUNNING', startedAt: minutes(-minutesAgo) });
    db.job.findFirst.mockImplementation(async ({ where }: { where: { startedAt: { gte: Date } } }) =>
      started(1).startedAt >= where.startedAt.gte ? started(1) : null,
    );
    expect(await runTick(asDb(db), createFakeApi({}), () => minutes(1))).toEqual({ skipped: 'simulation', errors: [] });
    expect(sqlCalls().some((s) => s.includes('f27_close_turn'))).toBe(false);
    expect(db.job.findFirst.mock.calls[0]![0]).toMatchObject({ where: { type: 'season-sim', status: 'RUNNING' } });

    db.job.findFirst.mockResolvedValue(null); // a stale run no longer counts (its startedAt is before the window)
    const result = await runTick(asDb(db), createFakeApi({}), () => minutes(1));
    expect(result.locked).toBe(7);
  });

  it('skips while a simulation\'s scratch schema exists (a run going, or one stopped halfway)', async () => {
    db.$queryRaw.mockImplementation(async (sql: TemplateStringsArray) => {
      const text = sql.join('?');
      if (text.includes('f27_sim')) return [{ exists: true }];
      return [{ locked: true }];
    });
    expect(await runTick(asDb(db), createFakeApi({}), () => minutes(1))).toEqual({ skipped: 'simulation', errors: [] });
    expect(sqlCalls().some((s) => s.includes('f27_close_turn'))).toBe(false);
  });

  it('claims no second poll while one claimed within the interval is still running', async () => {
    // A poll was claimed at NOW (last_live_poll_at = NOW) and is still running two minutes later.
    settings = { ...settings, status: 'GAME_LOCKED', lastLivePollAt: NOW };
    const claims = await tickClaims(asDb(db), minutes(2));
    expect(claims.liveDue).toBeUndefined();
    expect(db.gameSettings.updateMany).not.toHaveBeenCalledWith(expect.objectContaining({ data: { lastLivePollAt: minutes(2) } }));
  });

  it('claims the live poll by moving last_live_poll_at forward, and polls only when the claim won', async () => {
    settings = { ...settings, status: 'GAME_LOCKED', lastLivePollAt: minutes(-5) };
    const claims = await tickClaims(asDb(db), NOW);
    expect(claims.liveDue).toBe(true);
    expect(db.gameSettings.updateMany).toHaveBeenCalledWith({
      where: { competition: 'E', OR: [{ lastLivePollAt: null }, { lastLivePollAt: { lte: new Date(NOW.getTime() - 5 * 60_000 + 5_000) } }] },
      data: { lastLivePollAt: NOW },
    });
    db.gameSettings.updateMany.mockResolvedValueOnce({ count: 0 });
    expect((await tickSteps(asDb(db), createFakeApi({}), NOW)).live).toBeUndefined();
  });

  it('runs the claims on the transaction client, and the live poll and Check results after the commit', async () => {
    settings = { ...settings, status: 'GAME_LOCKED', lastLivePollAt: null };
    const order: string[] = [];
    const tx = fakeDb();
    tx.gameSettings.findUnique.mockImplementation(async () => {
      order.push('claims');
      return settings;
    });
    tx.gameSettings.updateMany.mockResolvedValue({ count: 1 });
    tx.$queryRaw.mockResolvedValue([{ locked: true }]);
    db.$transaction = vi.fn(async (fn: (client: unknown) => unknown) => {
      const out = await fn(tx);
      order.push('commit');
      return out;
    });
    db.turnGame.findMany.mockImplementation(async ({ where }: { where: Record<string, unknown> }) => {
      order.push('outcome' in where ? 'poll' : 'check');
      return 'outcome' in where ? [] : [{ outcome: 'PLAYED', finalAt: NOW }];
    });
    const result = await runTick(asDb(db), createFakeApi({}), () => NOW);
    expect(order[0]).toBe('claims');
    expect(order.slice(order.indexOf('commit'))).toEqual(['commit', 'poll', 'check']);
    expect(result.live).toMatchObject({ games: 0 });
    expect(result.checkLiveScores).toBe(true);
    expect(db.gameSettings.findUnique).toHaveBeenCalledTimes(1); // pollLive's own read only
  });
});

describe('the ticker', () => {
  afterEach(() => vi.useRealTimers());
  it('is off with ENGINE_TICKER=off, on Vercel and in tests', () => {
    expect(tickerEnabled({ NODE_ENV: 'development' })).toBe(true);
    expect(tickerEnabled({ ENGINE_TICKER: 'off' })).toBe(false);
    expect(tickerEnabled({ VERCEL: '1' })).toBe(false);
    expect(tickerEnabled({ VITEST: 'true' })).toBe(false);
  });
  it('ticks at once, then every interval, never two at a time', async () => {
    vi.useFakeTimers();
    let release!: () => void;
    const run = vi.fn(() => new Promise<void>((resolve) => (release = resolve)));
    const stop = startTicker(15_000, run);
    await vi.advanceTimersByTimeAsync(0);
    expect(run).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(15_000); // still running: skipped
    expect(run).toHaveBeenCalledTimes(1);
    release();
    await vi.advanceTimersByTimeAsync(15_000);
    expect(run).toHaveBeenCalledTimes(2);
    stop();
    release();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(run).toHaveBeenCalledTimes(2);
  });
});

describe('cronAuthorized', () => {
  const secret = 'abcdefghijklmnop1234';
  it('accepts only the exact Bearer secret', () => {
    expect(cronAuthorized(`Bearer ${secret}`, secret)).toBe(true);
    expect(cronAuthorized(`Bearer ${secret}x`, secret)).toBe(false);
    expect(cronAuthorized(secret, secret)).toBe(false);
    expect(cronAuthorized(undefined, secret)).toBe(false);
  });
  it('refuses everything without a secret of 16+ characters', () => {
    expect(cronAuthorized('Bearer ', '')).toBe(false);
    expect(cronAuthorized('Bearer short', 'short')).toBe(false);
    expect(cronAuthorized('Bearer undefined', undefined)).toBe(false);
  });
});

// ---------------------------------------------------------------------------

describe('Round reminders', () => {
  let db: Fake;
  const lockAt = new Date('2026-12-18T19:30:00Z');
  const users = [{ id: 5, email: 'a@example.com', firstName: 'Nikos' }, { id: 6, email: 'b@example.com', firstName: null }];
  beforeEach(() => {
    db = fakeDb();
    db.gameSettings.findUnique.mockResolvedValue({ seasonCode: 'E2026', status: 'TRADES_OPEN', currentRound: { id: 3, name: 'Round 16' }, currentTurn: { number: 1, lockAt } });
    db.turn.findFirst.mockResolvedValue({ number: 1 });
    db.user.findMany.mockResolvedValue(users);
  });
  const at = (msBeforeLock: number) => new Date(lockAt.getTime() - msBeforeLock);

  it('sends nothing more than 24 h before the lock, or after it', async () => {
    expect(await sendRoundReminders(asDb(db), at(REMINDER_LEAD_MS + 1000))).toBe(0);
    expect(await sendRoundReminders(asDb(db), at(0))).toBe(0);
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it('logs before sending, then emails each opted-in user once', async () => {
    const order: string[] = [];
    db.roundReminderLog.createMany.mockImplementation(async () => order.push('log'));
    sendEmail.mockImplementation(async () => {
      order.push('send');
      return 'sent';
    });
    expect(await sendRoundReminders(asDb(db), at(REMINDER_LEAD_MS - 1000))).toBe(2);
    expect(order).toEqual(['log', 'send', 'send']);
    expect(db.roundReminderLog.createMany).toHaveBeenCalledWith({ data: [{ roundId: 3, userId: 5 }, { roundId: 3, userId: 6 }], skipDuplicates: true });
    const where = db.user.findMany.mock.calls[0]![0].where;
    expect(where).toMatchObject({ status: 'ACTIVE', emailVerifiedAt: { not: null }, roundReminders: true, roundReminderLogs: { none: { roundId: 3 } } });
    expect(where.userteams.some).toMatchObject({ seasonCode: 'E2026', firstSavedAt: { not: null } });
    expect(sendEmail).toHaveBeenCalledWith({
      to: 'a@example.com',
      template: 'round-reminder',
      data: expect.objectContaining({ firstName: 'Nikos', roundName: 'Round 16', link: expect.stringMatching(/\/team$/), settingsLink: expect.stringMatching(/\/account$/) }),
    });
  });

  it('gives the log row back when an email could not be sent, so a later tick retries that user', async () => {
    sendEmail.mockResolvedValueOnce('sent').mockResolvedValueOnce('failed');
    expect(await sendRoundReminders(asDb(db), at(60_000))).toBe(1);
    expect(db.roundReminderLog.deleteMany).toHaveBeenCalledTimes(1);
    expect(db.roundReminderLog.deleteMany).toHaveBeenCalledWith({ where: { roundId: 3, userId: { in: [6] } } });
  });

  it('stops at the first failed send, gives the rest back and pauses reminders for a few minutes', async () => {
    sendEmail.mockResolvedValue('failed');
    expect(await sendRoundReminders(asDb(db), at(60_000))).toBe(0);
    expect(sendEmail).toHaveBeenCalledTimes(1);
    expect(db.roundReminderLog.deleteMany).toHaveBeenCalledWith({ where: { roundId: 3, userId: { in: [5, 6] } } });
    // Paused: the next tick doesn't even look for users.
    db.user.findMany.mockClear();
    expect(await claimRoundReminders(asDb(db), at(30_000))).toBeNull();
    expect(db.user.findMany).not.toHaveBeenCalled();
  });

  it('carries on after a refused address: the later users get their email and the refused one is not tried again', async () => {
    sendEmail.mockResolvedValueOnce('refused');
    expect(await sendRoundReminders(asDb(db), at(60_000))).toBe(1);
    expect(sendEmail).toHaveBeenCalledTimes(2);
    expect(sendEmail).toHaveBeenLastCalledWith(expect.objectContaining({ to: 'b@example.com' }));
    expect(db.roundReminderLog.deleteMany).not.toHaveBeenCalled();
    // Not paused: the next tick looks for more users.
    expect(await claimRoundReminders(asDb(db), at(30_000))).not.toBeNull();
  });

  it('gives everyone back and pauses when every address is refused (probably the sender, not the addresses)', async () => {
    sendEmail.mockResolvedValue('refused');
    expect(await sendRoundReminders(asDb(db), at(60_000))).toBe(0);
    expect(sendEmail).toHaveBeenCalledTimes(2);
    expect(db.roundReminderLog.deleteMany).toHaveBeenCalledWith({ where: { roundId: 3, userId: { in: [5, 6] } } });
    expect(await claimRoundReminders(asDb(db), at(30_000))).toBeNull();
  });

  it('a temporary failure after a refused address gives back only the users without an answer', async () => {
    db.user.findMany.mockResolvedValue([...users, { id: 7, email: 'c@example.com', firstName: null }, { id: 8, email: 'd@example.com', firstName: null }]);
    sendEmail.mockResolvedValueOnce('refused').mockResolvedValueOnce('sent').mockResolvedValueOnce('failed');
    expect(await sendRoundReminders(asDb(db), at(60_000))).toBe(1);
    expect(sendEmail).toHaveBeenCalledTimes(3);
    expect(db.roundReminderLog.deleteMany).toHaveBeenCalledWith({ where: { roundId: 3, userId: { in: [7, 8] } } });
    expect(await claimRoundReminders(asDb(db), at(30_000))).toBeNull();
  });

  it('sends within a time budget; the users it did not reach go back for a later tick', async () => {
    const batch = (await claimRoundReminders(asDb(db), at(60_000)))!;
    const times = [0, 0, 25_000];
    expect(await deliverRoundReminders(asDb(db), batch, 20_000, () => times.shift() ?? 25_000)).toBe(1);
    expect(sendEmail).toHaveBeenCalledTimes(1);
    expect(db.roundReminderLog.deleteMany).toHaveBeenCalledWith({ where: { roundId: 3, userId: { in: [6] } } });
  });

  it('the tick only claims the batch; the emails go out after its transaction (and advisory lock) ends', async () => {
    const order: string[] = [];
    db.$queryRaw.mockResolvedValue([{ locked: true }]);
    db.$transaction = vi.fn(async (fn: (tx: unknown) => unknown) => {
      const out = await fn(db);
      order.push('commit');
      return out;
    });
    sendEmail.mockImplementation(async () => {
      order.push('send');
      return 'sent';
    });
    db.gameSettings.findUnique.mockResolvedValue({
      seasonCode: 'E2026',
      status: 'TRADES_OPEN',
      liveEnabled: false,
      livePollMinutes: 5,
      lastLivePollAt: null,
      currentRound: { id: 3, name: 'Round 16' },
      currentTurn: { id: 7, number: 1, lockAt },
    });
    const result = await runTick(asDb(db), createFakeApi({}), () => at(60_000));
    expect(order).toEqual(['commit', 'send', 'send']);
    expect(result.reminders).toBe(2);
    expect(result).not.toHaveProperty('reminderBatch');
  });

  it('sends in batches', async () => {
    await sendRoundReminders(asDb(db), at(60_000), 50);
    expect(db.user.findMany.mock.calls[0]![0].take).toBe(50);
  });

  it('only before the Round\'s first Turn, while trades are open', async () => {
    db.turn.findFirst.mockResolvedValue({ number: 0 });
    expect(await sendRoundReminders(asDb(db), at(60_000))).toBe(0);
    db.turn.findFirst.mockResolvedValue({ number: 1 });
    db.gameSettings.findUnique.mockResolvedValue({ seasonCode: 'E2026', status: 'SUBS_OPEN', currentRound: { id: 3, name: 'Round 16' }, currentTurn: { number: 1, lockAt } });
    expect(await sendRoundReminders(asDb(db), at(60_000))).toBe(0);
    expect(db.user.findMany).not.toHaveBeenCalled();
  });

  it('writes the deadline in the Turn time zone', () => {
    expect(formatDeadline(lockAt)).toMatch(/Friday 18 December.*20:30/);
  });
});
