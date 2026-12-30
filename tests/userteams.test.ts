// Phase 5 routes against a fake Prisma client (vi.mock of src/db.js): userteams (ownership, the 2-team limit,
// names, drafts and their window, save and its checks), the market and the player card, the admin Userteams
// routes, and the Phase 6 additions (team creation only while trades open, no writes from the lock, scores and
// rank fields). No database, no network; drafts use the in-memory store.
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Prisma } from '../src/generated/prisma/client.js';
import { clearMemoryCache, kv } from '../src/lib/cache.js';
import { emptyDraft, type Draft } from '../src/shared/team-rules.js';
import { teamNameKey, type PlayerCard, type TeamOverview, type TeamRound, type UserteamList } from '../src/shared/userteams.js';
import { lineupColumns, stubFrontend } from './helpers.js';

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
  deleteMany: vi.fn(),
  createMany: vi.fn(),
  upsert: vi.fn(),
  groupBy: vi.fn(),
  aggregate: vi.fn(),
});
const db = vi.hoisted(() => ({}) as Record<string, ReturnType<typeof model>> & { $transaction?: Fn; $executeRaw?: Fn; $queryRaw?: Fn });
vi.mock('../src/db.js', () => ({ prisma: db }));

const D = (n: number) => new Prisma.Decimal(n);
const ADMIN = { id: 1, role: 'ADMIN', status: 'ACTIVE', emailVerifiedAt: new Date('2026-01-01') };
const ME = { id: 5, role: 'USER', status: 'ACTIVE', emailVerifiedAt: new Date('2026-01-01') };
const OTHER = { id: 6, role: 'USER', status: 'ACTIVE', emailVerifiedAt: new Date('2026-01-01') };
const TOKEN = 'a'.repeat(43);
let server: Server;
let base: string;
const cookie: Record<string, string> = {};

beforeAll(async () => {
  // Drafts and caches stay in memory: never a real Redis from .env.
  vi.stubEnv('REDIS_URL', '');
  vi.stubEnv('KV_URL', '');
  process.env.JWT_SECRET ??= 'test-secret-for-vitest-only-0123456789abcdef';
  process.env.DATABASE_URL ??= 'postgresql://unused:unused@127.0.0.1:1/unused';
  const tokens = await import('../src/auth/tokens.js');
  for (const [name, u] of Object.entries({ admin: ADMIN, me: ME, other: OTHER })) {
    cookie[name] = `access_token=${tokens.signAccessToken(u)}`;
  }
  const { createApp } = await import('../src/create-app.js');
  server = createApp({ frontend: stubFrontend }).listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

function call(method: string, path: string, body?: unknown, who?: 'admin' | 'me' | 'other', headers: Record<string, string> = {}) {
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
const knownError = (code: string, meta?: Record<string, unknown>) => new Prisma.PrismaClientKnownRequestError('test', { code, clientVersion: 'test', meta });

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

let settings: Record<string, unknown>;
const settingsRow = (over: Record<string, unknown> = {}) => ({
  id: 1,
  competition: 'E',
  seasonCode: 'E2026',
  currentRoundId: 3,
  currentTurnId: 7,
  status: 'TRADES_OPEN',
  statusChangedAt: new Date('2026-12-10T10:00:00Z'),
  tradesPerRound: 4,
  maxPerClub: 4,
  budget: D(100),
  lateJoinPerRound: D(0.3),
  sponsorText: null,
  sponsorUrl: null,
  injuryScraperEnabled: false,
  injuryScraperMinutes: 60,
  updatedBy: 1,
  createdAt: new Date(),
  updatedAt: new Date(),
  currentRound: { id: 3, number: 16, name: 'Round 16' },
  currentTurn: { id: 7, number: 1, lockAt: new Date(Date.now() + 86_400_000), roundId: 3 },
  ...over,
});

/** Game players: id, position, club, price. Ids 1–4 G, 11–14 F, 21–22 C, 31 HC; 5 and 15 are spares. */
const GAME_PLAYERS: [number, 'G' | 'F' | 'C' | 'HC', string, number][] = [
  [1, 'G', 'AAA', 10], [2, 'G', 'BBB', 9], [3, 'G', 'CCC', 8], [4, 'G', 'DDD', 7], [5, 'G', 'EEE', 6], [6, 'G', 'FFF', 5],
  [11, 'F', 'AAA', 10], [12, 'F', 'BBB', 9], [13, 'F', 'CCC', 8], [14, 'F', 'DDD', 7], [15, 'F', 'EEE', 6],
  [21, 'C', 'AAA', 10], [22, 'C', 'BBB', 9], [31, 'HC', 'AAA', 3],
];
let prices: Map<number, number>;
const playerRow = ([id, position, teamCode]: (typeof GAME_PLAYERS)[number]) => ({
  id,
  playerCode: `P${id}`,
  teamCode,
  position,
  price: D(prices.get(id)!),
  active: true,
  availabilityStatus: 'READY',
  elgPlayer: { name: `SURNAME${id}, FIRST`, rosters: [{ teamCode, headshotUrl: `https://media-cdn.incrowdsports.com/${id}.png` }] },
  team: { name: `${teamCode} Club`, tvCode: teamCode === 'AAA' ? 'TVA' : null, crestUrl: `https://media-cdn.cortextech.io/${teamCode}.png` },
});

/** A full 2-2-1 team: cost 90 + coach 3 = 93 → wait: G 10+9+8+7, F 10+9+8+7, C 10+9, HC 3 = 90. */
function fullDraft(version = 0): Draft {
  const at: Record<number, number> = { 1: 1, 2: 2, 3: 3, 4: 4, 5: 11, 6: 12, 7: 13, 8: 14, 9: 21, 10: 22, 11: 31 };
  const d = emptyDraft(version);
  return { ...d, slots: d.slots.map((s) => ({ ...s, playerId: at[s.slot] ?? null })), captainPlayerId: 1 };
}

// An in-memory userteams table, so create → draft → save → read behaves like the real thing.
type Team = Record<string, unknown> & { id: number; userId: number; version: number; firstSavedAt: Date | null; slots: unknown[] };
let teams: Map<number, Team>;
let nextId: number;
let roundRows: Map<string, Record<string, unknown>>;

function newTeam(over: Partial<Team> = {}): Team {
  const id = nextId++;
  const t: Team = {
    id,
    competition: 'E',
    seasonCode: 'E2026',
    userId: ME.id,
    teamNumber: 1,
    name: `Team ${id}`,
    nameKey: `team ${id}`,
    favouriteTeamCode: 'AAA',
    budget: D(100),
    bank: D(100),
    formation: '2-2-1',
    captainPlayerId: null,
    joinedRoundId: null,
    firstSavedAt: null,
    version: 0,
    seasonScore: D(0),
    globalRank: null,
    deactivatedAt: null,
    slots: [],
    createdAt: new Date(),
    updatedAt: new Date(),
    ...over,
  };
  teams.set(id, t);
  return t;
}

/** A team saved in an earlier Round (bank 10 after buying fullDraft from 100). */
function savedTeam(over: Partial<Team> = {}): Team {
  const d = fullDraft(1);
  return newTeam({
    firstSavedAt: new Date('2026-11-01'),
    joinedRoundId: 2,
    version: 1,
    bank: D(10),
    captainPlayerId: 1,
    slots: d.slots.map((s) => ({ userteamId: 0, slot: s.slot, position: s.position, role: s.role, playerId: s.playerId })),
    ...over,
  });
}

const COUNTRY: Record<number, string> = { [ME.id]: 'GR', [OTHER.id]: 'LT' };
const matches = (t: Team, where: Record<string, unknown>) =>
  Object.entries(where).every(([k, v]) => {
    if (k === 'firstSavedAt' && v && typeof v === 'object') return t.firstSavedAt !== null;
    if (k === 'user') return COUNTRY[t.userId] === (v as { countryCode: string }).countryCode;
    if (k === 'globalRank' && v && typeof v === 'object') {
      const { lt = Infinity, gt = -Infinity } = v as { lt?: number; gt?: number };
      const rank = t.globalRank as number | null;
      return rank !== null && rank < lt && rank > gt;
    }
    return t[k] === v;
  });

beforeEach(() => {
  for (const name of ['user', 'gameSettings', 'round', 'turn', 'turnGame', 'elgTeam', 'elgGame', 'elgPlayerGameStat', 'player', 'userteam', 'userteamRound', 'userteamSlot', 'userteamTurn', 'playerPerformance', 'contactMessage', 'elgPlayer', 'elgSeasonRoster', 'playerStatistic', 'elgLiveGame', 'elgLiveStat', 'league', 'leagueMember']) {
    db[name] = model();
  }
  m('leagueMember').findMany.mockResolvedValue([]); // no private or public leagues: tests-db/leagues.test.ts
  m('elgGame').findMany.mockResolvedValue([]);
  clearMemoryCache();
  prices = new Map(GAME_PLAYERS.map(([id, , , price]) => [id, price]));
  teams = new Map();
  nextId = 100;
  roundRows = new Map();
  settings = settingsRow();

  m('user').findUnique.mockImplementation(async ({ where }: { where: { id: number } }) => {
    const u = [ADMIN, ME, OTHER].find((x) => x.id === where.id);
    return u ? { ...u, countryCode: COUNTRY[u.id] ?? null } : null;
  });
  m('gameSettings').findUnique.mockImplementation(async () => settings);
  m('round').findUnique.mockImplementation(async ({ where }: { where: { id: number } }) => ({ id: where.id, number: where.id === 3 ? 16 : 15, name: `Round ${where.id}`, unlimitedTrades: false, seasonCode: 'E2026' }));
  m('round').count.mockResolvedValue(0); // no late join unless a test says so
  m('elgTeam').findMany.mockResolvedValue([{ code: 'AAA', name: 'AAA Club' }, { code: 'BBB', name: 'BBB Club' }]);
  m('elgTeam').findUnique.mockImplementation(async ({ where }: { where: { code: string } }) => ({ code: where.code, name: `${where.code} Club`, abbreviatedName: null, tvCode: `TV${where.code[0]}`, crestUrl: `https://media-cdn.cortextech.io/${where.code}.png` }));
  m('turnGame').findMany.mockResolvedValue([]);
  m('userteamTurn').findMany.mockResolvedValue([]);
  m('player').findMany.mockImplementation(async ({ where }: { where: { id?: { in: number[] } } }) =>
    GAME_PLAYERS.filter(([id]) => !where.id || where.id.in.includes(id)).map(playerRow),
  );

  const ut = m('userteam');
  ut.findFirst.mockImplementation(async ({ where }: { where: { id?: number; userId?: number; nameKey?: string } }) => {
    if (where.nameKey !== undefined) return [...teams.values()].find((t) => t.nameKey === where.nameKey && t.deactivatedAt === null) ?? null;
    const t = teams.get(where.id!);
    return t && t.userId === where.userId && t.deactivatedAt === null ? { ...t, slots: [...t.slots] } : null;
  });
  ut.findMany.mockImplementation(async ({ where, include }: { where: Record<string, unknown>; include?: Record<string, unknown> }) =>
    [...teams.values()]
      .filter((t) => matches(t, where))
      .map((t) => (include?.slots ? { ...t, slots: (t.slots as { playerId: number }[]).map((s) => ({ ...s, player: { price: D(prices.get(s.playerId)!) } })) } : t)),
  );
  ut.count.mockImplementation(async ({ where }: { where: Record<string, unknown> }) => [...teams.values()].filter((t) => matches(t, where)).length);
  ut.create.mockImplementation(async ({ data }: { data: Partial<Team> }) => {
    if ([...teams.values()].some((t) => t.nameKey === data.nameKey && t.deactivatedAt === null)) throw knownError('P2002', { target: ['competition', 'season_code', 'name_key'] });
    return newTeam(data);
  });
  ut.update.mockImplementation(async ({ where, data }: { where: { id: number }; data: Partial<Team> }) => Object.assign(teams.get(where.id)!, data));
  ut.updateMany.mockImplementation(async ({ where, data }: { where: Record<string, unknown> & { id: number; version: number }; data: Record<string, unknown> }) => {
    // The ranks below a deleted team move up by one.
    if (where.id === undefined) {
      const below = [...teams.values()].filter((t) => matches(t, where));
      for (const t of below) t.globalRank = (t.globalRank as number) - 1;
      return { count: below.length };
    }
    const t = teams.get(where.id);
    if (!t || !matches(t, where)) return { count: 0 };
    const { version: _v, ...rest } = data;
    Object.assign(t, rest, { version: t.version + 1 });
    return { count: 1 };
  });
  m('userteamRound').findMany.mockResolvedValue([]);
  m('userteamRound').findUnique.mockImplementation(async ({ where }: { where: { userteamId_roundId: { userteamId: number; roundId: number } } }) =>
    roundRows.get(`${where.userteamId_roundId.userteamId}:${where.userteamId_roundId.roundId}`) ?? null,
  );
  m('userteamRound').upsert.mockImplementation(async ({ where, create, update }: { where: { userteamId_roundId: { userteamId: number; roundId: number } }; create: Record<string, unknown>; update: Record<string, unknown> }) => {
    const k = `${where.userteamId_roundId.userteamId}:${where.userteamId_roundId.roundId}`;
    roundRows.set(k, { ...(roundRows.get(k) ?? create), ...(roundRows.has(k) ? update : {}) });
  });
  m('userteamSlot').deleteMany.mockImplementation(async ({ where }: { where: { userteamId: number } }) => {
    teams.get(where.userteamId)!.slots = [];
  });
  m('userteamSlot').createMany.mockImplementation(async ({ data }: { data: { userteamId: number }[] }) => {
    teams.get(data[0]!.userteamId)!.slots = data;
  });
  db.$transaction = vi.fn(async (arg: unknown) => (typeof arg === 'function' ? (arg as (tx: unknown) => unknown)(db) : Promise.all(arg as unknown[])));
  db.$executeRaw = vi.fn(async () => 0);
  lockedSettings = null;
  marketAverages = [];
  hotRows = [];
  db.$queryRaw = vi.fn(async (sql: TemplateStringsArray, ...values: unknown[]) => {
    if (sql.join('?').includes('FOR SHARE')) {
      const row = lockedSettings ?? settings;
      const lockAt = (row.currentTurn as { lockAt?: Date | null } | null)?.lockAt;
      const lockReached = !!lockAt && lockAt.getTime() <= Date.now();
      // The save (writeTeam in save.ts); the real statement runs in tests-db/team-save.test.ts.
      if (sql.join('?').includes('UPDATE userteams')) {
        const after = (text: string) => values[sql.findIndex((part) => part.trimEnd().endsWith(text))];
        const open = !lockReached && row.status === after('AND status =') && row.currentRoundId === after('AND current_round_id =') && row.currentTurnId === after('IS NOT DISTINCT FROM');
        const t = teams.get(after('u.id =') as number);
        if (!open || !t || t.userId !== after('u.user_id =') || t.version !== after('u.version =') || t.deactivatedAt !== null) return [{ open, saved: false }];
        const json = values.filter((v): v is string => typeof v === 'string' && /^[[{]/.test(v)).map((v) => JSON.parse(v) as unknown);
        const roundKey = `${t.id}:${row.currentRoundId as number}`;
        const tradesUsed = values[sql.findIndex((part) => part.startsWith('::jsonb, '))];
        roundRows.set(roundKey, { base: json.find((v) => !Array.isArray(v)), ...roundRows.get(roundKey), tradesUsed });
        Object.assign(t, {
          version: t.version + 1,
          bank: new Prisma.Decimal(after('bank =') as string),
          formation: after('formation ='),
          captainPlayerId: after('captain_player_id ='),
          slots: (json.find(Array.isArray) as object[]).map((s) => ({ userteamId: t.id, ...s })),
          ...(after('first_saved_at = CASE WHEN') === true && { firstSavedAt: new Date(), joinedRoundId: row.currentRoundId, budget: new Prisma.Decimal(values[sql.findIndex((part) => part.startsWith('::numeric ELSE u.budget')) - 1] as string) }),
        });
        return [{ open: true, saved: true }];
      }
      return [{ status: row.status, current_round_id: row.currentRoundId, current_turn_id: row.currentTurnId, lock_reached: !!lockAt && lockAt.getTime() <= Date.now() }];
    }
    if (sql.join('?').includes('players_statistics')) return hotRows;
    return marketAverages;
  });
});
/** What the save's FOR SHARE read sees, when it differs from the (cached) settings the route started with. */
let lockedSettings: Record<string, unknown> | null;
let marketAverages: { player_code: string; games: number; avg_score: number }[];
/** Players the hot-badge query returns. */
let hotRows: { player_id: number }[];

// ---------------------------------------------------------------------------

describe('guards and ownership', () => {
  it('needs a session', async () => {
    expect((await call('GET', '/api/userteams')).status).toBe(401);
  });

  it('answers 404 for another player\'s team, on every route', async () => {
    const t = newTeam({ userId: OTHER.id });
    for (const [method, path, body] of [
      ['GET', `/api/userteams/${t.id}`],
      ['PATCH', `/api/userteams/${t.id}`, { name: 'Mine now' }],
      ['DELETE', `/api/userteams/${t.id}`, { confirm: `Team ${t.id}` }],
      ['GET', `/api/userteams/${t.id}/overview`],
      ['GET', `/api/userteams/${t.id}/rounds/15`],
      ['PUT', `/api/userteams/${t.id}/draft`, emptyDraft()],
      ['POST', `/api/userteams/${t.id}/save`, fullDraft()],
    ] as const) {
      expect((await call(method, path, body, 'me')).status, `${method} ${path}`).toBe(404);
    }
    expect(teams.get(t.id)).toMatchObject({ name: `Team ${t.id}`, deactivatedAt: null });
  });

  it('lists only my teams of the season', async () => {
    newTeam({ name: 'Mine' });
    newTeam({ userId: OTHER.id, name: 'Theirs', nameKey: 'theirs' });
    const body = await json<{ items: { name: string }[] }>(await call('GET', '/api/userteams', undefined, 'me'));
    expect(body.items.map((t) => t.name)).toEqual(['Mine']);
  });
});

describe('POST /api/userteams', () => {
  it('creates a team with the late-join budget', async () => {
    m('round').count.mockResolvedValue(15);
    const res = await call('POST', '/api/userteams', { name: '  Galis Fans ', favouriteTeamCode: 'aaa' }, 'me');
    expect(res.status).toBe(201);
    const t = teams.get((await json<{ id: number }>(res)).id)!;
    expect(t).toMatchObject({ name: 'Galis Fans', nameKey: 'galis fans', favouriteTeamCode: 'AAA', userId: ME.id, teamNumber: 1 });
    expect(Number(t.budget)).toBe(104.5); // 100 + 0.3 × 15 Rounds before Round 16
    expect(Number(t.bank)).toBe(104.5);
  });

  it('lists my teams with the number of all active teams', async () => {
    newTeam();
    newTeam({ userId: OTHER.id });
    newTeam({ userId: OTHER.id, teamNumber: 2, deactivatedAt: new Date() });
    const list = await json<{ items: unknown[]; totalTeams: number }>(await call('GET', '/api/userteams', undefined, 'me'));
    expect(list.items).toHaveLength(1);
    expect(list.totalTeams).toBe(2);
  });

  it('allows 2 teams per user, then answers 409', async () => {
    newTeam();
    newTeam({ teamNumber: 2 });
    expect((await call('POST', '/api/userteams', { name: 'Third', favouriteTeamCode: 'AAA' }, 'me')).status).toBe(409);
  });

  it('takes the free team number when team 1 was deleted', async () => {
    newTeam({ teamNumber: 2 });
    const res = await call('POST', '/api/userteams', { name: 'Again', favouriteTeamCode: 'AAA' }, 'me');
    expect(teams.get((await json<{ id: number }>(res)).id)!.teamNumber).toBe(1);
  });

  it('tells a taken name from the team limit without relying on the error details', async () => {
    m('userteam').create.mockRejectedValueOnce(knownError('P2002'));
    const raced = await call('POST', '/api/userteams', { name: 'Fresh name', favouriteTeamCode: 'AAA' }, 'me');
    expect(raced.status).toBe(409);
    newTeam({ userId: OTHER.id, name: 'Galis Fans', nameKey: 'galis fans' });
    m('userteam').findFirst.mockImplementationOnce(async () => null); // the pre-check misses: a concurrent create won
    m('userteam').create.mockRejectedValueOnce(knownError('P2002'));
    const taken = await call('POST', '/api/userteams', { name: 'Galis fans', favouriteTeamCode: 'AAA' }, 'me');
    expect(await json(taken)).toMatchObject({ fields: { name: ['This name is taken. Try another one.'] } });
  });

  it('refuses a taken name (any case) and a bad favourite team', async () => {
    newTeam({ userId: OTHER.id, name: 'Galis Fans', nameKey: 'galis fans' });
    const taken = await call('POST', '/api/userteams', { name: 'GALIS FANS', favouriteTeamCode: 'AAA' }, 'me');
    expect(taken.status).toBe(400);
    expect(await json(taken)).toMatchObject({ fields: { name: ['This name is taken. Try another one.'] } });
    const team = await call('POST', '/api/userteams', { name: 'Fine name', favouriteTeamCode: 'ZZZ' }, 'me');
    expect(await json(team)).toMatchObject({ fields: { favouriteTeamCode: ['Pick your favourite team.'] } });
    expect((await call('POST', '/api/userteams', { name: 'ab', favouriteTeamCode: 'AAA' }, 'me')).status).toBe(400);
  });

  it('refuses a look-alike of a taken name (Greek letters, accents, double spaces)', async () => {
    newTeam({ userId: OTHER.id, name: 'Olympiacos Fans', nameKey: 'olympiacos fans' });
    // Greek capital Omicron and alpha, an accent and two spaces: shown the same, so it must clash.
    const lookalike = await call('POST', '/api/userteams', { name: '\u039Flympi\u03B1cós  Fans', favouriteTeamCode: 'AAA' }, 'me');
    expect(await json(lookalike)).toMatchObject({ fields: { name: ['This name is taken. Try another one.'] } });
  });
});

describe('teamNameKey', () => {
  it('folds case, accents, spacing and Greek/Cyrillic look-alikes', () => {
    expect(teamNameKey('Galis  Fans')).toBe('galis fans');
    expect(teamNameKey('\u039F\u039B\u03A5MPIACOS')).toBe('o\u03BBympiacos'); // Λ is not a Latin look-alike
    expect(teamNameKey('\u0410EK')).toBe('aek'); // Cyrillic A
    expect(teamNameKey('\u0391\u0395\u039A')).toBe('aek'); // Greek capitals
    expect(teamNameKey('Žalgiris Fans')).toBe('zalgiris fans');
    expect(teamNameKey('\uFF26ans')).toBe('fans'); // full-width F
  });

  it('leaves letters with no Latin look-alike alone', () => {
    expect(teamNameKey('\u03A0\u0391\u039F')).toBe('\u03C0ao'); // ΠΑΟ: Π stays Greek
  });
});

describe('DELETE /api/userteams/:id (deactivates)', () => {
  const remove = (id: number, confirm?: string) => call('DELETE', `/api/userteams/${id}`, confirm === undefined ? undefined : { confirm }, 'me');

  it('keeps the row, hides the team everywhere and frees its place and name', async () => {
    const t = savedTeam({ name: 'Galis Fans', nameKey: 'galis fans', globalRank: 2 });
    newTeam({ teamNumber: 2 });
    expect((await remove(t.id, ' Galis Fans ')).status).toBe(204);

    expect(teams.get(t.id)).toMatchObject({ name: 'Galis Fans', globalRank: null, deactivatedAt: expect.any(Date) });
    expect(teams.get(t.id)!.slots).toHaveLength(11);
    expect((await json<{ items: { id: number }[] }>(await call('GET', '/api/userteams', undefined, 'me'))).items.map((x) => x.id)).not.toContain(t.id);
    for (const path of ['', '/overview', '/scores']) {
      expect((await call('GET', `/api/userteams/${t.id}${path}`, undefined, 'me')).status, path).toBe(404);
    }
    expect((await remove(t.id, 'Galis Fans')).status).toBe(404);
    expect((await call('POST', `/api/userteams/${t.id}/save`, fullDraft(1), 'me')).status).toBe(404);

    const again = await call('POST', '/api/userteams', { name: 'Galis Fans', favouriteTeamCode: 'AAA' }, 'me', { 'X-Forwarded-For': '203.0.113.7' });
    expect(again.status).toBe(201);
    expect(teams.get((await json<{ id: number }>(again)).id)!.teamNumber).toBe(1);
  });

  it('moves the teams ranked below it up by one', async () => {
    const [first, gone, third, unranked] = [1, 2, 3, null].map((globalRank, i) => savedTeam({ name: `T${i}`, nameKey: `t${i}`, globalRank, ...(i !== 1 && { userId: OTHER.id }) }));
    expect((await remove(gone!.id, 'T1')).status).toBe(204);
    expect([first, third, unranked].map((t) => teams.get(t!.id)!.globalRank)).toEqual([1, 2, null]);
  });

  it('refuses a name that does not match, and a request without one', async () => {
    const t = newTeam({ name: 'Galis Fans' });
    const wrong = await remove(t.id, 'galis fans');
    expect(wrong.status).toBe(400);
    expect(await json(wrong)).toMatchObject({ fields: { confirm: ['The name does not match.'] } });
    expect((await remove(t.id)).status).toBe(400);
    expect(teams.get(t.id)!.deactivatedAt).toBeNull();
  });

  it('works only while trades are open', async () => {
    const t = newTeam({ name: 'Galis Fans' });
    settings = settingsRow({ status: 'SUBS_OPEN' });
    const res = await remove(t.id, 'Galis Fans');
    expect(res.status).toBe(409);
    expect(await json(res)).toMatchObject({ error: 'You can delete a team when trades are open.' });
    expect(teams.get(t.id)!.deactivatedAt).toBeNull();
  });

  it('refuses when its transaction finds the lock time reached', async () => {
    const t = newTeam({ name: 'Galis Fans' });
    lockedSettings = settingsRow({ currentTurn: { id: 7, number: 1, lockAt: new Date(Date.now() - 1000), roundId: 3 } });
    expect((await remove(t.id, 'Galis Fans')).status).toBe(409);
    expect(teams.get(t.id)!.deactivatedAt).toBeNull();
  });
});

describe('GET /api/userteams/:id/overview', () => {
  const overview = async (id: number) => json<TeamOverview>(await call('GET', `/api/userteams/${id}/overview`, undefined, 'me'));

  it('shows the last Round with points and the rank in each main league', async () => {
    const t = savedTeam({ name: 'Mine', globalRank: 4, seasonScore: D(312.4) });
    // Above it: one from my country with my club, one of my club only, one of neither. Below it: my country.
    savedTeam({ name: 'A', globalRank: 1 });
    savedTeam({ name: 'B', globalRank: 2, userId: OTHER.id });
    savedTeam({ name: 'C', globalRank: 3, userId: OTHER.id, favouriteTeamCode: 'BBB' });
    savedTeam({ name: 'D', globalRank: 5, favouriteTeamCode: 'BBB' });
    savedTeam({ name: 'Gone', deactivatedAt: new Date() });
    m('userteamRound').findMany.mockResolvedValue([
      { roundId: 2, score: D(88.1), rank: 3, final: true, round: { number: 15 } },
      { roundId: 1, score: D(60), rank: 1200, final: true, round: { number: 14 } },
    ]);

    expect(await overview(t.id)).toEqual({
      team: { id: t.id, name: 'Mine', saved: true, favouriteTeamTag: 'TVA', crestUrl: 'https://media-cdn.cortextech.io/AAA.png' },
      round: { number: 15, points: 88.1, rank: 3, rankBefore: 1200, live: false, final: true },
      seasonScore: 312.4,
      leagues: [
        { kind: 'global', code: null, name: 'Global League', rank: 4, total: 5 },
        { kind: 'country', code: 'GR', name: 'Greece', rank: 2, total: 3 },
        { kind: 'club', code: 'AAA', name: 'AAA Club', rank: 3, total: 3 },
      ],
      personalLeagues: [],
    });
    expect(m('userteamRound').findMany.mock.calls[0]![0]).toMatchObject({ where: { userteamId: t.id, score: { not: null } }, orderBy: { round: { number: 'desc' } }, take: 2 });
  });

  it('has no Round, no ranks and no country league for a new team of a manager without a country', async () => {
    m('user').findUnique.mockResolvedValue({ ...ME, countryCode: null });
    const body = await overview(newTeam().id);
    expect(body).toMatchObject({ team: { saved: false }, round: null, seasonScore: 0 });
    expect(body.leagues.map((l) => [l.kind, l.rank])).toEqual([['global', null], ['club', null]]);
  });
});

describe('drafts', () => {
  it('keeps a valid incomplete draft and returns it with the team', async () => {
    const t = newTeam();
    const d = { ...emptyDraft(), slots: emptyDraft().slots.map((s) => (s.slot === 1 ? { ...s, playerId: 1 } : s)), captainPlayerId: 1 };
    const put = await call('PUT', `/api/userteams/${t.id}/draft`, d, 'me');
    expect(put.status).toBe(200);
    expect(await json(put)).toMatchObject({ evaluation: { bank: 90, complete: false, errors: [] } });
    const state = await json<{ draft: Draft; evaluation: { bank: number }; tradesLimit: null }>(await call('GET', `/api/userteams/${t.id}`, undefined, 'me'));
    expect(state.draft.slots[0]!.playerId).toBe(1);
    expect(state.evaluation.bank).toBe(90);
    expect(state.tradesLimit).toBeNull();
  });

  it('answers 400 with the rule codes for a draft that breaks a rule', async () => {
    settings = settingsRow({ budget: D(50) }); // a team never saved starts from today's budget
    const t = newTeam();
    const res = await call('PUT', `/api/userteams/${t.id}/draft`, fullDraft(), 'me');
    expect(res.status).toBe(400);
    expect((await json<{ rules: { code: string }[] }>(res)).rules.map((r) => r.code)).toContain('BANK');
  });

  it('drops the draft when the status window changes', async () => {
    const t = savedTeam();
    const d = fullDraft(1);
    const swapped = { ...d, slots: d.slots.map((s) => (s.slot === 2 ? { ...s, role: 'BENCH' as const } : s.slot === 4 ? { ...s, role: 'STARTER' as const } : s)) };
    expect((await call('PUT', `/api/userteams/${t.id}/draft`, swapped, 'me')).status).toBe(200);
    settings = settingsRow({ status: 'SUBS_OPEN', statusChangedAt: new Date('2026-12-12T22:00:00Z') });
    clearMemoryCacheButDrafts();
    const state = await json<{ draft: Draft | null }>(await call('GET', `/api/userteams/${t.id}`, undefined, 'me'));
    expect(state.draft).toBeNull();
  });

  it('refuses any draft for a saved team while the game is locked', async () => {
    settings = settingsRow({ status: 'GAME_LOCKED' });
    const t = savedTeam();
    expect((await call('PUT', `/api/userteams/${t.id}/draft`, fullDraft(1), 'me')).status).toBe(409);
  });

  it('lets a new team pick players only while trades are open', async () => {
    settings = settingsRow({ status: 'SUBS_OPEN' });
    const t = newTeam();
    const res = await call('PUT', `/api/userteams/${t.id}/draft`, emptyDraft(), 'me');
    expect(res.status).toBe(409);
    expect(await json(res)).toEqual({ error: 'You can pick your players when trades open.' });
  });

  it('answers 409 for a draft from an older version', async () => {
    const t = savedTeam();
    expect((await call('PUT', `/api/userteams/${t.id}/draft`, fullDraft(0), 'me')).status).toBe(409);
  });

  it('DELETE discards the draft', async () => {
    const t = newTeam();
    await call('PUT', `/api/userteams/${t.id}/draft`, emptyDraft(), 'me');
    expect((await call('DELETE', `/api/userteams/${t.id}/draft`, undefined, 'me')).status).toBe(204);
    const state = await json<{ draft: Draft | null }>(await call('GET', `/api/userteams/${t.id}`, undefined, 'me'));
    expect(state.draft).toBeNull();
  });
});

/** Changing the settings row needs the cached settings gone, but the drafts kept. */
function clearMemoryCacheButDrafts() {
  const keep = [...teams.keys()].map((id) => [id, kv.get(`draft:ut:${id}`)] as const);
  clearMemoryCache();
  return Promise.all(keep.map(async ([id, p]) => {
    const v = await p;
    if (v) await kv.set(`draft:ut:${id}`, v, 3600);
  }));
}

describe('GET /api/userteams/:id: the change in credits since last Round', () => {
  const change = async (id: number) => (await json<{ creditsChange: number | null }>(await call('GET', `/api/userteams/${id}`, undefined, 'me'))).creditsChange;
  const lastLineup = () => ({ ...lineupColumns({ slots: [{ slot: 1, playerId: 1 }, { slot: 2, playerId: 2 }, { slot: 11, playerId: 31 }] }), turn: { roundId: 2 } });

  it('adds up the price changes of the squad at the last lock of the previous Round', async () => {
    const t = savedTeam();
    m('userteamTurn').findFirst.mockResolvedValue(lastLineup());
    m('playerStatistic').findMany.mockResolvedValue([{ priceChange: D(0.7) }, { priceChange: D(-0.2) }, { priceChange: null }]);
    expect(await change(t.id)).toBe(0.5);
    expect(m('userteamTurn').findFirst.mock.calls[0]![0]).toMatchObject({
      where: { userteamId: t.id, turn: { status: 'COMPLETED', round: { seasonCode: 'E2026', number: 15 } } },
      orderBy: { turn: { number: 'desc' } },
    });
    expect(m('playerStatistic').findMany.mock.calls[0]![0].where).toEqual({ roundId: 2, playerId: { in: [1, 2, 903, 904, 905, 906, 907, 908, 909, 910, 31] } });
  });

  it('keeps a loss negative', async () => {
    const t = savedTeam();
    m('userteamTurn').findFirst.mockResolvedValue(lastLineup());
    m('playerStatistic').findMany.mockResolvedValue([{ priceChange: D(-0.4) }, { priceChange: D(0.1) }]);
    expect(await change(t.id)).toBe(-0.3);
  });

  it('is null for a team that did not play the previous Round, and while trades are closed', async () => {
    const t = savedTeam();
    m('userteamTurn').findFirst.mockResolvedValue(null);
    expect(await change(t.id)).toBeNull();
    clearMemoryCache();
    settings = settingsRow({ status: 'SUBS_OPEN' });
    m('userteamTurn').findFirst.mockResolvedValue(lastLineup());
    m('playerStatistic').findMany.mockResolvedValue([{ priceChange: D(0.7) }]);
    expect(await change(t.id)).toBeNull();
  });
});

describe('POST /api/userteams/:id/save', () => {
  it('saves a complete new team: bank, joined Round, slots, version, Round base', async () => {
    const t = newTeam();
    const res = await call('POST', `/api/userteams/${t.id}/save`, fullDraft(), 'me');
    expect(res.status).toBe(200);
    expect(await json(res)).toMatchObject({ version: 1, evaluation: { bank: 10, complete: true } });
    const saved = teams.get(t.id)!;
    expect(saved).toMatchObject({ version: 1, joinedRoundId: 3, formation: '2-2-1', captainPlayerId: 1 });
    expect(Number(saved.bank)).toBe(10);
    expect(saved.firstSavedAt).toBeInstanceOf(Date);
    expect(saved.slots).toHaveLength(11);
    expect(saved.slots[0]).toMatchObject({ slot: 1, role: 'STARTER', playerId: 1 });
    expect(saved.slots[0]).not.toHaveProperty('price'); // prices are read from players (Phase 6)
    expect(roundRows.get(`${t.id}:3`)).toMatchObject({ tradesUsed: 0 });
  });

  it('answers with the saved team\'s state, the same as a following GET', async () => {
    const t = newTeam();
    const res = await call('POST', `/api/userteams/${t.id}/save`, fullDraft(), 'me');
    expect(res.status).toBe(200);
    const body = await json<{ version: number; state: { team: { version: number; saved: boolean }; saved: Draft; draft: Draft | null } }>(res);
    expect(body.state.team).toMatchObject({ version: 1, saved: true });
    expect(body.state.saved.captainPlayerId).toBe(1);
    expect(body.state.draft).toBeNull();
    const again = await json(await call('GET', `/api/userteams/${t.id}`, undefined, 'me'));
    expect(body.state).toEqual(again);
  });

  it('still answers a committed save when its new state can\'t be read (state null)', async () => {
    const t = newTeam();
    const ut = m('userteam');
    const findFirst = ut.findFirst.getMockImplementation()!;
    let reads = 0;
    ut.findFirst.mockImplementation(async (args: never) => {
      if (++reads === 2) throw new Error('database blip'); // the re-read after the commit
      return findFirst(args);
    });
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const res = await call('POST', `/api/userteams/${t.id}/save`, fullDraft(), 'me');
      expect(res.status).toBe(200);
      expect(await json(res)).toMatchObject({ version: 1, state: null });
      expect(teams.get(t.id)!.version).toBe(1);
    } finally {
      error.mockRestore();
    }
  });

  it('gives a new team the late-join budget of the Round it joins, not the one it was created in', async () => {
    const t = newTeam({ budget: D(104.5), bank: D(104.5) }); // created when 15 Rounds had been played
    m('round').count.mockResolvedValue(16); // first saved a Round later
    const state = await json<{ team: { budget: number }; evaluation: { bank: number } }>(await call('GET', `/api/userteams/${t.id}`, undefined, 'me'));
    expect(state.team.budget).toBe(104.8);
    expect(state.evaluation.bank).toBe(104.8);
    expect((await call('POST', `/api/userteams/${t.id}/save`, fullDraft(), 'me')).status).toBe(200);
    expect(Number(teams.get(t.id)!.budget)).toBe(104.8);
    expect(Number(teams.get(t.id)!.bank)).toBe(14.8);
  });

  it('answers 409 when the game status changes while saving', async () => {
    const t = savedTeam();
    lockedSettings = settingsRow({ status: 'GAME_LOCKED' });
    const res = await call('POST', `/api/userteams/${t.id}/save`, { ...fullDraft(1), captainPlayerId: 2 }, 'me');
    expect(res.status).toBe(409);
    expect(teams.get(t.id)!.captainPlayerId).toBe(1);
  });

  it('charges the prices it checked, even if a price changes during the save', async () => {
    const t = newTeam();
    const find = m('player').findMany.getMockImplementation()!;
    let reads = 0;
    m('player').findMany.mockImplementation(async (args: never) => {
      reads += 1;
      if (reads > 1) prices.set(1, 12); // an admin edit lands between the check and the write
      return find(args);
    });
    expect((await call('POST', `/api/userteams/${t.id}/save`, fullDraft(), 'me')).status).toBe(200);
    expect(Number(teams.get(t.id)!.bank)).toBe(10); // charged at 10
  });

  it('reads the prices again for a save, whatever the shared copy says', async () => {
    const t = savedTeam({ bank: D(0) });
    const buy5 = { ...fullDraft(1), slots: fullDraft(1).slots.map((s) => (s.slot === 4 ? { ...s, playerId: 5 } : s)) };
    // Sell 4 (7), buy 5 (6): the page and the draft say 1 left.
    const draft = await call('PUT', `/api/userteams/${t.id}/draft`, buy5, 'me');
    expect(await json(draft)).toMatchObject({ evaluation: { bank: 1 } });
    prices.set(5, 7.5); // changed by another server: this one's copy still says 6
    expect(await json(await call('PUT', `/api/userteams/${t.id}/draft`, buy5, 'me'))).toMatchObject({ evaluation: { bank: 1 } });
    const res = await call('POST', `/api/userteams/${t.id}/save`, buy5, 'me');
    expect((await json<{ rules: { code: string }[] }>(res)).rules.map((r) => r.code)).toContain('BANK');
    expect(teams.get(t.id)!.version).toBe(1);
  });

  it('reads the season\'s players once for many openings and changes', async () => {
    const t = savedTeam();
    await Promise.all(Array.from({ length: 5 }, () => call('GET', `/api/userteams/${t.id}`, undefined, 'me')));
    await call('PUT', `/api/userteams/${t.id}/draft`, { ...fullDraft(1), captainPlayerId: 2 }, 'me');
    expect(m('player').findMany).toHaveBeenCalledTimes(1);
  });

  it('refuses an incomplete team', async () => {
    const t = newTeam();
    const d = { ...fullDraft(), captainPlayerId: null };
    const res = await call('POST', `/api/userteams/${t.id}/save`, d, 'me');
    expect(res.status).toBe(400);
    expect(teams.get(t.id)!.version).toBe(0);
  });

  it('answers 409 when the team changed on another device', async () => {
    const t = newTeam();
    // The other device's save lands after this one read the team.
    m('userteam').findFirst.mockImplementationOnce(async () => {
      const read = { ...t, slots: [] };
      t.version += 1;
      return read;
    });
    const res = await call('POST', `/api/userteams/${t.id}/save`, fullDraft(), 'me');
    expect(res.status).toBe(409);
    expect(await json(res)).toEqual({ error: 'Your team changed on another device.' });
  });

  it('answers 409 before the season is set up (no current Round)', async () => {
    settings = settingsRow({ currentRoundId: null, currentRound: null });
    const t = newTeam();
    expect((await call('POST', `/api/userteams/${t.id}/save`, fullDraft(), 'me')).status).toBe(409);
  });

  it('counts trades against the Round base: 4 new players at most', async () => {
    const t = savedTeam();
    const d = fullDraft(1);
    // Sell 3 and 4, buy 5 and 6: 2 trades.
    const two = { ...d, slots: d.slots.map((s) => (s.slot === 3 ? { ...s, playerId: 5 } : s.slot === 4 ? { ...s, playerId: 6 } : s)) };
    const res = await call('POST', `/api/userteams/${t.id}/save`, two, 'me');
    expect(await json(res)).toMatchObject({ evaluation: { tradesUsed: 2, tradesLeft: 2, bank: 14 } });
    // The Round base is the team before this Round's first change.
    expect((roundRows.get(`${t.id}:3`)!.base as { slots: { playerId: number }[] }).slots.map((s) => s.playerId)).toContain(3);

    settings = settingsRow({ tradesPerRound: 1 });
    clearMemoryCache();
    const back = { ...two, baseVersion: 2 };
    const over = await call('POST', `/api/userteams/${t.id}/save`, back, 'me');
    expect(over.status).toBe(400);
    expect((await json<{ rules: { code: string }[] }>(over)).rules.map((r) => r.code)).toContain('TRADES_LIMIT');
  });

  it('gives a new team unlimited trades in the Round it joined', async () => {
    const t = savedTeam({ joinedRoundId: 3 });
    const d = fullDraft(1);
    const five = { ...d, slots: d.slots.map((s) => (s.slot === 3 ? { ...s, playerId: 5 } : s.slot === 4 ? { ...s, playerId: 6 } : s.slot === 8 ? { ...s, playerId: 15 } : s)) };
    settings = settingsRow({ tradesPerRound: 1 });
    const res = await call('POST', `/api/userteams/${t.id}/save`, five, 'me');
    expect(res.status).toBe(200);
    expect(await json(res)).toMatchObject({ evaluation: { tradesUsed: 3, tradesLeft: null } });
  });

  it('refuses trades while substitutions are open, but saves swaps', async () => {
    settings = settingsRow({ status: 'SUBS_OPEN' });
    const t = savedTeam();
    const d = fullDraft(1);
    const sold = { ...d, slots: d.slots.map((s) => (s.slot === 4 ? { ...s, playerId: 5 } : s)) };
    const res = await call('POST', `/api/userteams/${t.id}/save`, sold, 'me');
    expect((await json<{ rules: { code: string }[] }>(res)).rules.map((r) => r.code)).toContain('TRADES_CLOSED');

    const swapped = { ...d, slots: d.slots.map((s) => (s.slot === 2 ? { ...s, role: 'BENCH' as const } : s.slot === 4 ? { ...s, role: 'STARTER' as const } : s)) };
    expect((await call('POST', `/api/userteams/${t.id}/save`, swapped, 'me')).status).toBe(200);
  });

  it('never brings in a player whose club has played this Round, but lets him make room (Turn locked, or tipped off; moved games included)', async () => {
    settings = settingsRow({ status: 'SUBS_OPEN' });
    m('turnGame').findMany.mockResolvedValue([
      { turn: { status: 'LOCKED', lockAt: new Date('2026-12-10T18:00:00Z') }, game: { homeCode: 'BBB', awayCode: 'XXX', tipOffAt: new Date('2026-12-10T18:00:00Z') } },
      { turn: { status: 'UPCOMING', lockAt: new Date(Date.now() + 86_400_000) }, game: { homeCode: 'DDD', awayCode: 'YYY', tipOffAt: new Date(Date.now() - 60_000) } },
    ]);
    const t = savedTeam();
    const d = fullDraft(1);
    const move = (a: number, b: number) => ({ ...d, slots: d.slots.map((s) => (s.slot === a ? { ...s, role: 'BENCH' as const } : s.slot === b ? { ...s, role: 'STARTER' as const } : s)) });
    // Player 4 (DDD) tipped off: can't come in.
    const res2 = await call('POST', `/api/userteams/${t.id}/save`, { ...move(1, 4), captainPlayerId: 4 }, 'me');
    expect((await json<{ rules: { code: string }[] }>(res2)).rules.map((r) => r.code)).toContain('PLAYED_MOVED');
    const state = await json<{ playedPlayerIds: number[] }>(await call('GET', `/api/userteams/${t.id}`, undefined, 'me'));
    expect(state.playedPlayerIds.sort()).toEqual([12, 14, 2, 22, 4].sort());
    // Player 2 (BBB, played) makes room for player 3 (CCC): the 6th man starts, he becomes 6th man.
    const d3 = { ...d, slots: d.slots.map((s) => (s.slot === 2 ? { ...s, role: 'SIXTH' as const } : s.slot === 3 ? { ...s, role: 'STARTER' as const } : s)) };
    expect((await call('POST', `/api/userteams/${t.id}/save`, d3, 'me')).status).toBe(200);
  });

  it('refuses a save when a raised price would take the bank below 0', async () => {
    const t = savedTeam({ bank: D(0) });
    const d = fullDraft(1);
    prices.set(5, 7.5); // sell 4 (7), buy 5 (now 7.5): −0.5
    const res = await call('POST', `/api/userteams/${t.id}/save`, { ...d, slots: d.slots.map((s) => (s.slot === 4 ? { ...s, playerId: 5 } : s)) }, 'me');
    expect((await json<{ rules: { code: string }[] }>(res)).rules.map((r) => r.code)).toContain('BANK');
  });

  it('still saves when Redis fails', async () => {
    const spy = vi.spyOn(kv, 'delete').mockRejectedValue(new Error('down'));
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const t = newTeam();
    expect((await call('POST', `/api/userteams/${t.id}/save`, fullDraft(), 'me')).status).toBe(200);
    spy.mockRestore();
    err.mockRestore();
  });
});

describe('market and player card', () => {
  beforeEach(() => {
    m('elgPlayerGameStat').findMany.mockResolvedValue([]);
    m('elgSeasonRoster').findMany.mockResolvedValue([]);
    m('playerStatistic').findMany.mockResolvedValue([]);
    m('turnGame').findMany.mockResolvedValue([{ turn: { number: 2 }, game: { homeCode: 'AAA', awayCode: 'BBB', home: { code: 'AAA', tvCode: 'TVA' }, away: { code: 'BBB', tvCode: null } } }]);
  });

  it('lists priced active players with the stored popularity and the Round\'s fixtures, without a session', async () => {
    const find = m('player').findMany.getMockImplementation()!;
    m('player').findMany.mockImplementation(async (args: never) => ((await find(args)) as { id: number }[]).map((p) => ({ ...p, pickedPct: p.id === 1 ? 50 : 0 })));
    const res = await call('GET', '/api/public/market');
    expect(res.status).toBe(200);
    const body = await json<{ players: { id: number; pickedPct: number; avgScore: null }[]; fixtures: Record<string, unknown[]> }>(res);
    expect(body.players.find((p) => p.id === 1)).toMatchObject({ pickedPct: 50, avgScore: null, teamCode: 'AAA', teamTag: 'TVA', teamName: 'AAA Club' });
    expect(body.players.find((p) => p.id === 2)).toMatchObject({ teamTag: 'BBB' }); // no TV code: the club's code
    expect(body.fixtures.AAA).toEqual([{ turn: 2, opponentTag: 'BBB', home: true }]);
    expect(body.fixtures.BBB).toEqual([{ turn: 2, opponentTag: 'TVA', home: false }]);
    // Never counted per request: at 150,000 teams that is what made the pop-up slow.
    expect(m('userteamSlot').groupBy).not.toHaveBeenCalled();
    expect(m('userteam').count).not.toHaveBeenCalled();
  });

  it('takes the average base score and games from the database', async () => {
    marketAverages = [{ player_code: 'P1', games: 3, avg_score: 12.4 }];
    const body = await json<{ players: { id: number; avgScore: number | null; games: number }[] }>(await call('GET', '/api/public/market'));
    expect(body.players[0]).toMatchObject({ id: 1, avgScore: 12.4, games: 3 });
    expect(body.players.find((p) => p.id === 2)).toMatchObject({ avgScore: null, games: 0 });
    expect(m('elgPlayerGameStat').findMany).not.toHaveBeenCalled();
    // Games without minutes don't count, as on the Stats page and in the pop-up.
    const sql = (db.$queryRaw as Fn).mock.calls.map((c) => (c[0] as TemplateStringsArray).join('?')).find((q) => q.includes('avg_score'))!;
    expect(sql).toContain('s.time_played > 0');
  });

  it('sends the number a player wears at his club, and none from another club or that isn\'t one', async () => {
    const find = m('player').findMany.getMockImplementation()!;
    const roster = (...rows: [string, string | null][]) => ({ elgPlayer: { name: 'SURNAME, FIRST', rosters: rows.map(([teamCode, dorsal]) => ({ teamCode, dorsal, headshotUrl: null })) } });
    const over: Record<number, object> = {
      1: roster(['BBB', '7'], ['AAA', '0']),
      2: roster(['AAA', '12'], ['BBB', null]),
      3: roster(['CCC', '1234']),
      4: roster(['DDD', null], ['DDD', '00']),
    };
    m('player').findMany.mockImplementation(async (args: never) => ((await find(args)) as { id: number }[]).map((p) => ({ ...p, ...over[p.id] })));
    const body = await json<{ players: { id: number; jerseyNumber?: string }[] }>(await call('GET', '/api/public/market'));
    const shown = (id: number) => body.players.find((p) => p.id === id)!.jerseyNumber;
    expect([shown(1), shown(2), shown(3), shown(4)]).toEqual(['0', undefined, undefined, '00']);
  });

  it('sends the injury report\'s comment of the shown status, not for a status set by hand or for Ready', async () => {
    const find = m('player').findMany.getMockImplementation()!;
    const injuryRows = [{ status: 'UNCERTAIN', comments: 'Did not train' }, { status: 'OUT', comments: 'Out indefinitely (knee)' }];
    const over: Record<number, object> = {
      1: { availabilityStatus: 'OUT', availabilitySource: 'SCRAPER', injuryRows },
      2: { availabilityStatus: 'OUT', availabilitySource: 'ADMIN', injuryRows },
      3: { availabilityStatus: 'READY', availabilitySource: 'SCRAPER', injuryRows },
      4: { availabilityStatus: 'OUT', availabilitySource: 'SCRAPER', injuryRows: [] },
    };
    m('player').findMany.mockImplementation(async (args: never) => ((await find(args)) as { id: number }[]).map((p) => ({ ...p, ...over[p.id] })));
    const body = await json<{ players: { id: number; availabilityNote?: string }[] }>(await call('GET', '/api/public/market'));
    const note = (id: number) => body.players.find((p) => p.id === id)!.availabilityNote;
    expect(note(1)).toBe('Out indefinitely (knee)');
    expect([2, 3, 4].map(note)).toEqual([undefined, undefined, undefined]);
  });

  it('gives a head coach the average of his club\'s results', async () => {
    const result = (homeCode: string, awayCode: string, homeScore: number, awayScore: number, overtimes = 0) => ({ homeCode, awayCode, homeScore, awayScore, overtimes });
    // AAA (coach 31): +25, −5 and, in overtime, +10.
    m('elgGame').findMany.mockResolvedValue([result('AAA', 'BBB', 95, 70), result('CCC', 'AAA', 80, 70), result('AAA', 'CCC', 100, 85, 1)]);
    const body = await json<{ players: { id: number; avgScore: number | null; games: number }[] }>(await call('GET', '/api/public/market'));
    expect(body.players.find((p) => p.id === 31)).toMatchObject({ avgScore: 10, games: 3 });
    expect(body.players.find((p) => p.id === 1)).toMatchObject({ avgScore: null, games: 0 });
    expect(m('elgGame').findMany.mock.calls[0]![0]).toMatchObject({ where: { seasonCode: 'E2026', played: true } });
  });

  it('is cleared when the admin changes the game settings (the Round and its fixtures)', async () => {
    await call('GET', '/api/public/market');
    m('gameSettings').upsert.mockImplementation(async () => settings);
    m('turn').findUnique.mockResolvedValue({ roundId: 3, round: { seasonCode: 'E2026' } });
    const res = await call('PATCH', '/api/game-settings', { status: 'SUBS_OPEN' }, 'admin');
    expect(res.status).toBe(200);
    await call('GET', '/api/public/market');
    expect(m('player').findMany).toHaveBeenCalledTimes(2);
  });

  it('is cached, and an admin edit to a game player clears it', async () => {
    await call('GET', '/api/public/market');
    await call('GET', '/api/public/market');
    expect(m('player').findMany).toHaveBeenCalledTimes(1);
    m('player').findUnique.mockResolvedValue({ availabilityStatus: 'READY' });
    m('player').update.mockResolvedValue({ ...playerRow(GAME_PLAYERS[0]!), initialValue: null, locked: true, elgPlayer: { name: 'X' }, team: { name: 'AAA Club' } });
    expect((await call('PATCH', '/api/game-players/1', { price: 11 }, 'admin')).status).toBe(200);
    await new Promise((resolve) => setTimeout(resolve, 10)); // the cache is cleared when the response finishes
    await call('GET', '/api/public/market');
    expect(m('player').findMany).toHaveBeenCalledTimes(2);
  });

  it('clears the player card with the market', async () => {
    m('player').findFirst.mockResolvedValue({ ...playerRow(GAME_PLAYERS[0]!), initialValue: null });
    m('elgGame').findMany.mockResolvedValue([]);
    await call('GET', '/api/public/players/P1/card');
    await call('GET', '/api/public/players/P1/card');
    expect(m('player').findFirst).toHaveBeenCalledTimes(1);
    const { invalidate } = await import('../src/lib/cache.js');
    await invalidate('market:');
    await call('GET', '/api/public/players/P1/card');
    expect(m('player').findFirst).toHaveBeenCalledTimes(2);
  });

  it('remembers an unknown player code for a minute, so repeated misses don\'t reach the database', async () => {
    m('player').findFirst.mockResolvedValue(null);
    expect((await call('GET', '/api/public/players/P999/card')).status).toBe(404);
    expect((await call('GET', '/api/public/players/P999/card')).status).toBe(404);
    expect(m('player').findFirst).toHaveBeenCalledTimes(1);
  });

  it('answers 409 when an admin deletes a game player who is in a team', async () => {
    m('player').delete.mockRejectedValue(knownError('P2003'));
    const res = await call('DELETE', '/api/game-players/1', undefined, 'admin');
    expect(res.status).toBe(409);
    expect(await json(res)).toMatchObject({ error: expect.stringContaining('inactive') });
  });

  it('answers 404 for a bad or unknown player code', async () => {
    expect((await call('GET', '/api/public/players/bad-code!/card')).status).toBe(404);
    m('player').findFirst.mockResolvedValue(null);
    expect((await call('GET', '/api/public/players/P999/card')).status).toBe(404);
  });

  describe('the player card', () => {
    const club = (code: string) => ({ code, tvCode: code === 'AAA' ? 'TVA' : null, name: `${code} Club`, abbreviatedName: code, crestUrl: null });
    const game = (round: number, homeCode: string, awayCode: string, over: Record<string, unknown> = {}) => ({
      gameCode: `G${round}`, gameday: round, tipOffAt: null, date: new Date(Date.UTC(2026, 9, round)), confirmedDate: true, confirmedTime: true, played: true,
      statsSyncedAt: new Date('2026-12-01'), homeCode, awayCode, homeScore: 80, awayScore: 70, overtimes: 0, home: club(homeCode), away: club(awayCode),
      turnGame: { outcome: 'PLAYED', turn: { number: 1 } }, ...over,
    });
    const line = (round: number, over: Record<string, unknown> = {}) => ({
      gameCode: `G${round}`, teamCode: 'AAA', isHome: true, startFive: true, timePlayed: 1241, points: 10, totalRebounds: 4, assistances: 2, steals: 0, blocksFavour: 0,
      foulsReceived: 0, turnovers: 0, blocksAgainst: 0, foulsCommited: 0, fieldGoalsMade2: 5, fieldGoalsAttempted2: 7, fieldGoalsMade3: 0, fieldGoalsAttempted3: 1,
      freeThrowsMade: 0, freeThrowsAttempted: 1, plusMinus: -7, ...over,
    });
    const show = async (code = 'P1') => json<PlayerCard>(await call('GET', `/api/public/players/${code}/card`));
    beforeEach(() => {
      m('player').findFirst.mockResolvedValue({ ...playerRow(GAME_PLAYERS[0]!), initialValue: D(8.5), pickedPct: 38 });
      m('elgSeasonRoster').findMany.mockResolvedValue([{ teamCode: 'AAA', startDate: new Date('2026-08-01'), endDate: new Date('2027-06-30') }]);
      m('playerStatistic').findMany.mockResolvedValue([{ priceBefore: D(9.8), priceChange: D(0.2), round: { number: 1 } }]);
    });

    it('returns every game newest first with score, prices, gain and picked %', async () => {
      m('elgGame').findMany.mockResolvedValue([game(1, 'AAA', 'BBB'), game(2, 'CCC', 'AAA'), game(3, 'AAA', 'DDD', { played: false, confirmedTime: false })]);
      m('elgPlayerGameStat').findMany.mockResolvedValue([line(1)]);
      const card = await show();
      expect(card.games.map((g) => [g.round, g.dnp])).toEqual([[2, true], [1, false]]);
      // PIR 16 − 2 missed twos − 1 missed three − 1 missed free throw = 12, +10% on the win.
      expect(card.games[1]).toMatchObject({
        home: true, team: { tag: 'TVA' }, opponent: { code: 'BBB', tag: 'BBB' }, teamScore: 80, opponentScore: 70, won: true, turn: 1,
        pir: 12, score: 13.2, seconds: 1241, starter: true, stats: { points: 10, missedShots: 3, missedFreeThrows: 1 }, plusMinus: -7, price: 9.8, priceChange: 0.2,
      });
      expect(card.games[0]).toMatchObject({ home: false, score: 0, pir: null, stats: null, plusMinus: null, seconds: 0, starter: false, price: null, priceChange: null });
      expect(card).toMatchObject({ gain: 1.5, pickedPct: 38, averages: { games: 1, season: 13.2, last5: 13.2, last10: 13.2 } });
      expect(card.next).toEqual([expect.objectContaining({ round: 3, confirmed: false, home: true, opponent: expect.objectContaining({ tag: 'DDD' }) })]);
    });

    it('leaves games he did not play out of the averages (a line without minutes too)', async () => {
      const rounds = [1, 2, 3, 4, 5, 6, 7];
      m('elgGame').findMany.mockResolvedValue(rounds.map((r) => game(r, 'AAA', 'BBB', { homeScore: 60, awayScore: 70 })));
      // On a loss the score is the PIR: 1–6, and no minutes in Round 7.
      m('elgPlayerGameStat').findMany.mockResolvedValue(rounds.map((r) => line(r, { points: r, totalRebounds: 0, assistances: 0, fieldGoalsAttempted2: 5, fieldGoalsAttempted3: 0, freeThrowsAttempted: 0, timePlayed: r === 7 ? 0 : 600 })));
      const card = await show();
      expect(card.games[0]).toMatchObject({ round: 7, dnp: true, score: 0 });
      expect(card.averages).toEqual({ games: 6, season: 3.5, last5: 4, last10: 3.5 });
    });

    it('follows him from club to club, and waits for a box score that is not stored yet', async () => {
      m('elgSeasonRoster').findMany.mockResolvedValue([
        { teamCode: 'BBB', startDate: new Date('2026-08-01'), endDate: new Date('2026-10-03') },
        { teamCode: 'AAA', startDate: new Date('2026-10-03'), endDate: new Date('2027-06-30') },
      ]);
      m('elgGame').findMany.mockResolvedValue([
        game(1, 'AAA', 'CCC'), // before he joined AAA: not his
        { ...game(1, 'BBB', 'DDD'), gameCode: 'G1B' }, // with BBB, didn't play
        game(3, 'BBB', 'CCC'), // after he left BBB: not his
        { ...game(3, 'AAA', 'DDD'), gameCode: 'G3A' },
        game(4, 'AAA', 'EEE', { statsSyncedAt: null }),
      ]);
      m('elgPlayerGameStat').findMany.mockResolvedValue([line(3, { gameCode: 'G3A' })]);
      const card = await show();
      expect(card.games.map((g) => [g.gameCode, g.team.code, g.dnp])).toEqual([['G3A', 'AAA', false], ['G1B', 'BBB', true]]);
    });

    it('scores a head coach on his club\'s results, with picked %', async () => {
      m('player').findFirst.mockResolvedValue({ ...playerRow(GAME_PLAYERS.find((p) => p[0] === 31)!), initialValue: null, pickedPct: 13 });
      m('elgGame').findMany.mockResolvedValue([game(1, 'AAA', 'BBB', { homeScore: 95 }), game(2, 'CCC', 'AAA')]);
      const card = await show('P31');
      expect(card.games.map((g) => [g.round, g.score, g.dnp, g.pir])).toEqual([[2, -5, false, null], [1, 25, false, null]]);
      expect(card).toMatchObject({ gain: null, pickedPct: 13, averages: { games: 2, season: 10 } });
      expect(m('elgPlayerGameStat').findMany).not.toHaveBeenCalled();
    });

    describe('his live game', () => {
      const tipOffAt = new Date(Date.now() - 3600_000);
      const liveGame = (over: Record<string, unknown> = {}) => ({
        gameCode: 'G3', finalAt: null, turn: { number: 1 }, game: game(3, 'AAA', 'DDD', { played: false, homeScore: null, awayScore: null, statsSyncedAt: null, tipOffAt }), ...over,
      });
      beforeEach(() => {
        settings = settingsRow({ status: 'GAME_LOCKED' });
        m('elgGame').findMany.mockResolvedValue([game(1, 'AAA', 'BBB'), liveGame().game]);
        m('elgPlayerGameStat').findMany.mockResolvedValue([line(1)]);
        m('turnGame').findMany.mockResolvedValue([liveGame()]);
        m('elgLiveGame').findFirst.mockResolvedValue({ homeScore: 41, awayScore: 38, overtimes: 0 });
        m('elgLiveStat').findFirst.mockResolvedValue(line(3, { timePlayed: 754 }));
      });

      it('comes with his numbers so far, outside the played games and the averages', async () => {
        const card = await show();
        expect(card.live).toMatchObject({
          gameCode: 'G3', round: 3, turn: 1, date: tipOffAt.toISOString(), home: true, opponent: { tag: 'DDD' }, teamScore: 41, opponentScore: 38, won: true, playing: true, dnp: false,
          pir: 12, score: 13.2, seconds: 754, stats: { points: 10, missedShots: 3 },
        });
        expect(card.games.map((g) => g.round)).toEqual([1]);
        expect(card.averages.games).toBe(1);
        expect(m('turnGame').findMany.mock.calls.at(-1)![0].where).toMatchObject({ turnId: 7, outcome: 'PLAYED', game: { tipOffAt: { lte: expect.any(Date) } } });
      });

      it('has no stats before he comes on, and a DNP only once the game is over', async () => {
        m('elgLiveStat').findFirst.mockResolvedValue(line(3, { timePlayed: 0 }));
        expect((await show()).live).toMatchObject({ playing: true, dnp: false, score: 0, stats: null });
        clearMemoryCache();
        m('turnGame').findMany.mockResolvedValue([liveGame({ finalAt: new Date() })]);
        expect((await show()).live).toMatchObject({ playing: false, dnp: true });
      });

      it('gives a head coach the points of the score so far', async () => {
        m('player').findFirst.mockResolvedValue({ ...playerRow(GAME_PLAYERS.find((p) => p[0] === 31)!), initialValue: null });
        expect((await show('P31')).live).toMatchObject({ playing: true, dnp: false, score: 10, stats: null });
        expect(m('elgLiveStat').findFirst).not.toHaveBeenCalled();
      });

      it('is left out while the Turn is open, before the tip-off, and once its final stats are in', async () => {
        settings = settingsRow();
        expect(await show()).not.toHaveProperty('live');
        clearMemoryCache();
        settings = settingsRow({ status: 'GAME_LOCKED' });
        m('turnGame').findMany.mockResolvedValue([]);
        expect(await show()).not.toHaveProperty('live');
        clearMemoryCache();
        m('turnGame').findMany.mockResolvedValue([liveGame({ finalAt: new Date() })]);
        m('elgGame').findMany.mockResolvedValue([game(3, 'AAA', 'DDD')]);
        expect(await show()).not.toHaveProperty('live');
      });
    });

    it('leaves a postponed game out of the next ones until it has a new date', async () => {
      const postponed = { played: false, turnGame: { outcome: 'POSTPONED', turn: { number: 1 } } };
      const day = 24 * 3600 * 1000;
      m('elgGame').findMany.mockResolvedValue([
        game(1, 'AAA', 'BBB', { ...postponed, date: new Date(Date.now() - 3 * day) }),
        game(2, 'AAA', 'CCC', { ...postponed, date: new Date(Date.now() + 3 * day) }),
      ]);
      expect((await show()).next.map((g) => g.round)).toEqual([2]);
    });

    it('skips cancelled games in the next ones and answers before the first game', async () => {
      m('elgGame').findMany.mockResolvedValue([game(1, 'AAA', 'BBB', { played: false, turnGame: { outcome: 'CANCELLED', turn: { number: 1 } } }), game(2, 'AAA', 'BBB', { played: false, turnGame: null })]);
      const card = await show();
      expect(card.next.map((g) => g.round)).toEqual([2]);
      expect(card).toMatchObject({ games: [], averages: { games: 0, season: null, last5: null, last10: null } });
    });
  });
});

describe('admin Userteams', () => {
  it('is for admins only', async () => {
    expect((await call('GET', '/api/admin-userteams', undefined, 'me')).status).toBe(403);
  });

  it('lists the season\'s userteams with value and joined Round', async () => {
    m('userteam').count.mockResolvedValue(1);
    m('userteam').findMany.mockResolvedValue([
      { id: 9, name: 'Galis Fans', teamNumber: 1, user: { id: 5, name: 'Me', email: 'me@example.com' }, firstSavedAt: new Date(), joinedRound: { number: 16 }, bank: D(1.5), slots: [{ player: { price: D(10) } }, { player: { price: D(88.6) } }], seasonScore: D(312.4), globalRank: 7, rounds: [{ score: D(88.1), rank: 3 }], createdAt: new Date() },
    ]);
    const body = await json<{ items: unknown[]; total: number }>(await call('GET', '/api/admin-userteams?search=galis', undefined, 'admin'));
    expect(body.items).toEqual([expect.objectContaining({ id: 9, complete: true, joinedRound: 16, bank: 1.5, value: 100.1, seasonScore: 312.4, globalRank: 7, roundScore: 88.1, roundRank: 3 })]);
    expect(m('userteam').findMany.mock.calls[0]![0].include.rounds).toEqual({ where: { roundId: 3 }, select: { score: true, rank: true } });
    await call('GET', '/api/admin-userteams?sort=rank', undefined, 'admin');
    expect(m('userteam').findMany.mock.calls[1]![0].orderBy).toEqual([{ globalRank: { sort: 'asc', nulls: 'last' } }, { id: 'asc' }]);
    expect(m('userteam').findMany.mock.calls[0]![0].where.OR).toHaveLength(3);
  });
});

// ---------------------------------------------------------------------------
// Phase 6
// ---------------------------------------------------------------------------

describe('Phase 6: no team writes from the lock', () => {
  // Creates are limited to 10 an hour per IP; these come from their own address (trusted from loopback).
  const elsewhere = { 'X-Forwarded-For': '203.0.113.6' };
  const past = () => ({ id: 7, number: 1, lockAt: new Date(Date.now() - 1000), roundId: 3 });

  it.each(['GAME_LOCKED', 'CHECK_LIVE_SCORES', 'SUBS_OPEN'])('creates a team only while trades are open (%s → 409)', async (status) => {
    settings = settingsRow({ status });
    const res = await call('POST', '/api/userteams', { name: 'Late Fans', favouriteTeamCode: 'AAA' }, 'me', elsewhere);
    expect(res.status).toBe(409);
    expect(await json(res)).toMatchObject({ error: 'You can create a team when trades open.' });
    expect(teams.size).toBe(0);
  });

  it('refuses a create from the lock second, before the ticker has written the lock', async () => {
    settings = settingsRow({ currentTurn: past() });
    expect((await call('POST', '/api/userteams', { name: 'Late Fans', favouriteTeamCode: 'AAA' }, 'me', elsewhere)).status).toBe(409);
  });

  it.each(['GAME_LOCKED', 'CHECK_LIVE_SCORES'])('refuses rename, delete, drafts and saves in %s', async (status) => {
    settings = settingsRow({ status });
    const fresh = newTeam();
    const saved = savedTeam({ name: 'Kept', nameKey: 'kept' });
    expect((await call('PATCH', `/api/userteams/${saved.id}`, { name: 'Renamed' }, 'me')).status).toBe(409);
    expect((await call('DELETE', `/api/userteams/${fresh.id}`, { confirm: fresh.name }, 'me')).status).toBe(409);
    expect((await call('PUT', `/api/userteams/${saved.id}/draft`, { ...fullDraft(1), captainPlayerId: 2 }, 'me')).status).toBe(409);
    // Refused by the rules (400, team locked) or the status check (409): never saved.
    expect([400, 409]).toContain((await call('POST', `/api/userteams/${saved.id}/save`, { ...fullDraft(1), captainPlayerId: 2 }, 'me')).status);
    expect(teams.get(saved.id)).toMatchObject({ name: 'Kept', captainPlayerId: 1 });
    expect(teams.get(fresh.id)!.deactivatedAt).toBeNull();
  });

  it('refuses a save whose transaction finds the lock time reached', async () => {
    const t = savedTeam();
    lockedSettings = settingsRow({ currentTurn: past() });
    const res = await call('POST', `/api/userteams/${t.id}/save`, { ...fullDraft(1), captainPlayerId: 2 }, 'me');
    expect(res.status).toBe(409);
    expect(teams.get(t.id)!.captainPlayerId).toBe(1);
  });

  it('reports the effective status to the builder', async () => {
    settings = settingsRow({ currentTurn: past() });
    const t = savedTeam();
    expect(await json(await call('GET', `/api/userteams/${t.id}`, undefined, 'me'))).toMatchObject({ status: 'GAME_LOCKED' });
  });
});

const lineup = () => {
  const d = fullDraft(1);
  return { slots: d.slots.map((s) => ({ slot: s.slot, position: s.position, role: s.role, playerId: s.playerId })), captainPlayerId: 1, formation: '2-2-1', bank: 10 };
};

// Turn 1 completed (player 1, the captain: base 19.8), Turn 2 live: AAA–BBB on (AAA leads 50–40, player 1 has 10
// points), CCC–DDD already final with no lines. Players 3, 4, 13, 14 (CCC/DDD) are DNP; AAA/BBB players without
// minutes have 0 so far.
function liveTurnTwo() {
  m('turn').findUnique.mockImplementation(async ({ where }: { where: { id: number } }) =>
    where.id === 7 ? { status: 'COMPLETED', round: { seasonCode: 'E2026' } } : { status: 'LOCKED', round: { seasonCode: 'E2026' } },
  );
  m('playerPerformance').findMany.mockImplementation(async ({ where }: { where: { turnId: number } }) =>
    where.turnId === 7 ? [{ playerId: 1, baseScore: D(19.8), dnp: false, outcome: 'PLAYED' }] : [],
  );
  m('turnGame').findMany.mockResolvedValue([
    { gameCode: 'E2026_1', finalAt: null, game: { homeCode: 'AAA', awayCode: 'BBB' } },
    { gameCode: 'E2026_2', finalAt: new Date(), game: { homeCode: 'CCC', awayCode: 'DDD' } },
  ]);
  const zero = { points: 0, total_rebounds: 0, assistances: 0, steals: 0, blocks_favour: 0, fouls_received: 0, turnovers: 0, blocks_against: 0, fouls_commited: 0, field_goals_made_2: 0, field_goals_attempted_2: 0, field_goals_made_3: 0, field_goals_attempted_3: 0, free_throws_made: 0, free_throws_attempted: 0 };
  db.$queryRaw = vi.fn(async (sql: TemplateStringsArray) => {
    const text = sql.join('?');
    if (text.includes('elg_live_games')) return [{ game_code: 'E2026_1', home_score: 50, away_score: 40, overtimes: 0 }, { game_code: 'E2026_2', home_score: 70, away_score: 60, overtimes: 0 }];
    if (text.includes('elg_live_stats')) return [{ ...zero, game_code: 'E2026_1', player_code: 'P1', is_home: true, time_played: 600, points: 10 }];
    return [];
  });
  m('userteamTurn').findMany.mockImplementation(async ({ where }: { where: { turnId?: number } }) =>
    where.turnId === 8 ? [...teams.values()].map((t) => ({ userteamId: t.id, ...lineupColumns(lineup()) })) : [{ ...lineupColumns(lineup()), turn: { id: 7, number: 1 } }],
  );
}

describe('Phase 6: scores and ranks', () => {
  it('lists my teams with season score, global rank and the current Round\'s score and rank', async () => {
    savedTeam({ seasonScore: D(312.4), globalRank: 7 });
    m('userteam').findMany.mockImplementationOnce(async () =>
      [...teams.values()].map((t) => ({ ...t, slots: [], rounds: [{ roundId: 3, score: D(88.1), rank: 3, final: false, round: { number: 16 } }] })),
    );
    const body = await json<{ items: Record<string, unknown>[] }>(await call('GET', '/api/userteams', undefined, 'me'));
    expect(body.items[0]).toMatchObject({ seasonScore: 312.4, globalRank: 7, roundScore: 88.1, roundRank: 3 });
    expect(body.items[0]!.latestRound).toEqual({ number: 16, points: 88.1, rank: 3, live: false, final: false });
  });

  it('lists the last Round played as the latest one while the current Round has no points', async () => {
    savedTeam();
    m('userteam').findMany.mockImplementationOnce(async () =>
      [...teams.values()].map((t) => ({ ...t, slots: [], rounds: [{ roundId: 2, score: D(88.1), rank: 3, final: true, round: { number: 15 } }] })),
    );
    const body = await json<{ items: Record<string, unknown>[] }>(await call('GET', '/api/userteams', undefined, 'me'));
    expect(body.items[0]).toMatchObject({ roundScore: null, roundRank: null, latestRound: { number: 15, points: 88.1, rank: 3, live: false, final: true } });
    expect(m('userteam').findMany.mock.calls.at(-1)![0].include.rounds).toMatchObject({ where: { score: { not: null } }, orderBy: { round: { number: 'desc' } }, take: 2 });
  });

  it('GET /:id/scores: completed Turn points per player, Round and season totals', async () => {
    const t = savedTeam({ seasonScore: D(150), globalRank: 2 });
    m('turn').findMany.mockResolvedValue([
      { id: 7, number: 1, status: 'COMPLETED', userteamTurns: [{ ...lineupColumns(lineup()), score: D(49.6) }] },
      { id: 8, number: 2, status: 'UPCOMING', userteamTurns: [] },
    ]);
    m('turn').findUnique.mockResolvedValue({ status: 'COMPLETED', round: { seasonCode: 'E2026' } });
    m('playerPerformance').findMany.mockResolvedValue([
      { playerId: 1, baseScore: D(19.8), dnp: false, outcome: 'PLAYED' },
      { playerId: 4, baseScore: D(20), dnp: false, outcome: 'PLAYED' },
      { playerId: 13, baseScore: D(0), dnp: true, outcome: 'PLAYED' },
    ]);
    roundRows.set(`${t.id}:3`, { score: D(49.6), rank: 4, final: false });
    const body = await json<Record<string, unknown> & { current: { slots: { slot: number; points: number | null; dnp: boolean }[] } }>(
      await call('GET', `/api/userteams/${t.id}/scores`, undefined, 'me'),
    );
    expect(body).toMatchObject({
      round: { number: 16 },
      turns: [{ number: 1, status: 'COMPLETED', live: false, score: 49.6 }, { number: 2, status: 'UPCOMING', score: null }],
      current: { turnNumber: 1, live: false, total: 49.6, captainPlayerId: 1 },
      roundScore: 49.6,
      roundRank: 4,
      final: false,
      seasonScore: 150,
      globalRank: 2,
    });
    const bySlot = new Map(body.current.slots.map((s) => [s.slot, s]));
    expect(bySlot.get(1)).toMatchObject({ points: 39.6 }); // captain ×2
    expect(bySlot.get(4)).toMatchObject({ points: 10 }); // bench ×0.5
    expect(bySlot.get(7)).toMatchObject({ points: 0, dnp: true });
    expect(bySlot.get(9)).toMatchObject({ points: null, earlier: null, roundPoints: null }); // no game yet
    expect(bySlot.get(1)).toMatchObject({ roundPoints: 39.6, roundDnp: false });
  });

  describe('completed Rounds', () => {
    const LIST = [
      { score: D(88.1), rank: 3, round: { number: 15 } },
      { score: D(70), rank: null, round: { number: 14 } },
    ];
    const played = [{ number: 15, points: 88.1, rank: 3 }, { number: 14, points: 70, rank: null }];

    /** Round 15 (id 2): player 1, the captain at the last lock, played in Turn 1; player 4, on the bench, in Turn 2. */
    function roundFifteen() {
      m('userteamRound').findMany.mockResolvedValue(LIST);
      m('userteamRound').findFirst.mockResolvedValue({ roundId: 2, score: D(88.1), rank: 3, tradesUsed: 2, round: { number: 15, name: 'Round 15' } });
      const turns = [{ id: 5, number: 1 }, { id: 6, number: 2 }];
      m('turn').findMany.mockResolvedValue(turns.map((t) => ({ ...t, userteamTurns: [lineupColumns(t.number === 2 ? lineup() : { ...lineup(), captainPlayerId: 2 })] })));
      m('turn').findUnique.mockResolvedValue({ status: 'COMPLETED', round: { seasonCode: 'E2026' } });
      m('userteamTurn').findMany.mockResolvedValue([{ turn: { id: 5, number: 1 } }]);
      m('playerPerformance').findMany.mockImplementation(async ({ where }: { where: { turnId: number } }) =>
        where.turnId === 5 ? [{ playerId: 1, baseScore: D(19.8), dnp: false, outcome: 'PLAYED' }] : [{ playerId: 4, baseScore: D(20), dnp: false, outcome: 'PLAYED' }],
      );
      m('playerStatistic').findMany.mockResolvedValue([{ priceChange: D(0.7) }, { priceChange: D(-0.9) }]);
    }

    it('come with the team, newest first', async () => {
      const t = savedTeam();
      m('userteamRound').findMany.mockResolvedValue(LIST);
      expect((await json<{ playedRounds: unknown }>(await call('GET', `/api/userteams/${t.id}`, undefined, 'me'))).playedRounds).toEqual(played);
      expect(m('userteamRound').findMany.mock.calls[0]![0]).toMatchObject({
        where: { userteamId: t.id, final: true, score: { not: null }, round: { seasonCode: 'E2026' } },
        orderBy: { round: { number: 'desc' } },
      });
    });

    it('GET /:id/rounds/:number: the lineup at the last lock with the points of all its Turns', async () => {
      const t = savedTeam({ joinedRoundId: 1 });
      roundFifteen();
      const body = await json<TeamRound>(await call('GET', `/api/userteams/${t.id}/rounds/15`, undefined, 'me'));
      expect(body).toMatchObject({
        team: { id: t.id },
        round: { number: 15, name: 'Round 15' },
        currentRound: 16,
        points: 88.1,
        rank: 3,
        tradesUsed: 2,
        creditsChange: -0.2,
        captainPlayerId: 1,
        playedRounds: played,
      });
      expect(m('userteamRound').findFirst.mock.calls[0]![0]).toMatchObject({ where: { userteamId: t.id, final: true, round: { seasonCode: 'E2026', number: 15 } } });
      const bySlot = new Map(body.slots.map((s) => [s.slot, s]));
      expect(body.slots).toHaveLength(11);
      expect(bySlot.get(1)).toMatchObject({ points: null, roundPoints: 39.6 }); // his Turn 1 points, doubled by the last captaincy
      expect(bySlot.get(4)).toMatchObject({ points: 10, roundPoints: 10 }); // bench ×0.5
      expect(bySlot.get(9)).toMatchObject({ roundPoints: null }); // no game
    });

    it('GET /:id/rounds/:number: in the Round the team joined all 11 were bought', async () => {
      const t = savedTeam({ joinedRoundId: 2 });
      roundFifteen();
      expect((await json<TeamRound>(await call('GET', `/api/userteams/${t.id}/rounds/15`, undefined, 'me'))).tradesUsed).toBe(11);
    });

    it.each(['17', '0', 'abc'])('answers 404 for a Round the team has not completed (%s)', async (number) => {
      const t = savedTeam();
      m('userteamRound').findFirst.mockResolvedValue(null);
      expect((await call('GET', `/api/userteams/${t.id}/rounds/${number}`, undefined, 'me')).status).toBe(404);
    });

    it('needs a signed-in player', async () => {
      expect((await call('GET', '/api/userteams/1/rounds/15')).status).toBe(401);
    });
  });

  it('GET /:id/scores during Turn 2: Turn 1 players keep their Round points; DNP only once a game is final', async () => {
    const t = savedTeam();
    liveTurnTwo();
    m('turn').findMany.mockResolvedValue([
      { id: 7, number: 1, status: 'COMPLETED', userteamTurns: [{ ...lineupColumns(lineup()), score: D(39.6) }] },
      { id: 8, number: 2, status: 'LOCKED', userteamTurns: [{ ...lineupColumns(lineup()), score: null }] },
    ]);
    roundRows.set(`${t.id}:3`, { score: D(39.6), rank: 1, final: false });
    const body = await json<{ current: { total: number; slots: Record<string, unknown>[] }; roundScore: number; seasonScore: number }>(await call('GET', `/api/userteams/${t.id}/scores`, undefined, 'me'));
    const bySlot = new Map(body.current.slots.map((x) => [x.slot as number, x]));
    // Player 1, captain: 10 live, AAA leading → 11 base, ×2 = 22 this Turn; 39.6 in Turn 1.
    expect(bySlot.get(1)).toMatchObject({ points: 22, earlier: { turns: [1], points: 39.6, dnp: false }, roundPoints: 61.6, roundDnp: false });
    // Player 2 (BBB): his game is on, no minutes yet → 0 so far, not DNP.
    expect(bySlot.get(2)).toMatchObject({ points: 0, dnp: false, earlier: null, roundPoints: 0, roundDnp: false });
    // Player 3 (CCC): his game is final, no line → DNP.
    expect(bySlot.get(3)).toMatchObject({ points: 0, dnp: true, roundPoints: 0, roundDnp: true });
    // The coach of AAA, up 10: +10.
    expect(bySlot.get(11)).toMatchObject({ points: 10 });
    // Playing now: AAA–BBB is on, CCC's game is final.
    expect([1, 2, 3, 11].map((n) => bySlot.get(n)!.playing)).toEqual([true, true, false, true]);
    expect(body.current.total).toBe(32);
    expect(body.roundScore).toBe(71.6);
    // The mock team has 0 stored season points: the total moves by the live Turn's 32.
    expect(body.seasonScore).toBe(32);
  });

  it('GET /:id/scores live: a player has 0 from the tip-off of his own game, and nothing before it', async () => {
    const t = savedTeam();
    liveTurnTwo();
    m('turn').findMany.mockResolvedValue([{ id: 8, number: 2, status: 'LOCKED', userteamTurns: [{ ...lineupColumns(lineup()), score: null }] }]);
    // AAA–BBB tipped off a minute ago and has no live snapshot yet; CCC–DDD starts in an hour.
    m('turnGame').findMany.mockResolvedValue([
      { gameCode: 'E2026_1', finalAt: null, game: { homeCode: 'AAA', awayCode: 'BBB', tipOffAt: new Date(Date.now() - 60_000) } },
      { gameCode: 'E2026_2', finalAt: null, game: { homeCode: 'CCC', awayCode: 'DDD', tipOffAt: new Date(Date.now() + 3_600_000) } },
    ]);
    db.$queryRaw = vi.fn(async () => []);
    const body = await json<{ current: { total: number | null; slots: Record<string, unknown>[] } }>(await call('GET', `/api/userteams/${t.id}/scores`, undefined, 'me'));
    const bySlot = new Map(body.current.slots.map((x) => [x.slot as number, x]));
    expect(bySlot.get(2)).toMatchObject({ points: 0, dnp: false, roundPoints: 0, roundDnp: false });
    expect(bySlot.get(11)).toMatchObject({ points: 0 }); // the AAA coach: no score yet
    expect(bySlot.get(3)).toMatchObject({ points: null, roundPoints: null });
    // Playing now from the tip-off, before the first live snapshot.
    expect([2, 3, 11].map((n) => bySlot.get(n)!.playing)).toEqual([true, false, true]);
    expect(body.current.total).toBe(0);
  });

  it('GET /:id/scores: a player benched after Turn 1 counts half of his Turn 1 points', async () => {
    const t = savedTeam();
    liveTurnTwo();
    const benched = lineup();
    benched.captainPlayerId = 2;
    benched.slots = benched.slots.map((s) => (s.playerId === 1 ? { ...s, role: 'BENCH' as const } : s.playerId === 4 ? { ...s, role: 'STARTER' as const } : s));
    m('turn').findMany.mockResolvedValue([
      { id: 7, number: 1, status: 'COMPLETED', userteamTurns: [{ ...lineupColumns(lineup()), score: D(9.9) }] },
      { id: 8, number: 2, status: 'LOCKED', userteamTurns: [{ ...lineupColumns(benched), score: null }] },
    ]);
    const body = await json<{ current: { slots: Record<string, unknown>[] } }>(await call('GET', `/api/userteams/${t.id}/scores`, undefined, 'me'));
    expect(body.current.slots.find((x) => x.slot === 1)).toMatchObject({ earlier: { turns: [1], base: 19.8, points: 9.9 } });
  });

  it('GET /:id/scores live: a club with two games in the Turn scores both', async () => {
    const t = savedTeam();
    liveTurnTwo();
    m('turn').findMany.mockResolvedValue([{ id: 8, number: 2, status: 'LOCKED', userteamTurns: [{ ...lineupColumns(lineup()), score: null }] }]);
    // A moved game: AAA also plays at EEE in this Turn, and trails 40–50; player 1 has 5 points there.
    m('turnGame').findMany.mockResolvedValue([
      { gameCode: 'E2026_1', finalAt: null, game: { homeCode: 'AAA', awayCode: 'BBB' } },
      { gameCode: 'E2026_3', finalAt: null, game: { homeCode: 'EEE', awayCode: 'AAA' } },
    ]);
    const earlier = (db.$queryRaw as Fn).getMockImplementation()! as (...args: unknown[]) => Promise<unknown>;
    db.$queryRaw = vi.fn(async (sql: TemplateStringsArray, ...rest: unknown[]) => {
      const rows = (await earlier(sql, ...rest)) as Record<string, unknown>[];
      const text = sql.join('?');
      if (text.includes('elg_live_games')) return [...rows, { game_code: 'E2026_3', home_score: 50, away_score: 40, overtimes: 0 }];
      if (text.includes('elg_live_stats')) return [...rows, { ...rows[0], game_code: 'E2026_3', is_home: false, time_played: 400, points: 5 }];
      return rows;
    });
    const body = await json<{ current: { slots: Record<string, unknown>[] } }>(await call('GET', `/api/userteams/${t.id}/scores`, undefined, 'me'));
    const bySlot = new Map(body.current.slots.map((x) => [x.slot as number, x]));
    // Player 1, captain: 11 (leading at home) + 5 (trailing away) = 16, ×2.
    expect(bySlot.get(1)).toMatchObject({ base: 16, points: 32 });
    // The AAA coach: +10 (up 10) and −5 (down 10).
    expect(bySlot.get(11)).toMatchObject({ points: 5 });
  });

  it('lists my teams with the live Turn added to the Round score and the season total (home card)', async () => {
    const t = savedTeam({ seasonScore: D(39.6) });
    liveTurnTwo();
    settings = settingsRow({ currentTurnId: 8, currentTurn: { id: 8, number: 2, lockAt: new Date(Date.now() - 60_000), roundId: 3 } });
    m('userteam').findMany.mockImplementationOnce(async () => [{ ...teams.get(t.id)!, slots: [], rounds: [{ roundId: 3, score: D(39.6), rank: 1, final: false, round: { number: 16 } }] }]);
    const body = await json<{ items: Record<string, unknown>[] }>(await call('GET', '/api/userteams', undefined, 'me'));
    expect(body.items[0]).toMatchObject({ seasonScore: 71.6, roundScore: 71.6, roundRank: 1, latestRound: { number: 16, points: 71.6, rank: null, live: true, final: false } });
  });

  it('gives the ranks of the Round before, for the change shown with the ranks', async () => {
    savedTeam({ seasonScore: D(312.4), globalRank: 7 });
    const row = (roundId: number, number: number, score: number, rank: number) => ({ roundId, score: D(score), rank, final: true, round: { number } });
    const first = async (rounds: unknown[]) => {
      m('userteam').findMany.mockImplementationOnce(async () => [...teams.values()].map((t) => ({ ...t, slots: [], rounds })));
      return (await json<UserteamList>(await call('GET', '/api/userteams', undefined, 'me'))).items[0]!;
    };
    // 312.4 less this Round's 88.1: the season total at the end of Round 15.
    db.$queryRaw = vi.fn(async () => [{ total: 2250, rank: 1 }, { total: 2243, rank: 41 }]);
    expect(await first([row(3, 16, 88.1, 3), row(2, 15, 60, 1200)])).toMatchObject({ globalRank: 7, globalRankBefore: 41, latestRound: { rank: 3, rankBefore: 1200 } });
    // The same for every team until the ranks change: not asked again.
    await first([row(3, 16, 88.1, 3), row(2, 15, 60, 1200)]);
    expect(db.$queryRaw).toHaveBeenCalledTimes(1);

    // Round 1, or no points in the Round just before: nothing to compare with.
    for (const rounds of [[row(1, 1, 312.4, 3)], [row(3, 16, 88.1, 3), row(1, 14, 60, 1200)]]) {
      const item = await first(rounds);
      expect(item.globalRankBefore).toBeUndefined();
      expect(item.latestRound!.rankBefore).toBeUndefined();
    }
  });

  it('GET /:id/overview adds the live Turn to the Round, without a rank, and to the season total', async () => {
    const t = savedTeam({ globalRank: 1, seasonScore: D(39.6) });
    liveTurnTwo();
    settings = settingsRow({ currentTurnId: 8, currentTurn: { id: 8, number: 2, lockAt: new Date(Date.now() - 60_000), roundId: 3 } });
    m('userteamRound').findMany.mockResolvedValue([{ roundId: 3, score: D(39.6), rank: 9, final: false, round: { number: 16 } }]);
    const round = async () => (await json<TeamOverview>(await call('GET', `/api/userteams/${t.id}/overview`, undefined, 'me'))).round;
    expect(await round()).toEqual({ number: 16, points: 71.6, rank: null, live: true, final: false });
    // In the Round's first Turn the stored row is the last Round's: its points don't count here.
    m('userteamRound').findMany.mockResolvedValue([{ roundId: 2, score: D(88.1), rank: 3, final: true, round: { number: 15 } }]);
    expect(await round()).toMatchObject({ number: 16, points: 32, live: true });
    expect((await json<TeamOverview>(await call('GET', `/api/userteams/${t.id}/overview`, undefined, 'me'))).seasonScore).toBe(71.6);
  });

  it('GET /:id/scores is for my own teams only', async () => {
    const t = savedTeam({ userId: OTHER.id });
    expect((await call('GET', `/api/userteams/${t.id}/scores`, undefined, 'me')).status).toBe(404);
  });

  it('GET /:id/scores before the Round\'s first lock has no lineup', async () => {
    const t = savedTeam();
    m('turn').findMany.mockResolvedValue([{ id: 7, number: 1, status: 'UPCOMING', userteamTurns: [] }]);
    expect(await json(await call('GET', `/api/userteams/${t.id}/scores`, undefined, 'me'))).toMatchObject({ current: null, roundScore: null });
  });
});

describe('Phase 6: viewing another team', () => {
  const snapshotRow = (status: string) => ({
    ...lineupColumns({ slots: [{ slot: 1, role: 'STARTER', playerId: 1 }, { slot: 2, role: 'STARTER', playerId: 2 }], captainPlayerId: 2 }),
    score: status === 'COMPLETED' ? D(30) : null,
    turn: { id: 7, number: 1, status, round: { id: 3, number: 16, name: 'Round 16' } },
  });
  beforeEach(() => {
    m('userteam').findFirst.mockImplementation(async ({ where }: { where: { id: number } }) =>
      where.id === 9
        ? { id: 9, name: 'Their Team', seasonCode: 'E2026', seasonScore: D(80), globalRank: 12, user: { firstName: 'Theo', lastName: 'Papaloukas', name: 'theo' }, favouriteTeam: { code: 'AAA', crestUrl: 'https://evil.example.com/x.png' } }
        : null,
    );
  });

  it('needs a session', async () => {
    expect((await call('GET', '/api/userteam-views/9')).status).toBe(401);
  });

  it('shows the lineup at the latest lock with scores, the owner\'s full name, no account data', async () => {
    m('userteamTurn').findFirst.mockResolvedValue(snapshotRow('COMPLETED'));
    m('turn').findUnique.mockResolvedValue({ status: 'COMPLETED', round: { seasonCode: 'E2026' } });
    m('playerPerformance').findMany.mockResolvedValue([{ playerId: 1, baseScore: D(10), dnp: false, outcome: 'PLAYED' }, { playerId: 2, baseScore: D(10), dnp: false, outcome: 'PLAYED' }]);
    const body = await json<Record<string, unknown> & { slots: { player: { id: number } | null; points: number }[] }>(await call('GET', '/api/userteam-views/9', undefined, 'other'));
    expect(body).toMatchObject({
      team: { id: 9, name: 'Their Team', ownerName: 'Theo Papaloukas', crestUrl: null, seasonScore: 80, globalRank: 12 },
      turn: { roundNumber: 16, number: 1, live: false },
      captainPlayerId: 2,
      turnScore: 30,
    });
    expect(body.slots).toHaveLength(11);
    expect(body.slots.slice(0, 2).map((s) => [s.player?.id, s.points])).toEqual([[1, 10], [2, 20]]);
    expect(JSON.stringify(body)).not.toMatch(/email|userId/);
    // Only locked or completed Turns: the team's unlocked changes never show.
    expect(m('userteamTurn').findFirst.mock.calls[0]![0].where).toMatchObject({ userteamId: 9, turn: { status: { in: ['LOCKED', 'COMPLETED'] } } });
    expect(m('userteamSlot').findMany).not.toHaveBeenCalled();
  });

  it('adds the live Turn to the other team\'s season total', async () => {
    m('userteamTurn').findFirst.mockResolvedValue({ ...snapshotRow('LOCKED'), turn: { id: 8, number: 2, status: 'LOCKED', round: { id: 3, number: 16, name: 'Round 16' } } });
    liveTurnTwo();
    const body = await json<{ team: { seasonScore: number }; turnScore: number }>(await call('GET', '/api/userteam-views/9', undefined, 'other'));
    // Player 1: 11 so far; player 2, the captain, has 0.
    expect(body).toMatchObject({ turnScore: 11, team: { seasonScore: 91 } });
  });

  it('shows an empty court before the team\'s first lock, and 404 for a team never saved', async () => {
    m('userteamTurn').findFirst.mockResolvedValue(null);
    expect(await json(await call('GET', '/api/userteam-views/9', undefined, 'me'))).toMatchObject({ turn: null, slots: [] });
    expect((await call('GET', '/api/userteam-views/10', undefined, 'me')).status).toBe(404);
    // A team that was never saved opens too: it has no locked lineup to show.
    expect(m('userteam').findFirst.mock.calls.at(-1)![0].where).toEqual({ id: 10, deactivatedAt: null });
  });
});

describe('Phase 6: hot badge', () => {
  beforeEach(() => {
    m('elgPlayerGameStat').findMany.mockResolvedValue([]);
  });

  it('marks players the hot query returns, in the market and the builder', async () => {
    hotRows = [{ player_id: 1 }];
    const market = await json<{ players: { id: number; hot: boolean }[] }>(await call('GET', '/api/public/market'));
    expect(market.players.find((p) => p.id === 1)?.hot).toBe(true);
    expect(market.players.find((p) => p.id === 2)?.hot).toBe(false);
    const t = savedTeam();
    const state = await json<{ players: { id: number; hot: boolean }[] }>(await call('GET', `/api/userteams/${t.id}`, undefined, 'me'));
    expect(state.players.find((p) => p.id === 1)?.hot).toBe(true);
  });

  it('asks for 3 completed Rounds in a row above the player\'s own price', async () => {
    await call('GET', '/api/public/market');
    const sql = (db.$queryRaw as Fn).mock.calls.map((c) => (c[0] as TemplateStringsArray).join('?')).find((q) => q.includes('players_statistics'))!;
    expect(sql).toMatch(/status = 'COMPLETED'/);
    expect(sql).toMatch(/LIMIT 3/);
    expect(sql).toMatch(/round_score > ps\.price_before/);
    expect(sql).toMatch(/count\(\*\) = 3/);
  });
});
