// Route logic against a fake Prisma client (vi.mock of src/db.js): refresh rotation, the users guards,
// lock/unlock, stat-line rules and input checks. No database, no network.
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Prisma } from '../src/generated/prisma/client.js';
import { clearMemoryCache } from '../src/lib/cache.js';
import { stubFrontend } from './helpers.js';

type Fn = ReturnType<typeof vi.fn>;
const model = () => ({
  findUnique: vi.fn(),
  findMany: vi.fn(),
  count: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  updateMany: vi.fn(),
  upsert: vi.fn(),
  delete: vi.fn(),
  deleteMany: vi.fn(),
  aggregate: vi.fn(),
});
const db = vi.hoisted(() => ({}) as Record<string, ReturnType<typeof model>>);

vi.mock('../src/db.js', () => ({ prisma: db }));

const ME = { id: 1, role: 'ADMIN', status: 'ACTIVE', emailVerifiedAt: new Date('2026-01-01') };
const TOKEN = 'a'.repeat(43);
let server: Server;
let base: string;
let accessCookie: string;
/** ME's token from before a promotion to admin. */
let playerCookie: string;
let hashToken: (token: string) => string;

beforeAll(async () => {
  process.env.JWT_SECRET ??= 'test-secret-for-vitest-only-0123456789abcdef';
  process.env.DATABASE_URL ??= 'postgresql://unused:unused@127.0.0.1:1/unused';
  const tokens = await import('../src/auth/tokens.js');
  hashToken = tokens.hashToken;
  accessCookie = `access_token=${tokens.signAccessToken(ME)}`;
  playerCookie = `access_token=${tokens.signAccessToken({ ...ME, role: 'USER' })}`;
  const { createApp } = await import('../src/create-app.js');
  server = createApp({ frontend: stubFrontend }).listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

beforeEach(() => {
  const models = ['user', 'refreshToken', 'elgPlayer', 'elgTeam', 'elgGame', 'elgPlayerGameStat', 'elgSeasonRoster'];
  const gameModels = ['gameSettings', 'round', 'turn', 'turnGame', 'player', 'job', 'news', 'prize'];
  for (const name of [...models, ...gameModels]) db[name] = model();
  // No season simulation (the scratch schema doesn't exist).
  (db as unknown as { $queryRaw: Fn }).$queryRaw = vi.fn(async () => [{ exists: false }]);
  clearMemoryCache();
  // requireAuth loads the signed-in admin on every request.
  db['user']!.findUnique.mockImplementation(async ({ where }: { where: { id?: number } }) => (where.id === ME.id ? ME : null));
});

function call(method: string, path: string, body?: unknown, cookies: string[] = [accessCookie]) {
  return fetch(base + path, {
    method,
    headers: {
      cookie: [`csrf_token=${TOKEN}`, ...cookies].join('; '),
      'X-CSRF-Token': TOKEN,
      ...(body !== undefined && { 'Content-Type': 'application/json' }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}
const mocked = (name: string) => db[name]!;
const lastData = (fn: Fn) => (fn.mock.calls.at(-1)![0] as { data: Record<string, unknown> }).data;
/** API error responses: { error, fields? }. */
const errorBody = async (res: Response) => (await res.json()) as { error: string; fields?: Record<string, string[]> };
const knownError = (code: string) => new Prisma.PrismaClientKnownRequestError('test', { code, clientVersion: 'test' });

describe('POST /api/auth/refresh', () => {
  const raw = 'raw-refresh-token';
  const now = Date.now();
  const stored = (overrides: Record<string, unknown> = {}) => ({
    id: 7,
    userId: 1,
    tokenHash: hashToken(raw),
    createdAt: new Date(now - 60_000),
    expiresAt: new Date(now + 7 * 86_400_000),
    revokedAt: null,
    user: { id: 1, name: 'A', email: 'a@example.com', role: 'ADMIN', status: 'ACTIVE', emailVerifiedAt: new Date(now - 86_400_000) },
    ...overrides,
  });
  const refresh = () => call('POST', '/api/auth/refresh', undefined, [`refresh_token=${raw}`]);

  it('rotates a valid token: revokes it and issues a new one', async () => {
    mocked('refreshToken').findUnique.mockResolvedValue(stored());
    mocked('refreshToken').updateMany.mockResolvedValue({ count: 1 });
    const res = await refresh();
    expect(res.status).toBe(200);
    expect(mocked('refreshToken').updateMany).toHaveBeenCalledWith({ where: { id: 7, revokedAt: null }, data: { revokedAt: expect.any(Date) } });
    expect(mocked('refreshToken').create).toHaveBeenCalledOnce();
    const cookies = res.headers.getSetCookie().join('\n');
    expect(cookies).toMatch(/access_token=[^;]+/);
    expect(cookies).not.toContain(`refresh_token=${raw};`);
  });

  it('treats reuse of a revoked token as theft and revokes every session of the user', async () => {
    mocked('refreshToken').findUnique.mockResolvedValue(stored({ revokedAt: new Date(now - 1000) }));
    const res = await refresh();
    expect(res.status).toBe(401);
    expect(mocked('refreshToken').updateMany).toHaveBeenCalledWith({ where: { userId: 1, revokedAt: null }, data: { revokedAt: expect.any(Date) } });
    expect(mocked('refreshToken').create).not.toHaveBeenCalled();
  });

  it('loses a concurrent refresh race safely: no new token, all sessions revoked', async () => {
    mocked('refreshToken').findUnique.mockResolvedValue(stored());
    mocked('refreshToken').updateMany.mockResolvedValueOnce({ count: 0 }).mockResolvedValue({ count: 2 });
    const res = await refresh();
    expect(res.status).toBe(401);
    expect(mocked('refreshToken').updateMany).toHaveBeenLastCalledWith({ where: { userId: 1, revokedAt: null }, data: { revokedAt: expect.any(Date) } });
    expect(mocked('refreshToken').create).not.toHaveBeenCalled();
  });

  it('refuses an inactive user and revokes the token', async () => {
    mocked('refreshToken').findUnique.mockResolvedValue(stored({ user: { id: 1, role: 'ADMIN', status: 'INACTIVE' } }));
    const res = await refresh();
    expect(res.status).toBe(401);
    expect(mocked('refreshToken').deleteMany).toHaveBeenCalledWith({ where: { id: 7 } });
    expect(mocked('refreshToken').create).not.toHaveBeenCalled();
  });

  it('refuses an expired token', async () => {
    mocked('refreshToken').findUnique.mockResolvedValue(stored({ expiresAt: new Date(now - 1000) }));
    expect((await refresh()).status).toBe(401);
    expect(mocked('refreshToken').create).not.toHaveBeenCalled();
  });

  it('an old device after "sign out everywhere" only gets a 401: the new session survives', async () => {
    // revokeAllSessions deleted the old device's row, so its token is unknown, not "revoked".
    mocked('refreshToken').findUnique.mockResolvedValue(null);
    const res = await refresh();
    expect(res.status).toBe(401);
    expect(mocked('refreshToken').updateMany).not.toHaveBeenCalled();
    expect(mocked('refreshToken').deleteMany).not.toHaveBeenCalled();
  });

  it('logout deletes the token row, so reusing a signed-out token never looks like theft', async () => {
    mocked('refreshToken').deleteMany.mockResolvedValue({ count: 1 });
    const res = await call('POST', '/api/auth/logout', undefined, [`refresh_token=${raw}`]);
    expect(res.status).toBe(204);
    expect(mocked('refreshToken').deleteMany).toHaveBeenCalledWith({ where: { tokenHash: expect.any(String) } });
    expect(mocked('refreshToken').updateMany).not.toHaveBeenCalled();
  });
});

describe('users guards', () => {
  it("won't let an admin demote or deactivate themselves", async () => {
    expect((await call('PATCH', '/api/users/1', { role: 'OWNER' })).status).toBe(400);
    expect((await call('PATCH', '/api/users/1', { status: 'INACTIVE' })).status).toBe(400);
    expect(mocked('user').update).not.toHaveBeenCalled();
  });

  it("won't let an admin delete themselves", async () => {
    expect((await call('DELETE', '/api/users/1')).status).toBe(400);
    expect(mocked('user').delete).not.toHaveBeenCalled();
  });

  it('keeps at least one active admin', async () => {
    mocked('user').findUnique.mockImplementation(async ({ where }: { where: { id: number } }) =>
      where.id === 1 ? ME : { id: 2, role: 'ADMIN', status: 'ACTIVE' },
    );
    mocked('user').count.mockResolvedValue(0);
    const res = await call('PATCH', '/api/users/2', { status: 'INACTIVE' });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'At least one active admin must remain.' });
    expect(mocked('user').update).not.toHaveBeenCalled();
  });

  describe('sessions, emailed links and Google link after an edit', () => {
    const PLAYER = { id: 2, name: 'B', email: 'b@example.com', role: 'USER', status: 'ACTIVE' };
    /** What the panel's form sends: every field, changed or not. */
    const form = (over: object = {}) => ({ name: PLAYER.name, email: PLAYER.email, role: PLAYER.role, status: PLAYER.status, ...over });
    const ofPlayer = { where: { userId: 2 } };
    beforeEach(() => {
      (db as Record<string, unknown>)['$transaction'] = vi.fn(async (fn: (tx: typeof db) => unknown) => fn(db));
      db['emailToken'] = model();
      db['oAuthAccount'] = model();
      mocked('user').findUnique.mockImplementation(async ({ where }: { where: { id: number } }) =>
        where.id === 1 ? { ...ME, name: 'A', email: 'a@example.com' } : where.id === 2 ? PLAYER : null,
      );
      mocked('user').count.mockResolvedValue(1);
      mocked('user').update.mockImplementation(async ({ where, data }: { where: { id: number }; data: Record<string, unknown> }) => {
        const { passwordHash: _hash, ...fields } = data;
        return where.id === 1 ? { ...ME, name: 'A', email: 'a@example.com', ...fields } : { ...PLAYER, ...fields };
      });
    });

    it('keeps them all when only the name changes', async () => {
      expect((await call('PATCH', '/api/users/2', form({ name: 'Bill', email: ' B@Example.com ' }))).status).toBe(200);
      expect(lastData(mocked('user').update)).toMatchObject({ name: 'Bill' });
      for (const name of ['refreshToken', 'emailToken', 'oAuthAccount']) expect(mocked(name).deleteMany).not.toHaveBeenCalled();
    });

    it.each([
      ['password', { password: 'A-new-password-7' }, false],
      ['email', { email: 'new@example.com' }, true],
      ['promotion to admin', { role: 'ADMIN' }, true],
      ['deactivation', { status: 'INACTIVE' }, false],
    ])('ends sessions and emailed links on a changed %s', async (_label, change, unlinks) => {
      const res = await call('PATCH', '/api/users/2', form(change));
      expect(res.status).toBe(200);
      expect(JSON.stringify(await res.json())).not.toContain('argon2');
      expect(mocked('refreshToken').deleteMany).toHaveBeenCalledWith(ofPlayer);
      expect(mocked('emailToken').deleteMany).toHaveBeenCalledWith(ofPlayer);
      expect(mocked('oAuthAccount').deleteMany.mock.calls).toEqual(unlinks ? [[ofPlayer]] : []);
      if ('password' in change) expect(lastData(mocked('user').update)['passwordHash']).toMatch(/^\$argon2id\$/);
      // The admin who made the change gets no session for that user.
      expect(mocked('refreshToken').create).not.toHaveBeenCalled();
    });

    it('keeps an admin who changes their own password signed in, with a new session', async () => {
      const res = await call('PATCH', '/api/users/1', { password: 'A-new-password-7' });
      expect(res.status).toBe(200);
      expect(mocked('refreshToken').deleteMany).toHaveBeenCalledWith({ where: { userId: 1 } });
      expect(mocked('refreshToken').create).toHaveBeenCalledOnce();
      expect(res.headers.getSetCookie().join()).toMatch(/access_token=.+refresh_token=/s);
    });

    it('answers 404 for a missing user', async () => {
      expect((await call('PATCH', '/api/users/3', { name: 'X' })).status).toBe(404);
      expect(mocked('user').update).not.toHaveBeenCalled();
    });
  });

  it('refuses an access token issued for another role: a promoted player signs in again', async () => {
    const res = await call('GET', '/api/users', undefined, [playerCookie]);
    expect(res.status).toBe(401);
    expect(mocked('user').findMany).not.toHaveBeenCalled();
  });

  it('answers an out-of-range id with 404 without querying', async () => {
    const res = await call('GET', '/api/users/99999999999');
    expect(res.status).toBe(404);
    expect(mocked('user').findUnique).toHaveBeenCalledTimes(1); // only requireAuth
  });
});

describe('locking', () => {
  it('locks a player on every edit', async () => {
    mocked('elgPlayer').update.mockResolvedValue({ code: 'P1', locked: true });
    expect((await call('PATCH', '/api/players/P1', { jerseyName: 'NEW' })).status).toBe(200);
    expect(lastData(mocked('elgPlayer').update)).toMatchObject({ jerseyName: 'NEW', locked: true });
  });

  it('saves the overtime points of a corrected game (the sync skips locked games), never negative', async () => {
    mocked('elgGame').update.mockResolvedValue({ gameCode: 'E2026_1', locked: true });
    expect((await call('PATCH', '/api/games/E2026_1', { homeScore: 91, awayScore: 87, overtimes: 1, homeOtPoints: '14', awayOtPoints: 10 })).status).toBe(200);
    expect(lastData(mocked('elgGame').update)).toMatchObject({ overtimes: 1, homeOtPoints: 14, awayOtPoints: 10, locked: true });
    const bad = await call('PATCH', '/api/games/E2026_1', { awayOtPoints: -1 });
    expect(bad.status).toBe(400);
    expect((await errorBody(bad)).fields).toHaveProperty('awayOtPoints');
  });

  it('unlock hands the row back to the sync', async () => {
    mocked('elgPlayer').updateMany.mockResolvedValue({ count: 1 });
    mocked('elgPlayer').findUnique.mockResolvedValue({ code: 'P1', locked: false });
    expect((await call('POST', '/api/players/P1/unlock')).status).toBe(200);
    expect(mocked('elgPlayer').updateMany).toHaveBeenCalledWith({ where: { code: 'P1' }, data: { locked: false } });
  });

  it('unlock of a missing row is a 404', async () => {
    mocked('elgPlayer').updateMany.mockResolvedValue({ count: 0 });
    expect((await call('POST', '/api/players/NOPE/unlock')).status).toBe(404);
  });

  it('explains a delete blocked by references with 409', async () => {
    mocked('elgTeam').delete.mockRejectedValue(knownError('P2003'));
    const res = await call('DELETE', '/api/teams/MAD');
    expect(res.status).toBe(409);
    expect((await errorBody(res)).error).toMatch(/Remove those first/);
  });
});

describe('roster rows created in the panel', () => {
  const row = { seasonCode: 'E2026', teamCode: 'PAN', playerCode: 'P001', type: 'J', active: true };
  beforeEach(() => {
    (db as Record<string, unknown>)['$transaction'] = vi.fn(async (fn: (tx: typeof db) => unknown) => fn(db));
  });

  it('takes the next negative id, and reads it again when another admin took it first', async () => {
    mocked('elgSeasonRoster').aggregate.mockResolvedValueOnce({ _min: { externalId: -3 } }).mockResolvedValueOnce({ _min: { externalId: -4 } });
    mocked('elgSeasonRoster').create.mockRejectedValueOnce(knownError('P2002')).mockImplementationOnce(async ({ data }: { data: object }) => data);
    const res = await call('POST', '/api/rosters', row);
    expect(res.status).toBe(201);
    expect(mocked('elgSeasonRoster').create.mock.calls.map((c) => (c[0] as { data: { externalId: number } }).data.externalId)).toEqual([-4, -5]);
    expect(lastData(mocked('elgSeasonRoster').create)).toMatchObject({ locked: true, typeName: 'Player' });
  });

  it('asks to try again (409) after three clashes', async () => {
    mocked('elgSeasonRoster').aggregate.mockResolvedValue({ _min: { externalId: null } });
    mocked('elgSeasonRoster').create.mockRejectedValue(knownError('P2002'));
    const res = await call('POST', '/api/rosters', row);
    expect(res.status).toBe(409);
    expect((await errorBody(res)).error).toBe('Another admin added a roster row at the same moment. Try again.');
    expect(mocked('elgSeasonRoster').create).toHaveBeenCalledTimes(3);
  });
});

describe('team search', () => {
  it('finds a team by its TV code too', async () => {
    mocked('elgTeam').findMany.mockResolvedValue([]);
    mocked('elgTeam').count.mockResolvedValue(0);
    (db as Record<string, unknown>)['$transaction'] = vi.fn(async (ops: Promise<unknown>[]) => Promise.all(ops));
    expect((await call('GET', '/api/teams?search=rmb')).status).toBe(200);
    const { where } = mocked('elgTeam').findMany.mock.calls[0]![0] as { where: { OR: object[] } };
    expect(where.OR).toContainEqual({ tvCode: { contains: 'rmb', mode: 'insensitive' } });
  });
});

describe('team links', () => {
  it.each(['javascript:alert(1)', 'data:text/html,x', 'ftp://example.com'])('rejects %s', async (website) => {
    const res = await call('PATCH', '/api/teams/MAD', { website });
    expect(res.status).toBe(400);
    expect((await errorBody(res)).fields?.website).toBeDefined();
    expect(mocked('elgTeam').update).not.toHaveBeenCalled();
  });

  it.each(['https://www.realmadrid.com', 'www.realmadrid.com', ''])('accepts %j', async (website) => {
    mocked('elgTeam').update.mockResolvedValue({ code: 'MAD' });
    expect((await call('PATCH', '/api/teams/MAD', { website })).status).toBe(200);
  });
});

describe('stat lines', () => {
  const storedShots = {
    fieldGoalsMade2: 3,
    fieldGoalsAttempted2: 5,
    fieldGoalsMade3: 1,
    fieldGoalsAttempted3: 4,
    freeThrowsMade: 2,
    freeThrowsAttempted: 2,
  };

  it('checks made against the stored attempted on a partial edit', async () => {
    mocked('elgPlayerGameStat').findUnique.mockResolvedValue(storedShots);
    const res = await call('PATCH', '/api/stat-lines/E2026_1/P1', { fieldGoalsMade2: 6 });
    expect(res.status).toBe(400);
    expect((await errorBody(res)).fields).toEqual({ fieldGoalsMade2: ['Made is more than attempted.'] });
    expect(mocked('elgPlayerGameStat').update).not.toHaveBeenCalled();
  });

  it('recomputes field-goal totals and accuracy from the merged line', async () => {
    mocked('elgPlayerGameStat').findUnique.mockResolvedValue(storedShots);
    mocked('elgPlayerGameStat').update.mockResolvedValue({});
    const res = await call('PATCH', '/api/stat-lines/E2026_1/P1', { fieldGoalsMade3: 2, accuracyMade: 99 });
    expect(res.status).toBe(200);
    expect(lastData(mocked('elgPlayerGameStat').update)).toEqual({
      fieldGoalsMade3: 2,
      fieldGoalsMadeTotal: 5,
      fieldGoalsAttemptedTotal: 9,
      accuracyMade: 7,
      accuracyAttempted: 11,
      locked: true,
    });
  });

  it('rejects a cleared number instead of saving 0', async () => {
    const res = await call('PATCH', '/api/stat-lines/E2026_1/P1', { points: '' });
    expect(res.status).toBe(400);
    expect((await errorBody(res)).fields?.points).toBeDefined();
  });

  it('puts a new line on the team that matches isHome, locked', async () => {
    mocked('elgGame').findUnique.mockResolvedValue({ homeCode: 'MAD', awayCode: 'BAR' });
    mocked('elgPlayerGameStat').create.mockResolvedValue({});
    const counts = Object.fromEntries(
      ['timePlayed', 'valuation', 'points', 'totalRebounds', 'defensiveRebounds', 'offensiveRebounds', 'assistances', 'steals', 'turnovers', 'blocksFavour', 'blocksAgainst', 'foulsCommited', 'foulsReceived', 'plusMinus'].map((k) => [k, 0]),
    );
    const res = await call('POST', '/api/stat-lines', {
      ...counts,
      ...storedShots,
      gameCode: 'E2026_1',
      playerCode: 'P1',
      isHome: false,
      startFive: false,
      startFive2: false,
    });
    expect(res.status).toBe(201);
    expect(lastData(mocked('elgPlayerGameStat').create)).toMatchObject({ teamCode: 'BAR', locked: true, accuracyMade: 6, accuracyAttempted: 11 });
  });
});

describe('game settings', () => {
  it('rejects bad values with field errors and saves nothing', async () => {
    const res = await call('PATCH', '/api/game-settings', { budget: 1000, maxPerClub: 0, status: 'OPEN' });
    expect(res.status).toBe(400);
    expect(Object.keys((await errorBody(res)).fields ?? {}).sort()).toEqual(['budget', 'maxPerClub', 'status']);
    expect(mocked('gameSettings').upsert).not.toHaveBeenCalled();
  });

  it('refuses a current Turn from another Round', async () => {
    mocked('gameSettings').findUnique.mockResolvedValue(null);
    mocked('round').findUnique.mockResolvedValue({ seasonCode: 'E2026' });
    mocked('turn').findUnique.mockResolvedValue({ roundId: 9, round: { seasonCode: 'E2026' } });
    const res = await call('PATCH', '/api/game-settings', { seasonCode: 'E2026', currentRoundId: 2, currentTurnId: 5 });
    expect(res.status).toBe(400);
    expect((await errorBody(res)).fields?.currentTurnId).toEqual(['Choose a Turn of the current Round.']);
  });

  it('refuses a completed Turn as the new current one, but not one that is already current', async () => {
    mocked('gameSettings').findUnique.mockResolvedValue({ seasonCode: 'E2026', currentRoundId: 2, currentTurnId: 6, status: 'TRADES_OPEN' });
    mocked('gameSettings').upsert.mockResolvedValue({});
    mocked('round').findUnique.mockResolvedValue({ seasonCode: 'E2026' });
    mocked('turn').findUnique.mockResolvedValue({ roundId: 2, status: 'COMPLETED', round: { seasonCode: 'E2026' } });
    const back = await call('PATCH', '/api/game-settings', { currentTurnId: 5 });
    expect(back.status).toBe(400);
    expect((await errorBody(back)).fields?.currentTurnId).toEqual(['This Turn is completed. Choose another one.']);
    expect(mocked('gameSettings').upsert).not.toHaveBeenCalled();

    // After the season's last Turn the completed Turn stays the current one: other fields can still be saved.
    // The route reads the stored row once, then answers with the settings read again (none here: the defaults).
    mocked('gameSettings').findUnique
      .mockResolvedValueOnce({ seasonCode: 'E2026', currentRoundId: 2, currentTurnId: 6, status: 'TRADES_OPEN' })
      .mockResolvedValue(null);
    expect((await call('PATCH', '/api/game-settings', { sponsorText: 'Sponsor' })).status).toBe(200);
  });

  it('refuses a completed Round as the new current one, but not one that is already current', async () => {
    const stored = { seasonCode: 'E2026', currentRoundId: 2, currentTurnId: null, status: 'TRADES_OPEN' };
    mocked('gameSettings').findUnique.mockResolvedValue(stored);
    mocked('gameSettings').upsert.mockResolvedValue({});
    mocked('round').findUnique.mockResolvedValue({ seasonCode: 'E2026', status: 'COMPLETED' });
    const back = await call('PATCH', '/api/game-settings', { currentRoundId: 1 });
    expect(back.status).toBe(400);
    expect((await errorBody(back)).fields?.currentRoundId).toEqual(['This Round is completed. Choose another one.']);
    expect(mocked('gameSettings').upsert).not.toHaveBeenCalled();

    // After the season's last Round it stays the current one: other fields can still be saved.
    mocked('gameSettings').findUnique.mockResolvedValueOnce(stored).mockResolvedValue(null);
    expect((await call('PATCH', '/api/game-settings', { sponsorText: 'Sponsor' })).status).toBe(200);
  });

  it("refuses a current Round outside the game's season, also when only the season changes", async () => {
    mocked('gameSettings').findUnique.mockResolvedValue(null);
    mocked('round').findUnique.mockResolvedValue({ seasonCode: 'E2025' });
    const res = await call('PATCH', '/api/game-settings', { seasonCode: 'E2026', currentRoundId: 2 });
    expect(res.status).toBe(400);
    expect((await errorBody(res)).fields?.currentRoundId).toEqual(['Choose a Round of season E2026.']);

    mocked('gameSettings').findUnique.mockResolvedValue({ seasonCode: 'E2025', currentRoundId: 2, currentTurnId: null, status: 'TRADES_OPEN' });
    const moved = await call('PATCH', '/api/game-settings', { seasonCode: 'E2026' });
    expect(moved.status).toBe(400);
    expect(mocked('gameSettings').upsert).not.toHaveBeenCalled();
  });

  it('accepts only full http(s) sponsor links', async () => {
    for (const sponsorUrl of ['//evil.example', 'www.sponsor.com', 'javascript:alert(1)']) {
      const res = await call('PATCH', '/api/game-settings', { sponsorUrl });
      expect(res.status, sponsorUrl).toBe(400);
    }
  });

  it('stamps statusChangedAt and updatedBy when the status changes', async () => {
    mocked('gameSettings').findUnique.mockResolvedValue(null);
    mocked('gameSettings').upsert.mockResolvedValue({});
    const res = await call('PATCH', '/api/game-settings', { status: 'GAME_LOCKED' });
    expect(res.status).toBe(200);
    const { update } = mocked('gameSettings').upsert.mock.calls[0]![0] as { update: Record<string, unknown> };
    expect(update).toMatchObject({ status: 'GAME_LOCKED', updatedBy: ME.id });
    expect(update.statusChangedAt).toBeInstanceOf(Date);
  });
});

describe('rounds, turns and jobs', () => {
  it.each([
    ['POST', '/api/rounds/build', { season: 'E2026' }],
    ['PATCH', '/api/rounds/1', { name: 'Round 1' }],
    ['DELETE', '/api/rounds/1', undefined],
    ['PATCH', '/api/turns/4', { lockAt: '2026-10-02T17:00:00.000Z' }],
    ['PUT', '/api/turns/4/games/E2026_1', undefined],
    ['PATCH', '/api/turns/games/E2026_1', { outcome: 'POSTPONED' }],
  ])('%s %s answers 409 during a season simulation', async (method, path, body) => {
    (db as unknown as { $queryRaw: Fn }).$queryRaw = vi.fn(async () => [{ exists: true }]);
    const res = await call(method, path, body);
    expect(res.status).toBe(409);
    expect((await errorBody(res)).error).toMatch(/simulation/);
  });

  it('answers 409 when a build of the same type is already running', async () => {
    mocked('job').updateMany.mockResolvedValue({ count: 0 });
    mocked('job').create.mockRejectedValue(knownError('P2002'));
    const res = await call('POST', '/api/rounds/build', { season: 'E2026' });
    expect(res.status).toBe(409);
    expect((await errorBody(res)).error).toMatch(/already running/);
  });

  it('rejects a build without a valid season', async () => {
    const res = await call('POST', '/api/game-players/build', { season: 'X' });
    expect(res.status).toBe(400);
    expect(mocked('job').create).not.toHaveBeenCalled();
  });

  it('will not delete a Turn that still has games', async () => {
    mocked('turn').findUnique.mockResolvedValue({ _count: { games: 2 } });
    const res = await call('DELETE', '/api/turns/4');
    expect(res.status).toBe(409);
    expect(mocked('turn').delete).not.toHaveBeenCalled();
  });

  it('moves a game into a Turn of its season only, and locks the move', async () => {
    mocked('turn').findUnique.mockResolvedValue({ id: 4, competition: 'E', round: { seasonCode: 'E2026' } });
    mocked('elgGame').findUnique.mockResolvedValue({ seasonCode: 'E2025' });
    expect((await call('PUT', '/api/turns/4/games/E2025_1')).status).toBe(400);
    expect(mocked('turnGame').upsert).not.toHaveBeenCalled();

    mocked('elgGame').findUnique.mockResolvedValue({ seasonCode: 'E2026' });
    mocked('turnGame').upsert.mockResolvedValue({});
    expect((await call('PUT', '/api/turns/4/games/E2026_1')).status).toBe(200);
    expect(mocked('turnGame').upsert.mock.calls[0]![0]).toMatchObject({ update: { turnId: 4, locked: true } });
  });

  it.each([
    ['into', { target: 'COMPLETED', source: 'UPCOMING' }, /no game can be added/],
    ['out of', { target: 'UPCOMING', source: 'COMPLETED' }, /can't move any more/],
  ])('refuses to move a game %s a completed Turn', async (_way, { target, source }, message) => {
    mocked('turn').findUnique.mockResolvedValue({ id: 4, competition: 'E', status: target, round: { seasonCode: 'E2026' } });
    mocked('elgGame').findUnique.mockResolvedValue({ seasonCode: 'E2026' });
    mocked('turnGame').findUnique.mockResolvedValue({ turn: { status: source } });
    const res = await call('PUT', '/api/turns/4/games/E2026_1');
    expect(res.status).toBe(409);
    expect((await errorBody(res)).error).toMatch(message);
    expect(mocked('turnGame').upsert).not.toHaveBeenCalled();
  });

  it('still moves a postponed game out of a live Turn', async () => {
    mocked('turn').findUnique.mockResolvedValue({ id: 4, competition: 'E', status: 'UPCOMING', round: { seasonCode: 'E2026' } });
    mocked('elgGame').findUnique.mockResolvedValue({ seasonCode: 'E2026' });
    mocked('turnGame').findUnique.mockResolvedValue({ turn: { status: 'LOCKED' } });
    mocked('turnGame').upsert.mockResolvedValue({});
    expect((await call('PUT', '/api/turns/4/games/E2026_1')).status).toBe(200);
  });

  it('reads a missing job as 404', async () => {
    mocked('job').findUnique.mockResolvedValue(null);
    expect((await call('GET', '/api/jobs/99')).status).toBe(404);
  });
});

describe('game players', () => {
  const row = {
    id: 1,
    playerCode: 'P1',
    teamCode: 'OLY',
    availabilityStatus: 'OUT',
    initialValue: new Prisma.Decimal('9.5'),
    price: null,
    elgPlayer: { name: 'ONE, PLAYER' },
    team: { name: 'Olympiacos' },
  };

  it('locks the row on save and derives the availability bar', async () => {
    mocked('player').findUnique.mockResolvedValue({ availabilityStatus: 'READY' });
    mocked('player').update.mockResolvedValue(row);
    const res = await call('PATCH', '/api/game-players/1', { availabilityStatus: 'OUT', price: '9,5' });
    expect(res.status).toBe(200);
    const data = lastData(mocked('player').update);
    expect(data).toMatchObject({ availabilityStatus: 'OUT', price: 9.5, locked: true });
    expect(data.availabilityUpdatedAt).toBeInstanceOf(Date);
    expect(await res.json()).toMatchObject({ initialValue: 9.5, price: null, name: 'ONE, PLAYER', availability: { value: 0, label: 'Out' } });
  });

  it('rejects a price with two decimals', async () => {
    const res = await call('PATCH', '/api/game-players/1', { price: '9.55' });
    expect(res.status).toBe(400);
    expect((await errorBody(res)).fields?.price).toBeDefined();
  });

  it('with ifNoPrice saves only while the price is still empty (one conditional write)', async () => {
    mocked('player').findUnique.mockResolvedValueOnce({ availabilityStatus: 'OUT' }).mockResolvedValueOnce({ ...row, price: new Prisma.Decimal('6.5') });
    mocked('player').updateMany.mockResolvedValue({ count: 1 });
    const res = await call('PATCH', '/api/game-players/1?ifNoPrice=true', { initialValue: '6,5', price: '6,5' });
    expect(res.status).toBe(200);
    expect(mocked('player').updateMany).toHaveBeenCalledWith({
      where: { id: 1, price: null },
      data: { initialValue: 6.5, price: 6.5, locked: true },
    });
    expect(mocked('player').update).not.toHaveBeenCalled();
    expect(await res.json()).toMatchObject({ price: 6.5 });
  });

  it('with ifNoPrice does not lock the player during a season simulation, unless more than the price is saved', async () => {
    (db as unknown as { $queryRaw: Fn }).$queryRaw = vi.fn(async () => [{ exists: true }]);
    mocked('player').findUnique.mockResolvedValue({ ...row, price: new Prisma.Decimal('6.5') });
    mocked('player').updateMany.mockResolvedValue({ count: 1 });
    expect((await call('PATCH', '/api/game-players/1?ifNoPrice=true', { initialValue: 6.5, price: 6.5 })).status).toBe(200);
    expect(lastData(mocked('player').updateMany)).toEqual({ initialValue: 6.5, price: 6.5 });
    await call('PATCH', '/api/game-players/1?ifNoPrice=true', { price: 6.5, active: false });
    expect(lastData(mocked('player').updateMany)).toMatchObject({ locked: true });
  });

  it('with ifNoPrice answers 409 when a price was set meanwhile, and 404 for a missing player', async () => {
    mocked('player').findUnique.mockResolvedValue({ availabilityStatus: 'OUT' });
    mocked('player').updateMany.mockResolvedValue({ count: 0 });
    mocked('player').count.mockResolvedValueOnce(1);
    const taken = await call('PATCH', '/api/game-players/1?ifNoPrice=true', { initialValue: 7, price: 7 });
    expect(taken.status).toBe(409);
    expect((await errorBody(taken)).error).toContain('already has a price');

    mocked('player').count.mockResolvedValueOnce(0);
    expect((await call('PATCH', '/api/game-players/1?ifNoPrice=true', { price: 7 })).status).toBe(404);
    expect(mocked('player').update).not.toHaveBeenCalled();
  });

  it('rejects an unknown ifNoPrice value', async () => {
    expect((await call('PATCH', '/api/game-players/1?ifNoPrice=yes', { price: 7 })).status).toBe(400);
  });

  it('previews an import without writing, then saves (price too when it was empty)', async () => {
    mocked('player').findMany.mockResolvedValue([
      { id: 1, playerCode: 'P1', teamCode: 'OLY', initialValue: null, price: null, elgPlayer: { name: 'ONE, PLAYER' }, team: { tvCode: 'OLY' } },
      { id: 2, playerCode: 'P2', teamCode: 'OLY', initialValue: new Prisma.Decimal(5), price: new Prisma.Decimal(6), elgPlayer: { name: 'TWO, PLAYER' }, team: { tvCode: null } },
    ]);
    mocked('player').update.mockResolvedValue({});
    const transaction = vi.fn(async (ops: Promise<unknown>[]) => Promise.all(ops));
    (db as Record<string, unknown>)['$transaction'] = transaction;
    const csv = 'player_code,initial_value\nP1,8\nP2,5\nP9,3';

    const preview = await call('POST', '/api/game-players/import-values', { season: 'E2026', csv });
    expect(preview.status).toBe(200);
    expect(await preview.json()).toMatchObject({ changes: 1, saved: 0, unmatched: [{ line: 4 }] });
    expect(transaction).not.toHaveBeenCalled();

    const saved = await call('POST', '/api/game-players/import-values', { season: 'E2026', csv, confirm: true });
    expect(await saved.json()).toMatchObject({ saved: 1 });
    expect(mocked('player').update).toHaveBeenCalledWith({ where: { id: 1 }, data: { initialValue: 8, price: 8 } });
  });

  it('answers a bad CSV header as a field error', async () => {
    mocked('player').findMany.mockResolvedValue([]);
    const res = await call('POST', '/api/game-players/import-values', { season: 'E2026', csv: 'a,b\n1,2' });
    expect(res.status).toBe(400);
    expect((await errorBody(res)).fields?.csv?.[0]).toMatch(/Header/);
  });
});

describe('prizes and news', () => {
  it('rejects a rank range that ends before it starts', async () => {
    const res = await call('POST', '/api/prizes', { title: 'Top 10', rankFrom: 10, rankTo: 1, sortOrder: 0, seasonCode: 'E2026' });
    expect(res.status).toBe(400);
    expect((await errorBody(res)).fields?.rankTo).toBeDefined();

    mocked('prize').findUnique.mockResolvedValue({ rankFrom: 5, rankTo: 10 });
    expect((await call('PATCH', '/api/prizes/1', { rankTo: 4 })).status).toBe(400);
    expect(mocked('prize').update).not.toHaveBeenCalled();
  });

  it('answers a duplicate slug as a field error', async () => {
    mocked('news').create.mockRejectedValue(knownError('P2002'));
    const res = await call('POST', '/api/news', { title: 'Opening night', body: 'Text' });
    expect(res.status).toBe(400);
    expect((await errorBody(res)).fields?.slug).toBeDefined();
  });
});
