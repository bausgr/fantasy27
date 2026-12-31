// Phase 6 routes against a fake Prisma client (vi.mock of src/db.js): the admin Turn control (/api/engine), the
// EuroLeague API page (/api/euroleague-sync), the cron tick and its secret, the game outcome, the public
// rankings and the account's Round reminders switch. No database, no network.
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Prisma } from '../src/generated/prisma/client.js';
import { resetCleanupClock } from '../src/engine/cleanup.js';
import { clearMemoryCache } from '../src/lib/cache.js';
import { stubFrontend } from './helpers.js';

type Fn = ReturnType<typeof vi.fn>;
const model = () => ({
  findUnique: vi.fn(),
  findFirst: vi.fn(),
  findMany: vi.fn(),
  count: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  updateMany: vi.fn(),
  delete: vi.fn(),
  createMany: vi.fn(),
  groupBy: vi.fn(),
});
const db = vi.hoisted(() => ({}) as Record<string, ReturnType<typeof model>> & { $transaction?: Fn; $queryRaw?: Fn; $executeRaw?: Fn });
vi.mock('../src/db.js', () => ({ prisma: db }));

const D = (n: number) => new Prisma.Decimal(n);
const ADMIN = { id: 1, role: 'ADMIN', status: 'ACTIVE', emailVerifiedAt: new Date('2026-01-01') };
const ME = { id: 5, role: 'USER', status: 'ACTIVE', emailVerifiedAt: new Date('2026-01-01') };
const TOKEN = 'a'.repeat(43);
const SECRET = 'cron-secret-0123456789';
let server: Server;
let base: string;
const cookie: Record<string, string> = {};

beforeAll(async () => {
  vi.stubEnv('REDIS_URL', '');
  vi.stubEnv('KV_URL', '');
  process.env.JWT_SECRET ??= 'test-secret-for-vitest-only-0123456789abcdef';
  process.env.DATABASE_URL ??= 'postgresql://unused:unused@127.0.0.1:1/unused';
  const tokens = await import('../src/auth/tokens.js');
  cookie.admin = `access_token=${tokens.signAccessToken(ADMIN)}`;
  cookie.me = `access_token=${tokens.signAccessToken(ME)}`;
  const { createApp } = await import('../src/create-app.js');
  server = createApp({ frontend: stubFrontend }).listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

function call(method: string, path: string, body?: unknown, who?: 'admin' | 'me', headers: Record<string, string> = {}) {
  return fetch(base + path, {
    method,
    headers: {
      cookie: [`csrf_token=${TOKEN}`, ...(who ? [cookie[who]] : [])].join('; '),
      'X-CSRF-Token': TOKEN,
      ...(body !== undefined && { 'Content-Type': 'application/json' }),
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}
const m = (name: string) => db[name]!;
const json = async <T = Record<string, unknown>>(res: Response) => (await res.json()) as T;
const sqlText = () => (db.$queryRaw as Fn).mock.calls.map((c) => (c[0] as TemplateStringsArray).join('?'));

let settings: Record<string, unknown>;
const settingsRow = (over: Record<string, unknown> = {}) => ({
  id: 1,
  competition: 'E',
  seasonCode: 'E2026',
  currentRoundId: 3,
  currentTurnId: 7,
  status: 'CHECK_LIVE_SCORES',
  statusChangedAt: new Date('2026-12-17T22:00:00Z'),
  tradesPerRound: 4,
  maxPerClub: 4,
  budget: D(100),
  lateJoinPerRound: D(0.3),
  liveEnabled: true,
  livePollMinutes: 5,
  liveGraceMinutes: 30,
  lastLivePollAt: null,
  liveError: null,
  currentRound: { id: 3, number: 16, name: 'Round 16' },
  currentTurn: { id: 7, number: 1, status: 'LOCKED', roundId: 3, lockAt: new Date('2026-12-17T19:30:00Z') },
  ...over,
});

const turnGames = (stats: (Date | null)[]) =>
  stats.map((syncedAt, i) => ({
    gameCode: `E2026_${i + 1}`,
    outcome: 'PLAYED',
    finalAt: new Date('2026-12-17T21:30:00Z'),
    statsFinalAt: syncedAt,
    locked: false,
    game: {
      game: i + 1,
      tipOffAt: new Date('2026-12-17T19:30:00Z'),
      homeScore: 80,
      awayScore: 75,
      overtimes: 0,
      gameStatus: 'Result',
      played: true,
      statsSyncedAt: syncedAt,
      locked: false,
      home: { code: 'AAA', name: 'AAA Club' },
      away: { code: 'BBB', name: 'BBB Club' },
    },
  }));

beforeEach(() => {
  for (const name of ['user', 'gameSettings', 'round', 'turn', 'turnGame', 'elgLiveGame', 'job', 'userteam', 'userteamRound', 'elgTeam', 'elgGame']) {
    db[name] = model();
  }
  clearMemoryCache();
  settings = settingsRow();
  m('user').findUnique.mockImplementation(async ({ where }: { where: { id: number } }) => {
    const u = [ADMIN, ME].find((x) => x.id === where.id);
    return u ? { ...u, email: 'me@example.com', name: 'Me', firstName: 'Me', lastName: null, countryCode: null, dateOfBirth: null, city: null, favouriteTeamCode: null, marketingOptIn: false, roundReminders: false, passwordHash: 'x', oauthAccounts: [] } : null;
  });
  m('gameSettings').findUnique.mockImplementation(async () => settings);
  m('turnGame').findMany.mockResolvedValue(turnGames([new Date(), new Date()]));
  m('elgLiveGame').groupBy.mockResolvedValue([]);
  m('turn').count.mockResolvedValue(1);
  m('job').findFirst.mockResolvedValue(null);
  m('job').updateMany.mockResolvedValue({ count: 0 });
  m('job').create.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({ id: 42, ...data }));
  m('job').update.mockResolvedValue({});
  db.$transaction = vi.fn(async (arg: unknown) => (typeof arg === 'function' ? (arg as (tx: unknown) => unknown)(db) : Promise.all(arg as unknown[])));
  db.$executeRaw = vi.fn(async () => 0); // the tick's savepoints
  db.$queryRaw = vi.fn(async (sql: TemplateStringsArray) => {
    const text = sql.join('?');
    if (text.includes('f27_complete_turn')) return [{ s: 'SUBS_OPEN' }];
    if (text.includes('pg_try_advisory_xact_lock')) return [{ locked: true }];
    return [];
  });
});

// ---------------------------------------------------------------------------

describe('/api/engine (Turn control)', () => {
  it('is for admins only', async () => {
    expect((await call('GET', '/api/engine/turn')).status).toBe(401);
    expect((await call('GET', '/api/engine/turn', undefined, 'me')).status).toBe(403);
    expect((await call('POST', '/api/engine/complete-turn', { turnId: 7 }, 'me')).status).toBe(403);
    expect((await call('POST', '/api/engine/live-fetch', undefined, 'me')).status).toBe(403);
  });

  it('GET /turn: status, games with their final stats state, and whether completion can start', async () => {
    (db.$queryRaw as Fn).mockImplementation(async () => [{ game_code: 'E2026_2', n: 1 }]);
    const body = await json<{ status: string; canComplete: boolean; lastRound: boolean; games: { gameCode: string; pirMismatches: number }[] }>(
      await call('GET', '/api/engine/turn', undefined, 'admin'),
    );
    expect(body).toMatchObject({ status: 'CHECK_LIVE_SCORES', canComplete: true, lastRound: false, blockers: [] });
    expect(body.games.map((g) => [g.gameCode, g.pirMismatches])).toEqual([['E2026_1', 0], ['E2026_2', 1]]);
  });

  it('GET /turn: warns about a played game with no tip-off time', async () => {
    const games = turnGames([new Date(), new Date()]);
    games[1]!.game.tipOffAt = null as unknown as Date;
    m('turnGame').findMany.mockResolvedValue(games);
    const body = await json<{ warnings: string[] }>(await call('GET', '/api/engine/turn', undefined, 'admin'));
    expect(body.warnings).toEqual([expect.stringMatching(/^E2026_2: no tip-off time/)]);
  });

  it('GET /turn: blockers while a played game has no final stats', async () => {
    m('turnGame').findMany.mockResolvedValue(turnGames([new Date(), null]));
    expect(await json(await call('GET', '/api/engine/turn', undefined, 'admin'))).toMatchObject({ canComplete: false, blockers: ['E2026_2: no final stats yet.'] });
  });

  describe('GET /turn during a season simulation', () => {
    const real = '2026-09-24T16:00:00.000Z';
    type Body = { status: string; canComplete: boolean; blockers: string[]; simulation: unknown; turn: { lockAt: string }; games: Record<string, unknown>[] };
    const turnIn = async (status: string) => {
      const moved = new Date('2099-01-24T10:47:00Z');
      settings = settingsRow({ status, currentTurn: { id: 7, number: 1, status: 'UPCOMING', roundId: 3, lockAt: moved } });
      const games = turnGames([new Date(), new Date()]);
      for (const g of games) g.game.tipOffAt = moved;
      m('turnGame').findMany.mockResolvedValue(games);
      (db.$queryRaw as Fn).mockImplementation(async (sql: TemplateStringsArray) => {
        const text = sql.join('?');
        if (text.includes('AS exists')) return [{ exists: true }];
        if (text.includes('saved_state')) {
          return [['lock', '7'], ['tip', 'E2026_1'], ['tip', 'E2026_2']].map(([kind, key]) => ({ kind, key, at: new Date(real) }));
        }
        if (text.includes('valuation')) return [{ game_code: 'E2026_2', n: 1 }];
        return [];
      });
      return json<Body>(await call('GET', '/api/engine/turn', undefined, 'admin'));
    };

    it.each(['TRADES_OPEN', 'SUBS_OPEN'])('%s: no result yet, at the real times', async (status) => {
      const body = await turnIn(status);
      expect(body).toMatchObject({ status, canComplete: false, simulation: { round: 'Round 16', turn: 1 }, turn: { lockAt: real } });
      expect(body.blockers).toEqual(['E2026_1: no final stats yet.', 'E2026_2: no final stats yet.']);
      for (const g of body.games) {
        expect(g).toMatchObject({ tipOffAt: real, homeScore: null, awayScore: null, played: false, finalAt: null, statsFinalAt: null, statsSyncedAt: null, pirMismatches: 0 });
      }
    });

    it('Live games: the score, but nothing final', async () => {
      const body = await turnIn('GAME_LOCKED');
      expect(body.canComplete).toBe(false);
      for (const g of body.games) expect(g).toMatchObject({ homeScore: 80, awayScore: 75, played: false, finalAt: null, statsFinalAt: null, pirMismatches: 0 });
    });

    it('Check results: the final scores and checks, and the Turn can be completed', async () => {
      const body = await turnIn('CHECK_LIVE_SCORES');
      expect(body).toMatchObject({ canComplete: true, blockers: [], turn: { lockAt: real } });
      expect(body.games.map((g) => [g['homeScore'], g['pirMismatches'], g['tipOffAt']])).toEqual([[80, 0, real], [80, 1, real]]);
      expect(body.games.every((g) => g['statsFinalAt'] !== null)).toBe(true);
    });
  });

  it('POST /complete-turn: 409 unless Check results', async () => {
    settings = settingsRow({ status: 'GAME_LOCKED' });
    const res = await call('POST', '/api/engine/complete-turn', { turnId: 7 }, 'admin');
    expect(res.status).toBe(409);
    expect(m('job').create).not.toHaveBeenCalled();
  });

  it('POST /complete-turn: 409 while a game lacks final stats, or for another Turn', async () => {
    m('turnGame').findMany.mockResolvedValue(turnGames([null]));
    const missing = await call('POST', '/api/engine/complete-turn', { turnId: 7 }, 'admin');
    expect(missing.status).toBe(409);
    expect(await json(missing)).toMatchObject({ error: expect.stringContaining('E2026_1') });
    m('turnGame').findMany.mockResolvedValue(turnGames([new Date()]));
    expect((await call('POST', '/api/engine/complete-turn', { turnId: 8 }, 'admin')).status).toBe(409);
    expect((await call('POST', '/api/engine/complete-turn', { turnId: 'x' }, 'admin')).status).toBe(400);
    expect(m('job').create).not.toHaveBeenCalled();
  });

  it('POST /complete-turn: starts the job, which runs f27_complete_turn for that Turn', async () => {
    const res = await call('POST', '/api/engine/complete-turn', { turnId: 7 }, 'admin');
    expect(res.status).toBe(202);
    expect(m('job').create.mock.calls[0]![0].data).toMatchObject({ type: 'complete-turn', createdBy: 1 });
    await vi.waitFor(() => expect(m('job').update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: 'SUCCEEDED' }) })));
    const i = sqlText().findIndex((s) => s.includes('f27_complete_turn'));
    expect((db.$queryRaw as Fn).mock.calls[i]![1]).toBe(7);
    const done = m('job').update.mock.calls.find((c) => c[0].data.status === 'SUCCEEDED')![0].data.result;
    expect(done).toMatchObject({ turnId: 7, status: 'SUBS_OPEN' });
    // The job's last line says what happened, not "Completing Turn 1…".
    expect(m('job').update.mock.calls.map((c) => c[0].data.message).filter(Boolean).at(-1)).toBe('Turn 1 completed. Substitutions open for Turn 2.');
  });

  it('completionMessage names the result for each outcome', async () => {
    const { completionMessage } = await import('../src/engine/admin-routes.js');
    expect(completionMessage(1, 15, false, 'SUBS_OPEN')).toBe('Turn 1 completed. Substitutions open for Turn 2.');
    expect(completionMessage(1, 15, false, 'GAME_LOCKED')).toBe('Turn 1 completed. Turn 2 locked at once: its lock time has passed.');
    expect(completionMessage(2, 15, true, 'TRADES_OPEN')).toBe('Turn 2 and Round 15 completed. Trades open for Round 16.');
    expect(completionMessage(2, 15, true, 'GAME_LOCKED')).toBe('Turn 2 and Round 15 completed. Round 16, Turn 1 locked at once: its lock time has passed.');
    expect(completionMessage(2, 38, true, 'SEASON_OVER')).toBe('Turn 2 and Round 38 completed. The season is over.');
  });

  it('POST /refetch-final: 409 once the game\'s Turn is completed (its scores were made from the stats it has)', async () => {
    m('turnGame').findUnique.mockResolvedValue({ gameCode: 'E2026_1', turn: { status: 'COMPLETED' }, game: { game: 1, seasonCode: 'E2026', homeCode: 'AAA', awayCode: 'BBB' } });
    expect((await call('POST', '/api/engine/refetch-final/E2026_1', undefined, 'admin')).status).toBe(409);
  });

  describe('POST /mark-final', () => {
    const game = (over: Record<string, unknown> = {}) => ({ gameCode: 'E2026_1', turnId: 7, outcome: 'PLAYED', finalAt: null, game: { tipOffAt: new Date(Date.now() - 3_600_000) }, ...over });
    beforeEach(() => {
      settings = settingsRow({ status: 'GAME_LOCKED' });
      m('turnGame').findUnique.mockResolvedValue(game());
      m('turnGame').updateMany.mockResolvedValue({ count: 1 });
    });

    it('is for admins only', async () => {
      expect((await call('POST', '/api/engine/mark-final/E2026_1', undefined, 'me')).status).toBe(403);
      expect(m('turnGame').updateMany).not.toHaveBeenCalled();
    });

    it('sets final_at only while it is still empty, never touches elg_games, and logs who did it', async () => {
      const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
      const res = await call('POST', '/api/engine/mark-final/E2026_1', undefined, 'admin');
      expect(res.status).toBe(200);
      expect(log.mock.calls.some(([line]) => /E2026_1 marked final by user \d+/.test(String(line)))).toBe(true);
      log.mockRestore();
      const arg = m('turnGame').updateMany.mock.calls[0]![0] as { where: Record<string, unknown>; data: { finalAt: Date } };
      expect(arg.where).toEqual({ gameCode: 'E2026_1', finalAt: null });
      expect(arg.data.finalAt).toBeInstanceOf(Date);
      expect(m('elgGame').update).not.toHaveBeenCalled();
      expect(m('elgGame').updateMany).not.toHaveBeenCalled();
    });

    it('409 when already final (also when another request won the race)', async () => {
      m('turnGame').updateMany.mockResolvedValue({ count: 0 });
      expect((await call('POST', '/api/engine/mark-final/E2026_1', undefined, 'admin')).status).toBe(409);
    });

    it('409 outside the current Turn, before the lock, for a postponed game or one not tipped off', async () => {
      const cases: [Record<string, unknown>, Record<string, unknown>][] = [
        [{}, { turnId: 8 }],
        [{ status: 'TRADES_OPEN', currentTurn: { id: 7, number: 1, status: 'UPCOMING', roundId: 3, lockAt: new Date(Date.now() + 3_600_000) } }, {}],
        [{}, { outcome: 'POSTPONED' }],
        [{}, { game: { tipOffAt: new Date(Date.now() + 3_600_000) } }],
        [{}, { game: { tipOffAt: null } }],
      ];
      for (const [s, g] of cases) {
        settings = settingsRow({ status: 'GAME_LOCKED', ...s });
        m('turnGame').findUnique.mockResolvedValue(game(g));
        expect((await call('POST', '/api/engine/mark-final/E2026_1', undefined, 'admin')).status, JSON.stringify([s, g])).toBe(409);
      }
      expect(m('turnGame').updateMany).not.toHaveBeenCalled();
    });

    it('404 for a game in no Turn or a bad code', async () => {
      m('turnGame').findUnique.mockResolvedValue(null);
      expect((await call('POST', '/api/engine/mark-final/E2026_99', undefined, 'admin')).status).toBe(404);
      expect((await call('POST', '/api/engine/mark-final/DROP', undefined, 'admin')).status).toBe(404);
    });
  });

  it('POST /refetch-final: 404 for a game in no Turn', async () => {
    m('turnGame').findUnique.mockResolvedValue(null);
    expect((await call('POST', '/api/engine/refetch-final/E2026_99', undefined, 'admin')).status).toBe(404);
    expect((await call('POST', '/api/engine/refetch-final/DROP', undefined, 'admin')).status).toBe(404);
  });
});

describe('/api/euroleague-sync', () => {
  it('is for admins only', async () => {
    expect((await call('POST', '/api/euroleague-sync/teams', undefined, 'me')).status).toBe(403);
    expect((await call('GET', '/api/euroleague-sync/runs', undefined, 'me')).status).toBe(403);
  });

  it('answers 404 for an unknown part', async () => {
    expect((await call('POST', '/api/euroleague-sync/everything', undefined, 'admin')).status).toBe(404);
    expect(m('job').create).not.toHaveBeenCalled();
  });

  it('starts each part as its own job type', async () => {
    for (const [part, type] of [['teams', 'sync-teams'], ['rosters', 'sync-rosters'], ['games', 'sync-games'], ['stats', 'sync-stats']]) {
      m('job').create.mockClear();
      const res = await call('POST', `/api/euroleague-sync/${part}`, undefined, 'admin');
      expect(res.status, part).toBe(202);
      expect(m('job').create.mock.calls[0]![0].data.type).toBe(type);
    }
  });

  it('GET /runs: the last run of each part', async () => {
    m('job').findFirst.mockImplementation(async ({ where }: { where: { type: string } }) => (where.type === 'sync-stats' ? { id: 3, type: 'sync-stats', status: 'SUCCEEDED' } : null));
    const body = await json<{ parts: string[]; runs: Record<string, unknown> }>(await call('GET', '/api/euroleague-sync/runs', undefined, 'admin'));
    expect(body.parts).toEqual(['teams', 'rosters', 'games', 'stats']);
    expect(body.runs['sync-stats']).toMatchObject({ id: 3 });
    expect(body.runs['sync-teams']).toBeNull();
    expect(Object.keys(body.runs)).toContain('live-fetch');
  });
});

describe('POST /api/game-players/check-new', () => {
  const check = () => call('POST', '/api/game-players/check-new', undefined, 'admin');
  const open = (over: Record<string, unknown> = {}) =>
    settingsRow({ status: 'TRADES_OPEN', currentTurn: { id: 7, number: 1, status: 'UPCOMING', roundId: 3, lockAt: new Date(Date.now() + 86_400_000) }, ...over });

  it('is for admins only', async () => {
    expect((await call('POST', '/api/game-players/check-new', undefined, 'me')).status).toBe(403);
    expect(m('job').create).not.toHaveBeenCalled();
  });

  it('starts its job while trades are open', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined); // the job itself has no fake data here
    settings = open();
    expect((await check()).status).toBe(202);
    expect(m('job').create.mock.calls[0]![0].data.type).toBe('check-new-players');
  });

  it.each([
    ['Substitutions open', () => open({ status: 'SUBS_OPEN' })],
    ['Live games', () => open({ status: 'GAME_LOCKED' })],
    ['Check results', () => open({ status: 'CHECK_LIVE_SCORES' })],
    ['a lock time that has passed', () => open({ currentTurn: { id: 7, lockAt: new Date(Date.now() - 1000) } })],
  ])('answers 409 in %s', async (_name, row) => {
    settings = row();
    const res = await check();
    expect(res.status).toBe(409);
    expect((await json<{ error: string }>(res)).error).toMatch(/Trades open/);
    expect(m('job').create).not.toHaveBeenCalled();
  });

  it('answers 409 while a season simulation is running or paused', async () => {
    settings = open();
    (db.$queryRaw as Fn).mockImplementation(async () => [{ exists: true }]);
    const res = await check();
    expect(res.status).toBe(409);
    expect((await json<{ error: string }>(res)).error).toMatch(/simulation/);
    expect(m('job').create).not.toHaveBeenCalled();
  });
});

/** The first locks of Rounds 15 and 16, as roundSquadChanges reads them. */
const LOCKS = [{ number: 15, at: new Date('2026-12-10T18:00:00Z') }, { number: 16, at: new Date('2026-12-17T18:00:00Z') }];

describe('GET /api/game-players/squad-changes', () => {
  const get = (query = '', who: 'admin' | 'me' = 'admin') => call('GET', `/api/game-players/squad-changes${query}`, undefined, who);
  type Body = { round: number | null; latest: number | null; changes: { added: unknown[] } | null };
  const since = new Date('2026-12-15T00:00:00Z');
  /** `simulation`: f27_sim exists. */
  const answer = (locks: unknown[], simulation = false) =>
    (db.$queryRaw as Fn).mockImplementation(async (sql: TemplateStringsArray) => {
      const text = sql.join('');
      if (text.includes('to_reg')) return [{ exists: simulation }];
      if (text.includes('min(')) return locks;
      return [{ coach: false, id: 9, code: 'N1', name: 'NEW, ONE', club: 'BAS', before: null, since, initial_value: 8.2, price: 8.4 }];
    });
  beforeEach(() => {
    settings = settingsRow();
    m('round').findFirst.mockResolvedValue(null);
  });

  it('is for admins only', async () => {
    expect((await get('', 'me')).status).toBe(403);
  });

  it.each([false, true])('shows the current Round by default, in any game status (simulation: %s)', async (simulation) => {
    answer(LOCKS, simulation);
    const res = await get();
    expect(res.status).toBe(200);
    const body = await json<Body>(res);
    expect(body).toMatchObject({ round: 16, latest: 16 });
    expect(body.changes!.added).toEqual([{ id: 9, playerCode: 'N1', name: 'NEW, ONE', teamCode: 'BAS', since: since.toISOString(), initialValue: 8.2, price: 8.4 }]);
  });

  it('shows an earlier Round, and never one the game has not reached', async () => {
    answer([{ number: 14, at: new Date('2026-12-03T18:00:00Z') }, LOCKS[0]]);
    expect(await json(await get('?round=15'))).toMatchObject({ round: 15, latest: 16 });
    expect((await get('?round=17')).status).toBe(404);
    expect((await get('?round=x')).status).toBe(400);
  });

  it('has nothing to compare without a lock time, and no Round before the season starts', async () => {
    answer([LOCKS[0]]);
    expect(await json(await get())).toEqual({ round: 16, latest: 16, changes: null });
    clearMemoryCache();
    settings = settingsRow({ currentRound: null, currentTurn: null });
    expect(await json(await get())).toEqual({ round: null, latest: null, changes: null });
  });

  it("offers another season's Rounds up to the last started one", async () => {
    m('round').findFirst.mockResolvedValue({ number: 16 });
    answer(LOCKS);
    expect(await json(await get('?season=E2025'))).toMatchObject({ round: 16, latest: 16 });
    expect(m('round').findFirst.mock.calls[0]![0].where).toMatchObject({ seasonCode: 'E2025' });
  });
});

describe('GET /api/game-players/simulated-round', () => {
  const open = (over: Record<string, unknown> = {}) =>
    settingsRow({ status: 'TRADES_OPEN', currentTurn: { id: 7, number: 1, status: 'UPCOMING', roundId: 3, lockAt: new Date(Date.now() + 86_400_000) }, ...over });
  const get = (path = '', who: 'admin' | 'me' = 'admin') => call('GET', `/api/game-players/simulated-round${path}`, undefined, who);
  const simulating = (rows: unknown[] = []) =>
    (db.$queryRaw as Fn).mockImplementation(async (sql: TemplateStringsArray) =>
      sql.join('').includes('to_reg') ? [{ exists: true }] : sql.join('').includes('min(') ? LOCKS : rows);

  it('is for admins only', async () => {
    expect((await get('', 'me')).status).toBe(403);
    expect((await get('/changes', 'me')).status).toBe(403);
  });

  it('names the Round during a simulation, and none without one', async () => {
    settings = open();
    (db.$queryRaw as Fn).mockImplementation(async () => [{ exists: false }]);
    expect(await json(await get())).toEqual({ round: null });
    simulating();
    expect(await json(await get())).toEqual({ round: 16 });
  });

  it('reports the changes without starting a job or writing', async () => {
    settings = open();
    simulating([{ coach: false, id: 9, code: 'N1', name: 'NEW, ONE', club: 'BAS', before: null, since: null, initial_value: 8.2, price: 8.2 }]);
    const res = await get('/changes');
    expect(res.status).toBe(200);
    const body = await json<{ round: number; changes: { added: unknown[] } }>(res);
    expect(body.round).toBe(16);
    expect(body.changes.added).toEqual([{ id: 9, playerCode: 'N1', name: 'NEW, ONE', teamCode: 'BAS', since: null, initialValue: 8.2, price: 8.2 }]);
    expect(m('job').create).not.toHaveBeenCalled();
  });

  it('answers 409 without a simulation, outside Trades open and while a step runs', async () => {
    settings = open();
    (db.$queryRaw as Fn).mockImplementation(async () => [{ exists: false }]);
    expect((await get('/changes')).status).toBe(409);
    simulating();
    m('job').findFirst.mockResolvedValueOnce({ id: 9 });
    expect((await get('/changes')).status).toBe(409);
    clearMemoryCache();
    settings = open({ status: 'SUBS_OPEN' });
    expect((await get('/changes')).status).toBe(409);
  });
});

describe('GET /api/cron/tick', () => {
  beforeEach(() => {
    settings = settingsRow({ status: 'TRADES_OPEN', currentTurn: { id: 7, number: 1, status: 'UPCOMING', roundId: 3, lockAt: new Date(Date.now() + 7 * 86_400_000) } });
    m('turn').findFirst.mockResolvedValue({ number: 1 });
  });
  afterEach(() => {
    delete process.env.CRON_SECRET;
  });

  it('answers 401 without a configured secret, whatever the header', async () => {
    process.env.CRON_SECRET = '';
    expect((await call('GET', '/api/cron/tick', undefined, undefined, { authorization: 'Bearer ' })).status).toBe(401);
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it('answers 401 for a wrong secret, and ticks with the right one', async () => {
    process.env.CRON_SECRET = SECRET;
    expect((await call('GET', '/api/cron/tick', undefined, undefined, { authorization: 'Bearer nope' })).status).toBe(401);
    const res = await call('GET', '/api/cron/tick', undefined, undefined, { authorization: `Bearer ${SECRET}` });
    expect(res.status).toBe(200);
    expect(await json(res)).toEqual({ skipped: null, locked: null, live: null, checkLiveScores: false, reminders: 0, errors: 0 });
    expect(sqlText()[0]).toContain('pg_try_advisory_xact_lock');
  });

  it('runs the hourly clean-up after the tick, once per hour', async () => {
    process.env.CRON_SECRET = SECRET;
    resetCleanupClock();
    const deletes = { refreshToken: vi.fn(async () => ({ count: 2 })), emailToken: vi.fn(async () => ({ count: 0 })), user: vi.fn(async () => ({ count: 1 })) };
    for (const [name, fn] of Object.entries(deletes)) db[name] = { ...(db[name] ?? model()), deleteMany: fn } as never;
    const info = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    try {
      expect((await call('GET', '/api/cron/tick', undefined, undefined, { authorization: `Bearer ${SECRET}` })).status).toBe(200);
      expect((await call('GET', '/api/cron/tick', undefined, undefined, { authorization: `Bearer ${SECRET}` })).status).toBe(200);
      for (const fn of Object.values(deletes)) expect(fn).toHaveBeenCalledTimes(1);
      expect(info).toHaveBeenCalledWith('Clean-up: 2 expired session(s), 0 old email link(s), 1 unverified sign-up(s) deleted');
    } finally {
      info.mockRestore();
    }
  });

  it('logs a failing clean-up and still answers the tick', async () => {
    process.env.CRON_SECRET = SECRET;
    resetCleanupClock();
    db['refreshToken'] = { ...model(), deleteMany: vi.fn(async () => { throw new Error('connection lost\nstack'); }) } as never;
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const res = await call('GET', '/api/cron/tick', undefined, undefined, { authorization: `Bearer ${SECRET}` });
      expect(res.status).toBe(200);
      expect(error).toHaveBeenCalledWith('Clean-up failed:', 'connection lost');
    } finally {
      error.mockRestore();
    }
  });

  it('counts the popularity again at once after a lock, else only when an hour has passed', async () => {
    const { hourlyAfterTick } = await import('../src/engine/ticker.js');
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      settings = { ...settings!, popularityAt: new Date() } as never;
      await hourlyAfterTick({ errors: [] });
      expect(db.$transaction).not.toHaveBeenCalled();
      await hourlyAfterTick({ errors: [], lineups: 3 });
      expect(db.$transaction).toHaveBeenCalledTimes(1);
    } finally {
      error.mockRestore();
    }
  });

  it('is not a POST route (Vercel Cron calls GET)', async () => {
    process.env.CRON_SECRET = SECRET;
    expect((await call('POST', '/api/cron/tick', undefined, undefined, { authorization: `Bearer ${SECRET}` })).status).toBe(404);
  });
});

describe('PATCH /api/turns/games/:gameCode (outcome)', () => {
  it('sets Played, Postponed or Cancelled and locks the assignment', async () => {
    m('turnGame').findUnique.mockResolvedValue({ turn: { status: 'LOCKED' } });
    m('turnGame').update.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({ gameCode: 'E2026_5', ...data }));
    const res = await call('PATCH', '/api/turns/games/E2026_5', { outcome: 'POSTPONED' }, 'admin');
    expect(res.status).toBe(200);
    expect(m('turnGame').update).toHaveBeenCalledWith({ where: { gameCode: 'E2026_5' }, data: { outcome: 'POSTPONED', locked: true }, select: expect.anything() });
  });

  it('refuses a bad outcome, a completed Turn and non-admins', async () => {
    m('turnGame').findUnique.mockResolvedValue({ turn: { status: 'COMPLETED' } });
    expect((await call('PATCH', '/api/turns/games/E2026_5', { outcome: 'ABANDONED' }, 'admin')).status).toBe(400);
    expect((await call('PATCH', '/api/turns/games/E2026_5', { outcome: 'CANCELLED' }, 'admin')).status).toBe(409);
    expect((await call('PATCH', '/api/turns/games/E2026_5', { outcome: 'CANCELLED' }, 'me')).status).toBe(403);
    expect(m('turnGame').update).not.toHaveBeenCalled();
  });
});

describe('GET /api/public/rankings', () => {
  const team = (id: number, over: Record<string, unknown> = {}) => ({
    id,
    name: `Team ${id}`,
    user: { firstName: 'Nikos', lastName: `Galis${id}`, name: 'ng' },
    favouriteTeam: { code: 'AAA', tvCode: 'TVA', crestUrl: 'https://media-cdn.cortextech.io/AAA.png' },
    ...over,
  });
  beforeEach(() => {
    m('round').findMany.mockResolvedValue([{ id: 2, number: 15, name: 'Round 15', status: 'COMPLETED' }, { id: 3, number: 16, name: 'Round 16', status: 'IN_PROGRESS' }]);
    m('userteam').count.mockResolvedValue(3);
    m('userteam').findMany.mockResolvedValue([
      { ...team(4), globalRank: 1, seasonScore: D(410.5) },
      { ...team(9, { favouriteTeam: { code: 'BBB', tvCode: null, crestUrl: 'https://evil.example.com/x.png' } }), globalRank: 2, seasonScore: D(398) },
      { ...team(11), globalRank: null, seasonScore: D(0) },
    ]);
  });

  it('lists the Global League without a session: rank, team, owner\'s full name, crest, score', async () => {
    const body = await json<Record<string, unknown>>(await call('GET', '/api/public/rankings'));
    expect(body).toMatchObject({ scope: 'season', round: null, total: 3, page: 1, pageSize: 50, rounds: [{ number: 15 }, { number: 16 }] });
    expect(body.items).toEqual([
      { rank: 1, teamId: 4, name: 'Team 4', ownerName: 'Nikos Galis4', favouriteTeamTag: 'TVA', crestUrl: 'https://media-cdn.cortextech.io/AAA.png', score: 410.5 },
      { rank: 2, teamId: 9, name: 'Team 9', ownerName: 'Nikos Galis9', favouriteTeamTag: 'BBB', crestUrl: null, score: 398 },
      // Not ranked yet: listed last, without a rank or a score.
      { rank: null, teamId: 11, name: 'Team 11', ownerName: 'Nikos Galis11', favouriteTeamTag: 'TVA', crestUrl: 'https://media-cdn.cortextech.io/AAA.png', score: null },
    ]);
    const args = m('userteam').findMany.mock.calls[0]![0];
    expect(args).toMatchObject({ where: { seasonCode: 'E2026' }, orderBy: [{ globalRank: { sort: 'asc', nulls: 'last' } }, { id: 'asc' }], take: 50, skip: 0 });
    expect(args.where.globalRank).toBeUndefined();
    expect(JSON.stringify(args.select)).not.toMatch(/email/);
  });

  it('is cached, except searches', async () => {
    await call('GET', '/api/public/rankings');
    await call('GET', '/api/public/rankings');
    expect(m('userteam').findMany).toHaveBeenCalledTimes(1);
    await call('GET', '/api/public/rankings?q=galis');
    await call('GET', '/api/public/rankings?q=galis');
    expect(m('userteam').findMany).toHaveBeenCalledTimes(3);
    expect(m('userteam').findMany.mock.calls[2]![0].where.OR).toHaveLength(4);
  });

  it('searches the display name only of owners without a first and last name, as the page shows them', async () => {
    await call('GET', '/api/public/rankings?q=galis');
    const like = { contains: 'galis', mode: 'insensitive' };
    expect(m('userteam').findMany.mock.calls[0]![0].where.OR).toEqual([
      { name: like },
      { user: { firstName: like } },
      { user: { lastName: like } },
      { user: { name: like, AND: [{ OR: [{ firstName: null }, { firstName: '' }] }, { OR: [{ lastName: null }, { lastName: '' }] }] } },
    ]);
  });

  it('drops LIKE wildcards from the search; a search of wildcards only is no search', async () => {
    await call('GET', `/api/public/rankings?q=${encodeURIComponent('ga%li_s\\')}`);
    const where = m('userteam').findMany.mock.calls[0]![0].where;
    expect(where.OR[0]).toEqual({ name: { contains: 'galis', mode: 'insensitive' } });
    m('userteam').findMany.mockClear();
    await call('GET', `/api/public/rankings?q=${encodeURIComponent('%_%')}`);
    expect(m('userteam').findMany.mock.calls[0]![0].where.OR).toBeUndefined();
  });

  it('refuses a search over 24 characters and bad pages', async () => {
    expect((await call('GET', `/api/public/rankings?q=${'x'.repeat(25)}`)).status).toBe(400);
    expect((await call('GET', '/api/public/rankings?page=0')).status).toBe(400);
    expect((await call('GET', '/api/public/rankings?scope=league')).status).toBe(400);
  });

  it('lists every team without ranks on the Round view until a Round has ranks', async () => {
    m('round').findMany.mockResolvedValue([]);
    const body = await json<{ round: null; items: { rank: number | null; score: number | null }[] }>(await call('GET', '/api/public/rankings?scope=round'));
    expect(body.round).toBeNull();
    expect(body.items).toHaveLength(3);
    expect(body.items.every((t) => t.rank === null && t.score === null)).toBe(true);
  });

  it('shows the latest ranked Round by default, marked provisional until it is completed', async () => {
    m('userteamRound').count.mockResolvedValue(1);
    m('userteamRound').findMany.mockResolvedValue([{ rank: 1, score: D(88.1), userteam: team(4) }]);
    const body = await json<Record<string, unknown>>(await call('GET', '/api/public/rankings?scope=round'));
    expect(body).toMatchObject({ scope: 'round', round: { number: 16, provisional: true }, items: [{ rank: 1, score: 88.1, ownerName: 'Nikos Galis4' }] });
    expect(m('userteamRound').findMany.mock.calls[0]![0].where).toMatchObject({ roundId: 3, rank: { not: null } });
    const r15 = await json<Record<string, unknown>>(await call('GET', '/api/public/rankings?scope=round&round=15'));
    expect(r15).toMatchObject({ round: { number: 15, provisional: false } });
  });
});

describe('GET /api/public/rankings for one league', () => {
  const galis = { id: 4, name: 'Team 4', user: { firstName: 'Nikos', lastName: 'Galis', name: 'ng' }, favouriteTeam: { code: 'AAA', tvCode: 'TVA', crestUrl: null } };
  beforeEach(() => {
    m('round').findMany.mockResolvedValue([{ id: 3, number: 16, name: 'Round 16', status: 'IN_PROGRESS' }]);
    m('elgTeam').findMany.mockResolvedValue([{ code: 'AAA', name: 'AAA Club' }]);
    m('elgTeam').findUnique.mockResolvedValue({ name: 'AAA Basketball Club', abbreviatedName: 'AAA Club' });
    m('userteam').count.mockResolvedValue(1);
    m('userteam').findMany.mockResolvedValue([{ ...galis, globalRank: 812, seasonScore: D(410.5) }]);
    m('userteamRound').count.mockResolvedValue(1);
    m('userteamRound').findMany.mockResolvedValue([{ rank: 640, score: D(88.1), userteam: galis }]);
    db.$queryRaw = vi.fn(async () => [{ id: 4, league_rank: 7 }]);
  });

  it('lists a country\'s managers with the ranks inside the league, also in a search', async () => {
    const body = await json<Record<string, unknown>>(await call('GET', '/api/public/rankings?country=GR&q=galis'));
    expect(body).toMatchObject({ league: { kind: 'country', code: 'GR', name: 'Greece' }, items: [{ teamId: 4, rank: 7, score: 410.5 }] });
    const where = m('userteam').findMany.mock.calls[0]![0].where;
    expect(where).toMatchObject({ seasonCode: 'E2026', deactivatedAt: null, user: { countryCode: 'GR' } });
    expect(where.OR).toHaveLength(4);
  });

  it('lists a club\'s teams, by season and by Round', async () => {
    const season = await json<Record<string, unknown>>(await call('GET', '/api/public/rankings?club=AAA'));
    expect(season).toMatchObject({ league: { kind: 'club', code: 'AAA', name: 'AAA Club' }, items: [{ rank: 7 }] });
    const round = await json<Record<string, unknown>>(await call('GET', '/api/public/rankings?club=AAA&scope=round'));
    expect(round).toMatchObject({ round: { number: 16 }, items: [{ rank: 7, score: 88.1 }] });
    expect(m('userteamRound').findMany.mock.calls[0]![0].where).toMatchObject({ roundId: 3, userteam: { deactivatedAt: null, favouriteTeamCode: 'AAA' } });
  });

  it('caches each league on its own', async () => {
    for (const league of ['', 'country=GR', 'club=AAA', 'country=GR', '']) await call('GET', `/api/public/rankings?${league}`);
    expect(m('userteam').findMany).toHaveBeenCalledTimes(3);
  });

  it('refuses both at once and unknown leagues, before anything is cached', async () => {
    expect((await call('GET', '/api/public/rankings?country=GR&club=AAA')).status).toBe(400);
    expect((await call('GET', '/api/public/rankings?country=XX')).status).toBe(400);
    expect((await call('GET', '/api/public/rankings?club=ZZZ')).status).toBe(404);
    expect(m('userteam').findMany).not.toHaveBeenCalled();
  });
});

describe('account: Round reminders switch', () => {
  it('shows it and turns it on', async () => {
    expect(await json(await call('GET', '/api/account', undefined, 'me'))).toMatchObject({ roundReminders: false });
    m('user').update.mockResolvedValue({});
    expect((await call('PATCH', '/api/account', { roundReminders: true }, 'me')).status).toBe(200);
    expect(m('user').update.mock.calls[0]![0]).toMatchObject({ where: { id: 5 }, data: { roundReminders: true } });
    expect((await call('PATCH', '/api/account', { roundReminders: 'yes' }, 'me')).status).toBe(400);
  });
});

describe('/api/engine/reset (testing only)', () => {
  const executed = () => (db.$executeRaw as Fn).mock.calls.map((c) => (c[0] as TemplateStringsArray).join('?'));
  beforeEach(() => {
    db.$executeRaw = vi.fn(async () => 3);
    m('round').findFirst.mockResolvedValue({ id: 1, number: 1, turns: [{ id: 1, number: 1 }] });
    m('userteam').count.mockResolvedValue(9);
    m('gameSettings').update.mockResolvedValue({});
    vi.stubEnv('ALLOW_GAME_RESET', 'true');
  });
  afterEach(() => {
    vi.stubEnv('VERCEL_ENV', '');
    vi.stubEnv('ALLOW_GAME_RESET', '');
  });

  it('is allowed in development, on a flagged Preview, never in Production', async () => {
    const { resetAllowed } = await import('../src/engine/reset.js');
    const on = { ALLOW_GAME_RESET: 'true' };
    // Opt-in only: nothing without the flag, development included.
    expect(resetAllowed({ NODE_ENV: 'development' })).toBe(false);
    expect(resetAllowed({ NODE_ENV: 'development', ...on })).toBe(true);
    expect(resetAllowed({ NODE_ENV: 'production', VERCEL: '1', VERCEL_ENV: 'preview' })).toBe(false);
    expect(resetAllowed({ NODE_ENV: 'production', VERCEL: '1', VERCEL_ENV: 'preview', ...on })).toBe(true);
    // Never in Production, nor on a production server off Vercel, whatever the flag says.
    expect(resetAllowed({ NODE_ENV: 'production', VERCEL: '1', VERCEL_ENV: 'production', ...on })).toBe(false);
    expect(resetAllowed({ NODE_ENV: 'development', VERCEL_ENV: 'production', ...on })).toBe(false);
    expect(resetAllowed({ NODE_ENV: 'production', ...on })).toBe(false);
  });

  it('is for admins, needs the typed RESET, and answers 404 where it is not allowed', async () => {
    expect((await call('POST', '/api/engine/reset', { confirm: 'RESET' }, 'me')).status).toBe(403);
    expect((await call('POST', '/api/engine/reset', { confirm: 'reset' }, 'admin')).status).toBe(400);
    expect((await call('POST', '/api/engine/reset', {}, 'admin')).status).toBe(400);
    vi.stubEnv('ALLOW_GAME_RESET', '');
    expect((await call('POST', '/api/engine/reset', { confirm: 'RESET' }, 'admin')).status).toBe(404);
    vi.stubEnv('ALLOW_GAME_RESET', 'true');
    vi.stubEnv('VERCEL_ENV', 'production');
    expect((await call('POST', '/api/engine/reset', { confirm: 'RESET' }, 'admin')).status).toBe(404);
    expect(await json(await call('GET', '/api/engine/turn', undefined, 'admin'))).toMatchObject({ resetAllowed: false });
    expect(m('job').create).not.toHaveBeenCalled();
  });

  it('keeps the teams by default: clears results, prices back, game on Round 1 Turn 1, Trades open', async () => {
    expect(await json(await call('GET', '/api/engine/turn', undefined, 'admin'))).toMatchObject({ resetAllowed: true });
    const res = await call('POST', '/api/engine/reset', { confirm: 'RESET' }, 'admin');
    expect(res.status).toBe(202);
    expect(m('job').create.mock.calls[0]![0].data).toMatchObject({ type: 'reset-season' });
    await vi.waitFor(() => expect(m('job').update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: 'SUCCEEDED' }) })));
    const sql = executed();
    for (const table of ['userteam_turns', 'userteam_rounds', 'round_reminders_log', 'players_performance', 'players_statistics', 'elg_live_stats', 'elg_live_games']) {
      expect(sql.some((q) => q.includes(`DELETE FROM ${table}`))).toBe(true);
    }
    expect(sql.some((q) => q.includes('SET price = initial_value'))).toBe(true);
    expect(sql.some((q) => q.includes('DELETE FROM userteams'))).toBe(false);
    expect(sql.some((q) => q.includes('UPDATE userteams SET season_score = 0'))).toBe(true);
    // Every statement is scoped to the season, passed as a parameter.
    expect((db.$executeRaw as Fn).mock.calls.every((c) => c.slice(1).includes('E2026'))).toBe(true);
    expect(m('gameSettings').update.mock.calls[0]![0].data).toMatchObject({ currentRoundId: 1, currentTurnId: 1, status: 'TRADES_OPEN', lastLivePollAt: null, liveError: null });
    expect(m('job').update.mock.calls.map((c) => c[0].data.message).filter(Boolean).at(-1)).toMatch(/^Back to Round 1, Turn 1, Trades open\. 3 price/);
  });

  it('never deletes game players and changes nothing on them but price = initial_value (imported values survive)', async () => {
    // The fake client has no `player` model, so any Prisma call on game players would fail the job here as well.
    for (const teams of ['keep', 'empty', 'delete']) {
      (db.$executeRaw as Fn).mockClear();
      m('job').update.mockClear();
      expect((await call('POST', '/api/engine/reset', { confirm: 'RESET', teams }, 'admin')).status).toBe(202);
      await vi.waitFor(() => expect(m('job').update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: 'SUCCEEDED' }) })));
      const flat = executed().map((q) => q.replace(/\s+/g, ' ').trim());
      expect(flat.some((q) => /DELETE FROM players\b/.test(q))).toBe(false);
      const playerUpdates = flat.filter((q) => /UPDATE players\b/.test(q));
      expect(playerUpdates).toHaveLength(1);
      expect(playerUpdates[0]).toMatch(/^UPDATE players SET price = initial_value WHERE /);
      expect(flat.some((q) => /initial_value\s*=/.test(q.replace('price = initial_value', '')))).toBe(false);
    }
  });

  it('deletes the season\'s teams when asked', async () => {
    expect((await call('POST', '/api/engine/reset', { confirm: 'RESET', teams: 'delete' }, 'admin')).status).toBe(202);
    await vi.waitFor(() => expect(m('job').update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: 'SUCCEEDED' }) })));
    expect(executed().some((q) => q.includes('DELETE FROM userteams'))).toBe(true);
    expect(executed().some((q) => q.includes('UPDATE userteams'))).toBe(false);
  });

  it('empties the season\'s teams when asked (the season simulation)', async () => {
    expect((await call('POST', '/api/engine/reset', { confirm: 'RESET', teams: 'empty' }, 'admin')).status).toBe(202);
    await vi.waitFor(() => expect(m('job').update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: 'SUCCEEDED' }) })));
    const flat = executed().map((q) => q.replace(/\s+/g, ' ').trim());
    expect(flat.some((q) => q.startsWith('DELETE FROM userteam_slots'))).toBe(true);
    expect(flat.some((q) => q.startsWith('UPDATE userteams SET budget ='))).toBe(true);
    expect(flat.some((q) => q.includes('DELETE FROM userteams '))).toBe(false);
    expect(m('job').update.mock.calls.map((c) => c[0].data.message).filter(Boolean).at(-1)).toMatch(/ 9 team\(s\) emptied\.$/); // the active teams
  });

  it('refuses an unknown teams mode', async () => {
    expect((await call('POST', '/api/engine/reset', { confirm: 'RESET', teams: 'bogus' }, 'admin')).status).toBe(400);
  });
});
