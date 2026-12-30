// The admin panel's Season simulation routes (/api/simulation) against a fake Prisma client and a mocked runner:
// admins only, hidden (404) unless ALLOW_GAME_RESET=true on a local database, one run at a time.
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Prisma } from '../src/generated/prisma/client.js';
import { clearMemoryCache } from '../src/lib/cache.js';
import { stubFrontend } from './helpers.js';

type Fn = ReturnType<typeof vi.fn>;
const model = () => ({ findUnique: vi.fn(), findFirst: vi.fn(), findMany: vi.fn(), count: vi.fn(), create: vi.fn(), update: vi.fn(), updateMany: vi.fn() });
const db = vi.hoisted(() => ({}) as Record<string, ReturnType<typeof model>> & { $transaction?: Fn; $queryRaw?: Fn; $executeRaw?: Fn });
vi.mock('../src/db.js', () => ({ prisma: db }));
const sim = vi.hoisted(() => ({ job: vi.fn(), continue: vi.fn(), end: vi.fn(), users: vi.fn() }));
vi.mock('../src/sim/run.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/sim/run.js')>()),
  simulationJob: sim.job,
  continueJob: sim.continue,
  endJob: sim.end,
  addUsersJob: sim.users,
}));

const ADMIN = { id: 1, role: 'ADMIN', status: 'ACTIVE', emailVerifiedAt: new Date('2026-01-01') };
const ME = { id: 5, role: 'USER', status: 'ACTIVE', emailVerifiedAt: new Date('2026-01-01') };
const TOKEN = 'a'.repeat(43);
const LOCAL = 'postgresql://u:p@localhost:5432/fantasy27';
let server: Server;
let base: string;
const cookie: Record<string, string> = {};

beforeAll(async () => {
  vi.stubEnv('REDIS_URL', '');
  vi.stubEnv('KV_URL', '');
  process.env.JWT_SECRET ??= 'test-secret-for-vitest-only-0123456789abcdef';
  process.env.DATABASE_URL ??= LOCAL;
  const tokens = await import('../src/auth/tokens.js');
  cookie.admin = `access_token=${tokens.signAccessToken(ADMIN)}`;
  cookie.me = `access_token=${tokens.signAccessToken(ME)}`;
  const { createApp } = await import('../src/create-app.js');
  server = createApp({ frontend: stubFrontend }).listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

function call(method: string, path: string, who?: 'admin' | 'me', body?: unknown) {
  return fetch(base + path, {
    method,
    headers: { cookie: [`csrf_token=${TOKEN}`, ...(who ? [cookie[who]] : [])].join('; '), 'X-CSRF-Token': TOKEN, ...(body !== undefined && { 'Content-Type': 'application/json' }) },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
}
const m = (name: string) => db[name]!;

function allow(on: boolean, url = LOCAL) {
  vi.stubEnv('ALLOW_GAME_RESET', on ? 'true' : '');
  vi.stubEnv('DATABASE_URL', url);
  vi.stubEnv('DATABASE_URL_POOLED', '');
  vi.stubEnv('NODE_ENV', 'test');
  vi.stubEnv('VERCEL', '');
}

beforeEach(() => {
  for (const name of ['user', 'gameSettings', 'job', 'userteam']) db[name] = model();
  clearMemoryCache();
  allow(true);
  for (const fn of Object.values(sim)) {
    fn.mockReset();
    fn.mockImplementation(() => async () => ({ rounds: [] }));
  }
  m('user').findUnique.mockImplementation(async ({ where }: { where: { id: number } }) => {
    const u = [ADMIN, ME].find((x) => x.id === where.id);
    return u ? { ...u, email: 'me@example.com', name: 'Me', passwordHash: 'x', oauthAccounts: [] } : null;
  });
  m('gameSettings').findUnique.mockResolvedValue({
    seasonCode: 'E2026',
    status: 'SUBS_OPEN',
    currentRound: { number: 18 },
    currentTurn: { number: 2 },
  });
  m('userteam').count.mockResolvedValue(24);
  m('userteam').findMany.mockResolvedValue([{ id: 3, name: 'Bausada1' }]);
  m('job').findFirst.mockResolvedValue(null);
  m('job').updateMany.mockResolvedValue({ count: 0 });
  db.$queryRaw = vi.fn(async () => [{ exists: false }]); // no scratch schema: no heartbeat
  m('job').create.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({ id: 42, ...data }));
  m('job').update.mockResolvedValue({});
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.stubEnv('REDIS_URL', '');
  vi.stubEnv('KV_URL', '');
});

describe('/api/simulation', () => {
  it('is for admins only', async () => {
    for (const [method, path] of [['GET', '/api/simulation/allowed'], ['GET', '/api/simulation'], ['POST', '/api/simulation/run'], ['POST', '/api/simulation/continue'], ['POST', '/api/simulation/end'], ['POST', '/api/simulation/users']]) {
      expect((await call(method!, path!, 'me')).status, path).toBe(403);
      expect((await call(method!, path!)).status, path).toBe(401);
    }
  });

  it('GET /allowed: only with ALLOW_GAME_RESET=true; the simulation also needs a local database, the reset does not', async () => {
    expect(await (await call('GET', '/api/simulation/allowed', 'admin')).json()).toEqual({ allowed: true, reset: true });
    allow(false);
    expect(await (await call('GET', '/api/simulation/allowed', 'admin')).json()).toEqual({ allowed: false, reset: false });
    allow(true, 'postgresql://u:p@db.prisma.io:5432/postgres');
    expect(await (await call('GET', '/api/simulation/allowed', 'admin')).json()).toEqual({ allowed: false, reset: true });
    allow(true);
    vi.stubEnv('NODE_ENV', 'production');
    expect(await (await call('GET', '/api/simulation/allowed', 'admin')).json()).toEqual({ allowed: false, reset: false });
  });

  it('answers 404 to GET and POST where it is not allowed, and starts nothing', async () => {
    allow(false);
    expect((await call('GET', '/api/simulation', 'admin')).status).toBe(404);
    expect((await call('POST', '/api/simulation/run', 'admin')).status).toBe(404);
    expect(m('job').create).not.toHaveBeenCalled();
  });

  it('GET: where the game stands and the last run', async () => {
    m('job').findFirst.mockImplementation(async ({ where }: { where: { status?: string } }) =>
      where.status === 'RUNNING' ? null : { id: 9, type: 'season-sim', status: 'SUCCEEDED', result: { rounds: [] } },
    );
    const res = await call('GET', '/api/simulation', 'admin');
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ state: { round: 18, turn: 2, status: 'SUBS_OPEN', teams: 24 }, myTeams: [{ id: 3, name: 'Bausada1' }], lastJob: { id: 9, status: 'SUCCEEDED' } });
    expect(m('job').findFirst.mock.calls[0]![0]).toMatchObject({ where: { type: 'season-sim' } });
    expect(m('userteam').findMany.mock.calls[0]![0]).toMatchObject({ where: { userId: 1, seasonCode: 'E2026' } });
  });

  it('POST /run: 202 with a season-sim job, seed 27 and the sync on', async () => {
    const res = await call('POST', '/api/simulation/run', 'admin');
    expect(res.status).toBe(202);
    expect(await res.json()).toMatchObject({ id: 42, type: 'season-sim' });
    expect(m('job').create.mock.calls[0]![0].data).toMatchObject({ type: 'season-sim', createdBy: 1 });
    expect(sim.job.mock.calls[0]![2]).toMatchObject({ seed: 27, sync: true, manual: [] });
  });

  it('POST /run: leaves the admin the teams they play', async () => {
    expect((await call('POST', '/api/simulation/run', 'admin', { manualTeamIds: [3] })).status).toBe(202);
    expect(sim.job.mock.calls[0]![2]).toMatchObject({ manual: [3] });
  });

  it.each([[[4]], [['3']], [[3, 4, 5]], ['3']])('POST /run: refuses the teams %j and starts nothing', async (manualTeamIds) => {
    expect((await call('POST', '/api/simulation/run', 'admin', { manualTeamIds })).status).toBe(400);
    expect(m('job').create).not.toHaveBeenCalled();
  });

  it('marks a run that died without a word (no heartbeat for 5 minutes) as failed, before GET and POST', async () => {
    const dead = { id: 8, startedAt: new Date(Date.now() - 30 * 60_000) };
    db.$queryRaw = vi.fn(async () => [{ exists: true, fresh: false }]); // a heartbeat, 5+ minutes old
    m('job').findFirst.mockImplementation(async ({ where }: { where: { status?: string } }) => (where.status === 'RUNNING' ? dead : null));
    expect((await call('GET', '/api/simulation', 'admin')).status).toBe(200);
    expect(m('job').updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 8, status: 'RUNNING' }, data: expect.objectContaining({ status: 'FAILED' }) }));
    m('job').updateMany.mockClear();
    expect((await call('POST', '/api/simulation/run', 'admin')).status).toBe(202);
    expect(m('job').updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 8, status: 'RUNNING' } }));
  });

  it('leaves a run that has just started alone', async () => {
    m('job').findFirst.mockImplementation(async ({ where }: { where: { status?: string } }) =>
      where.status === 'RUNNING' ? { id: 8, startedAt: new Date(Date.now() - 60_000) } : null,
    );
    await call('GET', '/api/simulation', 'admin');
    expect(m('job').updateMany).not.toHaveBeenCalledWith(expect.objectContaining({ where: { id: 8, status: 'RUNNING' } }));
  });

  it('POST /run: 409 while a run is going', async () => {
    m('job').create.mockRejectedValue(new Prisma.PrismaClientKnownRequestError('unique', { code: 'P2002', clientVersion: 'test' }));
    const res = await call('POST', '/api/simulation/run', 'admin');
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: expect.stringContaining('already running') });
  });

  describe('a run with pauses', () => {
    const progress = { phase: 'OPEN', turnId: 7, round: 3, turn: 1, seed: 27, manual: [{ id: 3, name: 'Bausada1' }], managers: { users: [1], emails: [], passwordFile: null }, departed: [], rounds: [], warnings: [], pricesBefore: null };
    /** The scratch schema holds a paused run. */
    const pause = (phase = 'OPEN') => {
      db.$queryRaw = vi.fn(async (sql: TemplateStringsArray) => (sql.join('').includes('SELECT state') ? [{ state: { ...progress, phase } }] : [{ exists: true, fresh: true }]));
    };

    it('GET: where the run waits, null without one', async () => {
      expect(await (await call('GET', '/api/simulation', 'admin')).json()).toMatchObject({ paused: null });
      pause();
      expect(await (await call('GET', '/api/simulation', 'admin')).json()).toMatchObject({ paused: { round: 3, turn: 1, manual: ['Bausada1'], minutes: 3 } });
      db.$queryRaw = vi.fn(async (sql: TemplateStringsArray) => (sql.join('').includes('SELECT state') ? [{ state: { ...progress, minutes: 5 } }] : [{ exists: true, fresh: true }]));
      expect(await (await call('GET', '/api/simulation', 'admin')).json()).toMatchObject({ paused: { minutes: 5 } });
    });

    it('GET: the mode it waits in, null when the game is not at that Turn or its teams still have to move', async () => {
      const at = (status: string, id: number) =>
        m('gameSettings').findUnique.mockResolvedValue({ seasonCode: 'E2026', status, currentTurnId: id, currentRound: { number: 3 }, currentTurn: { number: 1 } });
      const paused = async () => ((await (await call('GET', '/api/simulation', 'admin')).json()) as { paused: { status: string | null } }).paused.status;
      pause();
      for (const status of ['TRADES_OPEN', 'GAME_LOCKED', 'CHECK_LIVE_SCORES', 'SUBS_OPEN']) {
        at(status, 7);
        expect(await paused()).toBe(status);
      }
      at('SUBS_OPEN', 8); // completed on Turn control
      expect(await paused()).toBeNull();
      at('SUBS_OPEN', 7);
      pause('MOVES'); // the last step stopped before the simulated teams had moved
      expect(await paused()).toBeNull();
    });

    it('POST /run: straight through by default, with stops when asked', async () => {
      await call('POST', '/api/simulation/run', 'admin');
      expect(sim.job.mock.calls[0]![2]).toMatchObject({ pauses: false, restart: false });
      await call('POST', '/api/simulation/run', 'admin', { pauses: true });
      expect(sim.job.mock.calls[1]![2]).toMatchObject({ pauses: true });
      expect((await call('POST', '/api/simulation/run', 'admin', { pauses: 'yes' })).status).toBe(400);
    });

    it('POST /run: refuses to throw a paused run away, unless asked to start again', async () => {
      pause();
      const res = await call('POST', '/api/simulation/run', 'admin');
      expect(res.status).toBe(409);
      expect(await res.json()).toMatchObject({ error: expect.stringContaining('paused at Round 3 Turn 1') });
      expect(m('job').create).not.toHaveBeenCalled();
      expect((await call('POST', '/api/simulation/run', 'admin', { restart: true })).status).toBe(202);
      expect(sim.job.mock.calls[0]![2]).toMatchObject({ restart: true });
    });

    it.each(['continue', 'end'] as const)('POST /%s: a season-sim job of its own, 409 when nothing is paused', async (path) => {
      expect((await call('POST', `/api/simulation/${path}`, 'admin')).status).toBe(409);
      expect(m('job').create).not.toHaveBeenCalled();
      pause();
      const res = await call('POST', `/api/simulation/${path}`, 'admin');
      expect(res.status).toBe(202);
      expect(await res.json()).toMatchObject({ id: 42, type: 'season-sim' });
      expect(sim[path]).toHaveBeenCalledTimes(1);
    });

    describe('time for teams', () => {
      it('passes the minutes on to Continue, none without them', async () => {
        pause();
        expect((await call('POST', '/api/simulation/continue', 'admin', { minutes: 3 })).status).toBe(202);
        expect(sim.continue.mock.calls[0]![1]).toMatchObject({ minutes: 3 });
        await call('POST', '/api/simulation/continue', 'admin', { atOnce: 5 });
        expect(sim.continue.mock.calls[1]![1]).toEqual({ minutes: undefined, atOnce: 5, newUsers: undefined });
      });

      it.each([0, -1, 1.5, 31, '3', null])('refuses %j minutes', async (minutes) => {
        pause();
        const res = await call('POST', '/api/simulation/continue', 'admin', { minutes });
        expect(res.status).toBe(400);
        expect(await res.json()).toMatchObject({ fields: { minutes: ['Enter a whole number from 1 to 30.'] } });
        expect(m('job').create).not.toHaveBeenCalled();
      });

      it('is for admins only', async () => {
        pause();
        expect((await call('POST', '/api/simulation/continue', 'me', { minutes: 3 })).status).toBe(403);
        expect(sim.continue).not.toHaveBeenCalled();
      });
    });

    describe('teams saving at once', () => {
      it('passes the number on to Continue, 1 without one', async () => {
        pause();
        expect((await call('POST', '/api/simulation/continue', 'admin', { atOnce: 50 })).status).toBe(202);
        expect(sim.continue.mock.calls[0]![1]).toMatchObject({ atOnce: 50 });
        await call('POST', '/api/simulation/continue', 'admin');
        expect(sim.continue.mock.calls[1]![1]).toMatchObject({ atOnce: 1 });
      });

      it.each([0, -1, 1.5, 1001, '50', null])('refuses the number %j', async (atOnce) => {
        pause();
        const res = await call('POST', '/api/simulation/continue', 'admin', { atOnce });
        expect(res.status).toBe(400);
        expect(await res.json()).toMatchObject({ fields: { atOnce: ['Enter a whole number from 1 to 1,000.'] } });
        expect(m('job').create).not.toHaveBeenCalled();
      });

      const load = async () => (await vi.importActual<typeof import('../src/sim/run.js')>('../src/sim/run.js')).saveInBursts;

      it('starts a whole burst before any of it is done, and the next one only after it', async () => {
        const saveInBursts = await load();
        let open = 0;
        const most: number[] = [];
        const { saves, refused } = await saveInBursts([1, 2, 3, 4, 5, 6, 7], 3, async () => {
          open += 1;
          await Promise.resolve();
          most.push(open);
          await Promise.resolve();
          open -= 1;
        });
        expect(most).toEqual([3, 3, 3, 3, 3, 3, 1]);
        expect(saves).toMatchObject({ atOnce: 3, count: 7, failed: 0, failedAgain: 0 });
        expect(refused).toEqual([]);
      });

      it('tries a failed save once more, alone, and gives back those that fail again', async () => {
        const saveInBursts = await load();
        const tries: number[] = [];
        const { saves, firstError, refused } = await saveInBursts([1, 2, 3, 4], 4, async (n) => {
          tries.push(n);
          const again = tries.filter((t) => t === n).length > 1;
          if (n === 4 || (n === 2 && !again)) throw new Error(`no ${n}`);
        });
        expect(tries).toEqual([1, 2, 3, 4, 2, 4]);
        expect(saves).toMatchObject({ count: 4, failed: 2, failedAgain: 1 });
        expect((firstError as Error).message).toBe('no 2');
        expect(refused).toEqual([{ item: 4, error: new Error('no 4') }]);
      });

      it('has nothing to time without saves', async () => {
        const saveInBursts = await load();
        expect((await saveInBursts([], 50, async () => undefined)).saves).toEqual({ atOnce: 50, count: 0, total: 0, typical: 0, slowest: 0, failed: 0, failedAgain: 0 });
      });
    });

    describe('POST /users', () => {
      const add = (body: unknown = { count: 200 }) => call('POST', '/api/simulation/users', 'admin', body);
      const at = (status: string, id = 7) => m('gameSettings').findUnique.mockResolvedValue({ seasonCode: 'E2026', status, currentTurnId: id, currentRound: { number: 3 }, currentTurn: { number: 1 } });

      it('starts a season-sim job with the number of users', async () => {
        pause();
        at('TRADES_OPEN');
        const res = await add();
        expect(res.status).toBe(202);
        expect(await res.json()).toMatchObject({ id: 42, type: 'season-sim' });
        expect(sim.users.mock.calls[0]![1]).toBe(200);
      });

      it.each([0, -1, 1.5, 100_001, '200', null, undefined])('refuses the number %j', async (count) => {
        pause();
        at('TRADES_OPEN');
        const res = await add({ count });
        expect(res.status).toBe(400);
        expect(JSON.stringify(await res.json())).toContain('Enter a whole number from 1 to 100,000.');
        expect(m('job').create).not.toHaveBeenCalled();
      });

      it('passes them on with Continue too, while trades are open', async () => {
        pause();
        at('TRADES_OPEN');
        expect((await call('POST', '/api/simulation/continue', 'admin', { minutes: 30, newUsers: 100_000 })).status).toBe(202);
        expect(sim.continue.mock.calls[0]![1]).toMatchObject({ minutes: 30, newUsers: 100_000 });
      });

      it.each([0, 1.5, 100_001, '200', null])('Continue refuses the number %j', async (newUsers) => {
        pause();
        at('TRADES_OPEN');
        const res = await call('POST', '/api/simulation/continue', 'admin', { newUsers });
        expect(res.status).toBe(400);
        expect(await res.json()).toMatchObject({ fields: { newUsers: ['Enter a whole number from 1 to 100,000.'] } });
        expect(m('job').create).not.toHaveBeenCalled();
      });

      it('answers 409 to Continue with new users outside Trades open', async () => {
        pause();
        at('SUBS_OPEN');
        expect((await call('POST', '/api/simulation/continue', 'admin', { newUsers: 5 })).status).toBe(409);
        expect(m('job').create).not.toHaveBeenCalled();
      });

      it('answers 409 without a paused run', async () => {
        at('TRADES_OPEN');
        expect((await add()).status).toBe(409);
        expect(m('job').create).not.toHaveBeenCalled();
      });

      it.each([
        ['substitutions are open', 'SUBS_OPEN', 7, {}],
        ['teams are locked', 'GAME_LOCKED', 7, {}],
        ['the game is at another Turn', 'TRADES_OPEN', 8, {}],
        ['the Turn still has to be opened', 'TRADES_OPEN', 7, { phase: 'MOVES' }],
        ['the simulated teams have moved already', 'TRADES_OPEN', 7, { moved: true }],
      ])('answers 409 when %s, and GET says users cannot be added', async (_when, status, turnId, over) => {
        db.$queryRaw = vi.fn(async (sql: TemplateStringsArray) => (sql.join('').includes('SELECT state') ? [{ state: { ...progress, ...over } }] : [{ exists: true, fresh: true }]));
        at(status, turnId);
        const res = await add();
        expect(res.status).toBe(409);
        expect(await res.json()).toMatchObject({ error: expect.stringContaining('Trades open') });
        expect(m('job').create).not.toHaveBeenCalled();
        expect(await (await call('GET', '/api/simulation', 'admin')).json()).toMatchObject({ paused: { canAddUsers: false } });
      });

      it('is hidden where the simulation is not allowed', async () => {
        pause();
        allow(false);
        expect((await add()).status).toBe(404);
      });

      it('GET: says when users can be added, and gives the step times (none in an older run)', async () => {
        pause();
        at('TRADES_OPEN');
        expect(await (await call('GET', '/api/simulation', 'admin')).json()).toMatchObject({ paused: { canAddUsers: true, steps: [] } });
        const steps = [{ kind: 'LIVE', round: 3, turn: 1, teams: 26, total: 1930, moves: 1700, movedTeams: 24, lock: 60 }];
        db.$queryRaw = vi.fn(async (sql: TemplateStringsArray) => (sql.join('').includes('SELECT state') ? [{ state: { ...progress, steps } }] : [{ exists: true, fresh: true }]));
        expect(await (await call('GET', '/api/simulation', 'admin')).json()).toMatchObject({ paused: { steps } });
      });
    });

    it.each(['continue', 'end'])('POST /%s: hidden where the simulation is not allowed', async (path) => {
      pause();
      allow(false);
      expect((await call('POST', `/api/simulation/${path}`, 'admin')).status).toBe(404);
      expect(m('job').create).not.toHaveBeenCalled();
    });
  });
});
