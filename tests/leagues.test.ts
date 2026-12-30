// Private and public leagues without a database: the shared schemas, the join code, which Round a league may start in,
// and the routes' guards and limits against a fake Prisma client. The rules themselves run on the real schema in
// tests-db/leagues.test.ts.
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { newJoinCode } from '../src/leagues/members.js';
import { hasStarted, startableRounds, type RoundInfo } from '../src/leagues/rounds.js';
import { CODE_ALPHABET, createLeagueSchema, formatCode, joinLeagueSchema, normalizeCode, updateLeagueSchema } from '../src/shared/leagues.js';
import { stubFrontend } from './helpers.js';

type Fn = ReturnType<typeof vi.fn>;
const db = vi.hoisted(() => ({}) as Record<string, Record<string, Fn>> & { $transaction?: Fn; $executeRaw?: Fn; $queryRaw?: Fn });
vi.mock('../src/db.js', () => ({ prisma: db }));

const league = { teamId: 1, name: 'Friday Hoops', visibility: 'PRIVATE', firstRound: 21, maxTeams: null };

describe('schemas', () => {
  it('takes a league with or without a maximum', () => {
    expect(createLeagueSchema.parse(league)).toEqual(league);
    expect(createLeagueSchema.parse({ ...league, name: '  Παρέα 12 ', maxTeams: 2 })).toMatchObject({ name: 'Παρέα 12', maxTeams: 2 });
  });

  it.each([
    ['a short name', { name: 'ab' }],
    ['a long name', { name: 'a'.repeat(31) }],
    ['a name with markup', { name: '<b>Hoops</b>' }],
    ['one team at most', { maxTeams: 1 }],
    ['half a team', { maxTeams: 2.5 }],
    ['no Round', { firstRound: undefined }],
    ['a missing maximum', { maxTeams: undefined }],
    ['another kind', { visibility: 'SECRET' }],
  ])('refuses %s', (_what, over) => {
    expect(createLeagueSchema.safeParse({ ...league, ...over }).success).toBe(false);
  });

  it('joins with a code or a league id, never both or neither', () => {
    expect(joinLeagueSchema.safeParse({ teamId: 1, code: 'K7QM2-XB9TR' }).success).toBe(true);
    expect(joinLeagueSchema.safeParse({ teamId: 1, leagueId: 4 }).success).toBe(true);
    expect(joinLeagueSchema.safeParse({ teamId: 1 }).success).toBe(false);
    expect(joinLeagueSchema.safeParse({ teamId: 1, code: 'K7QM2-XB9TR', leagueId: 4 }).success).toBe(false);
  });

  it('changes only the fields sent, and null removes the maximum', () => {
    expect(updateLeagueSchema.parse({ maxTeams: null })).toEqual({ maxTeams: null });
    expect(updateLeagueSchema.safeParse({}).success).toBe(false);
  });
});

describe('the join code', () => {
  it('is read in any case, with or without the dash and spaces', () => {
    for (const typed of ['K7QM2-XB9TR', 'k7qm2xb9tr', ' k7qm2 - xb9tr ']) expect(normalizeCode(typed)).toBe('K7QM2XB9TR');
    expect(formatCode('K7QM2XB9TR')).toBe('K7QM2-XB9TR');
    for (const wrong of ['', 'K7QM2', 'K7QM2-XB9TR1', 'K7QM2-XB9T0', 'K7QM2-XB9TI']) expect(normalizeCode(wrong)).toBeNull();
  });

  it('is made of the 32 readable characters', () => {
    expect(new Set(CODE_ALPHABET).size).toBe(32);
    const codes = Array.from({ length: 200 }, newJoinCode);
    for (const code of codes) expect(normalizeCode(code)).toBe(code);
    expect(new Set(codes).size).toBe(200);
  });
});

describe('the first Round', () => {
  const NOW = new Date('2026-12-31T12:00:00Z');
  const round = (number: number, lock: string | null, status = 'UPCOMING'): RoundInfo => ({ id: number, number, status, firstLock: lock ? new Date(lock) : null });
  const rounds = [round(20, '2026-12-29T18:00:00Z', 'COMPLETED'), round(21, '2027-01-06T19:30:00Z'), round(22, '2027-01-12T18:00:00Z'), round(23, null)];
  const numbers = (now: Date, current = 21) => startableRounds(rounds, current, now).map((r) => r.number);

  it('is the current one until the second of its first lock, or a later one', () => {
    expect(numbers(NOW)).toEqual([21, 22, 23]);
    expect(numbers(new Date('2027-01-06T19:29:59Z'))).toEqual([21, 22, 23]);
    expect(numbers(new Date('2027-01-06T19:30:00Z'))).toEqual([22, 23]);
  });

  it('is never a Round before the current one, whatever its lock time says', () => {
    expect(numbers(NOW, 22)).toEqual([22, 23]);
    expect(hasStarted(round(20, null), 21, NOW)).toBe(true);
  });
});

describe('routes', () => {
  const ME = { id: 5, role: 'USER', status: 'ACTIVE', emailVerifiedAt: new Date('2026-01-01') };
  const TOKEN = 'a'.repeat(43);
  let server: Server;
  let base: string;
  let sign: (u: { id: number; role: string }) => string;

  beforeAll(async () => {
    vi.stubEnv('REDIS_URL', '');
    vi.stubEnv('KV_URL', '');
    process.env.JWT_SECRET ??= 'test-secret-for-vitest-only-0123456789abcdef';
    process.env.DATABASE_URL ??= 'postgresql://unused:unused@127.0.0.1:1/unused';
    sign = (await import('../src/auth/tokens.js')).signAccessToken as typeof sign;
    const { createApp } = await import('../src/create-app.js');
    server = createApp({ frontend: stubFrontend }).listen(0);
    await new Promise((resolve) => server.once('listening', resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

  beforeEach(() => {
    db['user'] = { findUnique: vi.fn(async ({ where }: { where: { id: number } }) => ({ ...ME, id: where.id })) };
    db['gameSettings'] = { findUniqueOrThrow: vi.fn(async () => ({ seasonCode: 'E2026', currentRound: { number: 21 } })) };
    db['userteam'] = { findFirst: vi.fn(async () => ({ id: 1, firstSavedAt: new Date() })) };
    db['leagueMember'] = { findMany: vi.fn(async () => []) };
    db['league'] = { findFirst: vi.fn(async () => null), findUnique: vi.fn(async () => null) };
    db.$transaction = vi.fn(async (fn: (tx: unknown) => unknown) => fn(db));
    db.$executeRaw = vi.fn(async () => 0);
    db.$queryRaw = vi.fn(async () => []);
  });

  const call = (method: string, path: string, body?: unknown, userId?: number, csrf = true) =>
    fetch(base + path, {
      method,
      headers: {
        cookie: [`csrf_token=${TOKEN}`, ...(userId ? [`access_token=${sign({ ...ME, id: userId })}`] : [])].join('; '),
        ...(csrf && { 'X-CSRF-Token': TOKEN }),
        ...(body !== undefined && { 'Content-Type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });

  it.each([
    ['GET', '/api/leagues/options'],
    ['POST', '/api/leagues'],
    ['POST', '/api/leagues/join'],
    ['PATCH', '/api/leagues/1'],
    ['POST', '/api/leagues/1/new-code'],
    ['DELETE', '/api/leagues/1'],
    ['DELETE', '/api/leagues/1/members/2'],
    ['GET', '/api/admin-leagues'],
    ['PATCH', '/api/admin-leagues/1'],
    ['DELETE', '/api/admin-leagues/1'],
  ])('%s %s needs a session', async (method, path) => {
    expect((await call(method, path)).status).toBe(401);
  });

  it('keeps the admin routes to admins, and every write behind the CSRF token', async () => {
    expect((await call('GET', '/api/admin-leagues', undefined, 5)).status).toBe(403);
    expect((await call('DELETE', '/api/admin-leagues/1', undefined, 5)).status).toBe(403);
    expect((await call('POST', '/api/leagues/join', { teamId: 1, leagueId: 1 }, 5, false)).status).toBe(403);
  });

  it('answers 404 for a league that isn\'t there and 400 for a bad body', async () => {
    expect((await call('GET', '/api/leagues/1')).status).toBe(404);
    expect((await call('GET', '/api/leagues/abc')).status).toBe(404);
    expect((await call('PATCH', '/api/leagues/1', {}, 5)).status).toBe(400);
  });

  it('answers 401, not a visitor\'s view, when the page expects a session that has expired', async () => {
    expect((await call('GET', '/api/leagues/1?signedIn=true')).status).toBe(401);
    expect((await call('GET', '/api/public/leagues?signedIn=true')).status).toBe(401);
    expect((await call('GET', '/api/leagues/1?signedIn=true', undefined, 5)).status).toBe(404);
  });

  it('stops guessing after 10 wrong codes, per user, and does not count other answers', async () => {
    const join = (userId: number, body: object) => call('POST', '/api/leagues/join', { teamId: 1, ...body }, userId);
    for (let i = 0; i < 12; i++) expect((await join(60, { leagueId: 9 })).status).toBe(404);
    for (let i = 0; i < 10; i++) expect((await join(60, { code: i % 2 ? 'nonsense' : 'K7QM2-XB9TR' })).status).toBe(404);
    expect((await join(60, { code: 'K7QM2-XB9TR' })).status).toBe(429);
    expect((await join(61, { code: 'K7QM2-XB9TR' })).status).toBe(404);
  });

  it('allows 5 new leagues an hour per user', async () => {
    for (let i = 0; i < 5; i++) expect((await call('POST', '/api/leagues', {}, 70)).status).toBe(400);
    expect((await call('POST', '/api/leagues', {}, 70)).status).toBe(429);
    expect((await call('POST', '/api/leagues', {}, 71)).status).toBe(400);
  });
});
