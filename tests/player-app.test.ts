// Phase 4 routes against a fake Prisma client (vi.mock of src/db.js): the public shell data (game state, home,
// news, prizes, rules), the contact form (validation, honeypot, session name/email, limiter) and the admin
// Messages and Rules routes. No database, no network.
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { turnScores } from '../src/engine/live-scores.js';
import { Prisma } from '../src/generated/prisma/client.js';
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
  delete: vi.fn(),
  aggregate: vi.fn(),
  upsert: vi.fn(),
});
// $queryRaw answers the simulation check (src/game/sim-view.ts): none in progress.
const db = vi.hoisted(() => ({ $queryRaw: async () => [] }) as unknown as Record<string, ReturnType<typeof model>> & { $transaction?: Fn });
vi.mock('../src/db.js', () => ({ prisma: db }));
// The live scores themselves are tested in userteams.test.ts.
vi.mock('../src/engine/live-scores.js', async (original) => ({ ...(await original<typeof import('../src/engine/live-scores.js')>()), turnScores: vi.fn() }));

const ADMIN = { id: 1, name: 'Admin', email: 'admin@example.com', role: 'ADMIN', status: 'ACTIVE', emailVerifiedAt: new Date('2026-01-01') };
const PLAYER = { id: 5, name: 'Nikos Galis', email: 'nikos@example.com', role: 'USER', status: 'ACTIVE', emailVerifiedAt: new Date('2026-01-01') };
const TOKEN = 'a'.repeat(43);
let server: Server;
let base: string;
let adminCookie: string;
let playerCookie: string;

beforeAll(async () => {
  process.env.JWT_SECRET ??= 'test-secret-for-vitest-only-0123456789abcdef';
  process.env.DATABASE_URL ??= 'postgresql://unused:unused@127.0.0.1:1/unused';
  const tokens = await import('../src/auth/tokens.js');
  adminCookie = `access_token=${tokens.signAccessToken(ADMIN)}`;
  playerCookie = `access_token=${tokens.signAccessToken(PLAYER)}`;
  const { createApp } = await import('../src/create-app.js');
  server = createApp({ frontend: stubFrontend }).listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

// Tomorrow, whole seconds: the server treats an open status as locked once the real clock passes the lock time.
const LOCK_AT = new Date(Math.floor(Date.now() / 1000) * 1000 + 86_400_000);
const settingsRow = (over: Record<string, unknown> = {}) => ({
  id: 1,
  competition: 'E',
  seasonCode: 'E2026',
  currentRoundId: 3,
  currentTurnId: 7,
  status: 'TRADES_OPEN',
  statusChangedAt: new Date('2026-12-10T10:00:00Z'),
  tradesPerRound: 5,
  maxPerClub: 3,
  budget: new Prisma.Decimal(100),
  lateJoinPerRound: new Prisma.Decimal(0.3),
  sponsorText: 'Hoops Bank',
  sponsorUrl: 'https://hoops.example.com',
  injuryScraperEnabled: false,
  injuryScraperMinutes: 60,
  updatedBy: 1,
  createdAt: new Date(),
  updatedAt: new Date(),
  currentRound: { id: 3, number: 16, name: 'Round 16' },
  currentTurn: { id: 7, number: 1, lockAt: LOCK_AT, roundId: 3 },
  ...over,
});
/** Only OLY has a TV code of its own here ("TVO"); the others fall back to the club's code. */
const tv = (code: string) => (code === 'OLY' ? 'TVO' : null);
const team = (code: string) => ({ code, tvCode: tv(code), name: `${code} Club`, abbreviatedName: code, crestUrl: `https://media-cdn.cortextech.io/${code}.png` });
const stat = (over: Record<string, unknown>) => ({
  gameCode: 'E2026_150',
  playerCode: 'P1',
  teamCode: 'OLY',
  isHome: true,
  points: 10,
  totalRebounds: 5,
  assistances: 3,
  steals: 0,
  blocksFavour: 0,
  foulsReceived: 2,
  turnovers: 1,
  blocksAgainst: 0,
  foulsCommited: 1,
  fieldGoalsMade2: 3,
  fieldGoalsAttempted2: 5,
  fieldGoalsMade3: 1,
  fieldGoalsAttempted3: 2,
  freeThrowsMade: 1,
  freeThrowsAttempted: 1,
  player: { name: 'DORSEY, TYLER' },
  team: { code: 'OLY', tvCode: tv('OLY') },
  game: { homeScore: 80, awayScore: 70 },
  ...over,
});

beforeEach(() => {
  for (const name of ['user', 'gameSettings', 'round', 'turn', 'turnGame', 'elgGame', 'elgPlayerGameStat', 'elgPlayer', 'elgSeasonRoster', 'news', 'prize', 'contentSection', 'contactMessage', 'league']) db[name] = model();
  db.$transaction = vi.fn(async (ops: unknown[]) => Promise.all(ops));
  m('turnGame').count.mockResolvedValue(0); // live games of the current Turn (Phase 6)
  clearMemoryCache();
  m('user').findUnique.mockImplementation(async ({ where }: { where: { id: number } }) =>
    where.id === ADMIN.id ? ADMIN : where.id === PLAYER.id ? PLAYER : null,
  );
  m('gameSettings').findUnique.mockResolvedValue(settingsRow());
});

let clientIp: string | undefined;
function call(method: string, path: string, body?: unknown, cookies: string[] = []) {
  return fetch(base + path, {
    method,
    headers: {
      cookie: [`csrf_token=${TOKEN}`, ...cookies].join('; '),
      'X-CSRF-Token': TOKEN,
      ...(clientIp && { 'X-Forwarded-For': clientIp }),
      ...(body !== undefined && { 'Content-Type': 'application/json' }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}
const m = (name: string) => db[name]!;
const lastArg = (fn: Fn) => fn.mock.calls.at(-1)![0] as Record<string, unknown>;
const json = async <T = Record<string, unknown>>(res: Response) => (await res.json()) as T;
const knownError = (code: string) => new Prisma.PrismaClientKnownRequestError('test', { code, clientVersion: 'test' });

describe('GET /api/public/live-scores', () => {
  it('gives the locked Turn\'s points per game player, without a session', async () => {
    m('gameSettings').findUnique.mockResolvedValue(settingsRow({ status: 'GAME_LOCKED' }));
    vi.mocked(turnScores).mockResolvedValue({ turnId: 7, final: false, players: { '12': { base: 13.2, dnp: false, outcome: 'PLAYED', playing: true }, '31': { base: -5, dnp: false, outcome: 'PLAYED' } }, games: { E2026_193: { home: 26, away: 25 } } });
    expect(await json(await call('GET', '/api/public/live-scores'))).toEqual({ turn: 1, players: { '12': 13.2, '31': -5 }, games: { E2026_193: { home: 26, away: 25 } } });
    expect(turnScores).toHaveBeenCalledWith(7);
  });

  it('is empty while the Turn is open', async () => {
    vi.mocked(turnScores).mockClear();
    expect(await json(await call('GET', '/api/public/live-scores'))).toEqual({ turn: null, players: {}, games: {} });
    expect(turnScores).not.toHaveBeenCalled();
  });
});

describe('GET /api/public/game-state', () => {
  it('returns the status strip data without a session', async () => {
    m('turn').count.mockResolvedValue(2);
    m('elgGame').findFirst.mockResolvedValue({ tipOffAt: LOCK_AT, confirmedTime: true, home: team('OLY'), away: team('PAN') });
    const res = await call('GET', '/api/public/game-state');
    expect(res.status).toBe(200);
    expect(await json(res)).toEqual({
      status: 'TRADES_OPEN',
      statusChangedAt: '2026-12-10T10:00:00.000Z',
      round: { number: 16, name: 'Round 16', turnCount: 2 },
      turn: { number: 1, lockAt: LOCK_AT.toISOString(), confirmed: true },
      firstGame: {
        home: { code: 'OLY', tag: 'TVO', name: 'OLY Club', shortName: 'OLY', crestUrl: 'https://media-cdn.cortextech.io/OLY.png' },
        away: { code: 'PAN', tag: 'PAN', name: 'PAN Club', shortName: 'PAN', crestUrl: 'https://media-cdn.cortextech.io/PAN.png' },
        tipOffAt: LOCK_AT.toISOString(),
      },
      liveGames: 0,
      sponsor: { text: 'Hoops Bank', url: 'https://hoops.example.com' },
    });
    expect(lastArg(m('elgGame').findFirst)).toMatchObject({ where: { turnGame: { turnId: 7 } } });
  });

  it('says when a season simulation is in progress, so the pages ask more often', async () => {
    m('turn').count.mockResolvedValue(2);
    m('elgGame').findFirst.mockResolvedValue(null);
    const raw = vi.spyOn(db as unknown as { $queryRaw: () => Promise<unknown[]> }, '$queryRaw').mockResolvedValueOnce([{ exists: true }]);
    try {
      expect(await json(await call('GET', '/api/public/game-state'))).toMatchObject({ simulation: true });
    } finally {
      raw.mockRestore();
    }
  });

  it('is not confirmed (TBC) when the first time is unconfirmed or the Turn has no lock time', async () => {
    m('turn').count.mockResolvedValue(1);
    m('elgGame').findFirst.mockResolvedValue({ tipOffAt: null, confirmedTime: false, home: team('OLY'), away: team('PAN') });
    expect((await json<{ turn: { confirmed: boolean } }>(await call('GET', '/api/public/game-state'))).turn.confirmed).toBe(false);

    clearMemoryCache();
    m('gameSettings').findUnique.mockResolvedValue(settingsRow({ currentTurn: { id: 7, number: 1, lockAt: null, roundId: 3 } }));
    m('elgGame').findFirst.mockResolvedValue({ tipOffAt: null, confirmedTime: true, home: team('OLY'), away: team('PAN') });
    const body = await json<{ turn: { lockAt: null; confirmed: boolean } }>(await call('GET', '/api/public/game-state'));
    expect(body.turn).toEqual({ number: 1, lockAt: null, confirmed: false });
  });

  it('works before the settings are saved (no Round, no Turn, no sponsor)', async () => {
    m('gameSettings').findUnique.mockResolvedValue(null);
    const body = await json(await call('GET', '/api/public/game-state'));
    expect(body).toMatchObject({ status: 'TRADES_OPEN', round: null, turn: null, firstGame: null, sponsor: null });
  });

  it('drops a crest that is not https', async () => {
    m('turn').count.mockResolvedValue(1);
    m('elgGame').findFirst.mockResolvedValue({ tipOffAt: null, confirmedTime: true, home: { ...team('OLY'), crestUrl: 'http://x/y.png' }, away: team('PAN') });
    const body = await json<{ firstGame: { home: { crestUrl: unknown } } }>(await call('GET', '/api/public/game-state'));
    expect(body.firstGame.home.crestUrl).toBeNull();
  });
});

describe('GET /api/public/home', () => {
  beforeEach(() => {
    m('turn').findMany.mockResolvedValue([
      {
        number: 1,
        gameDate: new Date('2026-12-12T00:00:00Z'),
        games: [
          { game: { gameCode: 'E2026_152', tipOffAt: new Date('2026-12-12T20:00:00Z'), confirmedDate: true, confirmedTime: true, played: false, homeScore: null, awayScore: null, home: team('RMB'), away: team('BAR') } },
          { game: { gameCode: 'E2026_151', tipOffAt: new Date('2026-12-12T18:00:00Z'), confirmedDate: true, confirmedTime: false, played: false, homeScore: null, awayScore: null, home: team('OLY'), away: team('PAN') } },
        ],
      },
    ]);
    m('elgGame').findFirst.mockResolvedValue({ date: new Date('2026-12-05T00:00:00Z'), gameday: 15 });
    m('elgGame').findMany.mockImplementation(async ({ where }: { where: { date?: Date; gameday?: number } }) =>
      where.date ? [{ gameCode: 'E2026_150' }] : [{ gameCode: 'E2026_150' }, { gameCode: 'E2026_149' }],
    );
    m('elgSeasonRoster').findMany.mockResolvedValue([
      { playerCode: 'P1', teamCode: 'BAR', dorsal: '99' },
      { playerCode: 'P1', teamCode: 'OLY', dorsal: '22' },
      { playerCode: 'P2', teamCode: 'PAN', dorsal: 'x1' },
    ]);
    m('elgPlayerGameStat').findMany.mockImplementation(async ({ where }: { where: { gameCode: { in: string[] } } }) => {
      const lines = [
        // PIR 10+5+3+2 −1 −1 −(2+1) −0 = 15; home won: 16.5
        stat({}),
        // Road side lost: PIR 4, no bonus.
        stat({ playerCode: 'P2', teamCode: 'PAN', isHome: false, points: 4, totalRebounds: 0, assistances: 0, foulsReceived: 0, turnovers: 0, foulsCommited: 0, fieldGoalsMade2: 2, fieldGoalsAttempted2: 2, fieldGoalsMade3: 0, fieldGoalsAttempted3: 0, freeThrowsMade: 0, freeThrowsAttempted: 0, player: { name: 'SLOUKAS, KOSTAS' }, team: { code: 'PAN', tvCode: null } }),
      ];
      if (where.gameCode.in.includes('E2026_149')) lines.push(stat({ gameCode: 'E2026_149', isHome: false, game: { homeScore: 90, awayScore: 70 } }));
      return lines;
    });
    m('news').findMany.mockResolvedValue([
      { slug: 'round-16', title: 'Round 16', summary: null, body: 'Short body.', imageUrl: 'javascript:alert(1)', publishedAt: new Date('2026-12-09T08:00:00Z') },
    ]);
  });

  it("returns the Round's games by Turn in tip-off order", async () => {
    const body = await json<{ round: { number: number; turns: { number: number; gameDate: string; games: { gameCode: string; confirmed: boolean }[] }[] } }>(
      await call('GET', '/api/public/home'),
    );
    expect(body.round.number).toBe(16);
    expect(body.round.turns[0]).toMatchObject({ number: 1, gameDate: '2026-12-12' });
    expect(body.round.turns[0]!.games.map((g) => g.gameCode)).toEqual(['E2026_151', 'E2026_152']);
    expect(body.round.turns[0]!.games[0]!.confirmed).toBe(false);
  });

  it('ranks Leaders of the night and of the Round by base score (PIR + 10% on a win), points, rebounds and assists', async () => {
    const body = await json<{ leaders: { night: { date: string; score: unknown[]; points: unknown[]; rebounds: unknown[]; assists: unknown[] }; round: { number: number } & Record<'score' | 'points' | 'rebounds' | 'assists', { playerCode: string; value: number }[]> } }>(
      await call('GET', '/api/public/home'),
    );
    const p1 = { playerCode: 'P1', surname: 'DORSEY', firstName: 'Tyler', teamCode: 'OLY', teamTag: 'TVO', jerseyNumber: '22' };
    const p2 = { playerCode: 'P2', surname: 'SLOUKAS', firstName: 'Kostas', teamCode: 'PAN', teamTag: 'PAN' };
    const list = (first: number, second: number) => [{ ...p1, value: first }, { ...p2, value: second }];
    expect(body.leaders.night).toEqual({ date: '2026-12-05', score: list(16.5, 4), points: list(10, 4), rebounds: list(5, 0), assists: list(3, 0) });
    // Round 15: P1 also lost game 149 on the road (15, no bonus): 16.5 + 15, and both games' points, rebounds and assists.
    const { round } = body.leaders;
    expect(round.number).toBe(15);
    expect([round.score, round.points, round.rebounds, round.assists].map((l) => l[0])).toEqual([31.5, 20, 10, 6].map((value) => ({ ...p1, value })));
  });

  it('counts the current Round from its first live numbers on, with its games of the night', async () => {
    const tonight = { tipOffAt: new Date('2026-12-12T18:00:00Z'), date: new Date('2026-12-12T00:00:00Z'), confirmedDate: true, confirmedTime: true, played: false, statsSyncedAt: null, homeScore: null, awayScore: null };
    m('turn').findMany.mockResolvedValue([
      {
        number: 1,
        gameDate: new Date('2026-12-12T00:00:00Z'),
        games: [
          { outcome: 'PLAYED', game: { ...tonight, gameCode: 'E2026_151', home: team('OLY'), away: team('PAN') } },
          { outcome: 'POSTPONED', game: { ...tonight, gameCode: 'E2026_152', home: team('RMB'), away: team('BAR') } },
        ],
      },
    ]);
    m('elgGame').findMany.mockResolvedValue([]);
    m('elgPlayer').findMany.mockResolvedValue([{ code: 'P1', name: 'DORSEY, TYLER' }, { code: 'P2', name: 'SLOUKAS, KOSTAS' }]);
    const line = (over: Record<string, unknown>) => ({
      game_code: 'E2026_151', player_code: 'P1', is_home: true, time_played: 600, points: 12, total_rebounds: 3, assistances: 2, steals: 0, blocks_favour: 0, fouls_received: 0, turnovers: 0, blocks_against: 0,
      fouls_commited: 0, field_goals_made_2: 6, field_goals_attempted_2: 6, field_goals_made_3: 0, field_goals_attempted_3: 0, free_throws_made: 0, free_throws_attempted: 0, ...over,
    });
    const asked: string[][] = [];
    const raw = vi.spyOn(db as unknown as { $queryRaw: (sql: TemplateStringsArray, codes?: string[]) => Promise<unknown[]> }, '$queryRaw').mockImplementation(async (sql, codes) => {
      if (codes) asked.push(codes);
      if (sql.join('').includes('elg_live_stats')) return [line({}), line({ player_code: 'P2', is_home: false, points: 4, total_rebounds: 0, assistances: 0, field_goals_made_2: 2, field_goals_attempted_2: 2 }), line({ player_code: 'P3', time_played: 0 })];
      return sql.join('').includes('elg_live_games') ? [{ game_code: 'E2026_151', home_score: 50, away_score: 40, overtimes: 0 }] : [];
    });
    try {
      const { leaders, round } = await json<{ round: { turns: { games: { gameCode: string; live: boolean; homeScore: number | null; awayScore: number | null }[] }[] }; leaders: { night: { date: string; score: { playerCode: string; value: number }[] }; round: { number: number; score: { playerCode: string; value: number }[] } } }>(await call('GET', '/api/public/home'));
      const top = (list: { playerCode: string; value: number }[]) => list.map((l) => [l.playerCode, l.value]);
      // The games list: the score so far of the game that is on, none for the postponed one.
      expect(round.turns[0]!.games.map((g) => [g.gameCode, g.live, g.homeScore, g.awayScore])).toEqual([['E2026_151', true, 50, 40], ['E2026_152', false, null, null]]);
      // P1's side leads: PIR 17 and the bonus of 10%.
      expect(leaders.round.number).toBe(16);
      expect(top(leaders.round.score)).toEqual([['P1', 18.7], ['P2', 4]]);
      expect(leaders.night.date).toBe('2026-12-12');
      expect(top(leaders.night.score)).toEqual([['P1', 18.7], ['P2', 4]]);
      expect(asked).toEqual([['E2026_151'], ['E2026_151']]);
    } finally {
      raw.mockRestore();
    }
  });

  it('gives each category its own order', async () => {
    m('elgPlayerGameStat').findMany.mockResolvedValue([
      stat({}),
      stat({ playerCode: 'P2', points: 2, totalRebounds: 9, assistances: 3, player: { name: 'SLOUKAS, KOSTAS' } }),
      stat({ playerCode: 'P3', points: 2, totalRebounds: 1, assistances: 11, turnovers: 9, player: { name: 'WALKUP, THOMAS' } }),
    ]);
    const body = await json<{ leaders: { night: Record<'points' | 'rebounds' | 'assists', { playerCode: string }[]> } }>(await call('GET', '/api/public/home'));
    const codes = (key: 'points' | 'rebounds' | 'assists') => body.leaders.night[key].map((l) => l.playerCode);
    expect(codes('points')[0]).toBe('P1');
    expect(codes('rebounds')).toEqual(['P2', 'P1', 'P3']);
    expect(codes('assists')[0]).toBe('P3');
  });

  it('lists only published news, without admin fields or unsafe image links', async () => {
    const body = await json<{ news: Record<string, unknown>[] }>(await call('GET', '/api/public/home'));
    expect(body.news).toEqual([{ slug: 'round-16', title: 'Round 16', summary: 'Short body.', imageUrl: null, publishedAt: '2026-12-09T08:00:00.000Z' }]);
    const where = (lastArg(m('news').findMany) as { where: { publishedAt: { not: null; lte: Date } } }).where;
    expect(where.publishedAt.not).toBeNull();
    expect(where.publishedAt.lte).toBeInstanceOf(Date);
  });

  it('has no Leaders before any game is played and no Round before one is set', async () => {
    m('elgGame').findFirst.mockResolvedValue(null);
    m('gameSettings').findUnique.mockResolvedValue(settingsRow({ currentRound: null, currentTurn: null, currentRoundId: null, currentTurnId: null }));
    const body = await json(await call('GET', '/api/public/home'));
    expect(body).toMatchObject({ round: null, leaders: { night: null, round: null } });
    expect(m('turn').findMany).not.toHaveBeenCalled();
  });
});

describe('public news, prizes and rules', () => {
  it('pages published news and leaves out the body and the author', async () => {
    m('news').count.mockResolvedValue(10);
    m('news').findMany.mockResolvedValue([
      { slug: 'a', title: 'A', summary: 'Sum', body: 'x'.repeat(500), imageUrl: 'https://media-cdn.cortextech.io/a.png', publishedAt: new Date('2026-12-01') },
    ]);
    const res = await call('GET', '/api/public/news?page=2');
    const body = await json<{ items: Record<string, unknown>[]; page: number; pages: number }>(res);
    expect(body).toMatchObject({ page: 2, pages: 2, total: 10, pageSize: 9 });
    expect(Object.keys(body.items[0]!).sort()).toEqual(['imageUrl', 'publishedAt', 'slug', 'summary', 'title']);
    expect(lastArg(m('news').findMany)).toMatchObject({ skip: 9, take: 9 });
  });

  it('answers 400 for a bad page', async () => {
    expect((await call('GET', '/api/public/news?page=0')).status).toBe(400);
  });

  it('shows one published item by slug, and 404 for drafts and odd slugs', async () => {
    m('news').findFirst.mockResolvedValueOnce({ slug: 'a', title: 'A', summary: null, body: 'Text', imageUrl: null, publishedAt: new Date('2026-12-01') });
    const res = await call('GET', '/api/public/news/a');
    expect(await json(res)).toMatchObject({ slug: 'a', body: 'Text' });
    expect(lastArg(m('news').findFirst)).toMatchObject({ where: { slug: 'a', publishedAt: { not: null } } });

    m('news').findFirst.mockResolvedValueOnce(null);
    expect((await call('GET', '/api/public/news/draft-item')).status).toBe(404);
    m('news').findFirst.mockClear();
    expect((await call('GET', '/api/public/news/Bad%20Slug')).status).toBe(404);
    expect(m('news').findFirst).not.toHaveBeenCalled();
  });

  it("lists the current season's prizes by rank", async () => {
    m('prize').findMany.mockResolvedValue([{ id: 1, title: 'Champion', description: null, rankFrom: 1, rankTo: 1, imageUrl: null }]);
    const body = await json(await call('GET', '/api/public/prizes'));
    expect(body).toEqual({ season: 'E2026', items: [{ id: 1, title: 'Champion', description: null, rankFrom: 1, rankTo: 1, imageUrl: null }] });
    expect(lastArg(m('prize').findMany)).toMatchObject({ where: { seasonCode: 'E2026' }, orderBy: [{ rankFrom: 'asc' }, { sortOrder: 'asc' }, { id: 'asc' }] });
  });

  it('returns the Rules sections with the token values from the settings and the drawn tables', async () => {
    m('contentSection').findMany.mockResolvedValue([{ anchor: 'play', heading: 'How to play', body: 'Each team has {budget} credits.' }]);
    const body = await json<{ sections: unknown[]; values: Record<string, string>; tables: { pir: unknown[]; coach: unknown[]; availability: { status: string; value: number }[] } }>(
      await call('GET', '/api/public/rules'),
    );
    expect(body.sections).toEqual([{ anchor: 'play', heading: 'How to play', body: 'Each team has {budget} credits.' }]);
    expect(body.values).toEqual({ budget: '100', maxPerClub: '3', tradesPerRound: '5', lateJoinPerRound: '0.3', formations: '2-2-1, 1-2-2, 2-1-2, 1-3-1, 3-1-1' });
    expect(body.tables.pir).toHaveLength(11);
    expect(body.tables.coach).toHaveLength(3);
    expect(body.tables.availability.at(-1)).toEqual({ status: 'OUT', label: 'Out', value: 0 });
  });
});

describe('POST /api/public/contact', () => {
  const message = { topic: 'RULES', message: 'How does the captain work exactly?' };
  let n = 0;
  beforeEach(() => {
    // Each test gets its own rate-limit bucket.
    clientIp = `10.1.0.${++n}`;
    m('contactMessage').create.mockResolvedValue({ id: 1 });
  });

  it('saves a visitor message with the given name and email', async () => {
    const res = await call('POST', '/api/public/contact', { ...message, name: ' Nikos ', email: 'Nikos@Example.com' });
    expect(res.status).toBe(202);
    expect(lastArg(m('contactMessage').create)).toEqual({
      data: { userId: null, name: 'Nikos', email: 'nikos@example.com', topic: 'RULES', message: 'How does the captain work exactly?' },
    });
  });

  it('answers field errors for a short message, a bad email and no topic', async () => {
    const res = await call('POST', '/api/public/contact', { name: '', email: 'nope', topic: '', message: 'short' });
    expect(res.status).toBe(400);
    const { fields } = await json<{ fields: Record<string, string[]> }>(res);
    expect(Object.keys(fields).sort()).toEqual(['email', 'message', 'name', 'topic']);
    expect(m('contactMessage').create).not.toHaveBeenCalled();
  });

  it('drops a message whose honeypot is filled in, and still answers 202', async () => {
    const res = await call('POST', '/api/public/contact', { ...message, name: 'Bot', email: 'bot@example.com', leaveEmpty: 'https://spam.example.com' });
    expect(res.status).toBe(202);
    expect(m('contactMessage').create).not.toHaveBeenCalled();
  });

  it("uses a signed-in player's account name and email, not the body's", async () => {
    const res = await call('POST', '/api/public/contact', { ...message, name: 'Someone Else', email: 'other@example.com' }, [playerCookie]);
    expect(res.status).toBe(202);
    expect(lastArg(m('contactMessage').create)).toEqual({ data: { userId: 5, name: 'Nikos Galis', email: 'nikos@example.com', topic: 'RULES', message: message.message } });
  });

  it.each([
    ['inactive', { status: 'INACTIVE' }],
    ['unverified', { emailVerifiedAt: null }],
  ])('treats an %s account as a visitor', async (_label, change) => {
    m('user').findUnique.mockResolvedValue({ ...PLAYER, ...change });
    const res = await call('POST', '/api/public/contact', message, [playerCookie]);
    expect(res.status).toBe(400);
    expect(m('contactMessage').create).not.toHaveBeenCalled();
  });

  it('treats an invalid session cookie as a visitor', async () => {
    const res = await call('POST', '/api/public/contact', message, ['access_token=forged']);
    expect(res.status).toBe(400);
  });

  it('allows 5 messages per hour from one address', async () => {
    const send = () => call('POST', '/api/public/contact', { ...message, name: 'N', email: 'n@example.com' });
    for (let i = 0; i < 5; i += 1) expect((await send()).status).toBe(202);
    const blocked = await send();
    expect(blocked.status).toBe(429);
    expect(m('contactMessage').create).toHaveBeenCalledTimes(5);
  });
});

describe('admin Messages and Rules routes', () => {
  beforeEach(() => {
    clientIp = undefined;
  });

  it('are closed to players', async () => {
    for (const [method, path] of [
      ['GET', '/api/contact-messages'],
      ['PATCH', '/api/contact-messages/1'],
      ['GET', '/api/content-sections?page=rules'],
      ['POST', '/api/content-sections'],
    ] as const) {
      expect((await call(method, path, method === 'GET' ? undefined : {}, [playerCookie])).status).toBe(403);
    }
  });

  it('lists messages newest first with filters', async () => {
    m('contactMessage').count.mockResolvedValue(1);
    m('contactMessage').findMany.mockResolvedValue([{ id: 1 }]);
    const res = await call('GET', '/api/contact-messages?status=NEW&topic=PRIZES', undefined, [adminCookie]);
    expect(await json(res)).toMatchObject({ items: [{ id: 1 }], total: 1 });
    expect(lastArg(m('contactMessage').findMany)).toMatchObject({ where: { status: 'NEW', topic: 'PRIZES' }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] });
    expect((await call('GET', '/api/contact-messages?status=OPEN', undefined, [adminCookie])).status).toBe(400);
  });

  it('counts new messages for the nav badge', async () => {
    m('contactMessage').count.mockResolvedValue(3);
    expect(await json(await call('GET', '/api/contact-messages/new-count', undefined, [adminCookie]))).toEqual({ count: 3 });
  });

  it('marks a message handled (who and when) and reopens it', async () => {
    m('contactMessage').update.mockResolvedValue({ id: 1 });
    await call('PATCH', '/api/contact-messages/1', { status: 'HANDLED' }, [adminCookie]);
    const handled = lastArg(m('contactMessage').update) as { data: { handledAt: unknown; handledBy: number } };
    expect(handled.data.handledBy).toBe(1);
    expect(handled.data.handledAt).toBeInstanceOf(Date);
    await call('PATCH', '/api/contact-messages/1', { status: 'NEW' }, [adminCookie]);
    expect(lastArg(m('contactMessage').update)).toMatchObject({ data: { status: 'NEW', handledAt: null, handledBy: null } });

    m('contactMessage').update.mockRejectedValue(knownError('P2025'));
    expect((await call('PATCH', '/api/contact-messages/9', { status: 'NEW' }, [adminCookie])).status).toBe(404);
  });

  it('creates a section at the end and refuses a duplicate anchor', async () => {
    m('contentSection').aggregate.mockResolvedValue({ _max: { sortOrder: 11 } });
    m('contentSection').create.mockResolvedValue({ id: 12, page: 'rules' });
    const res = await call('POST', '/api/content-sections', { page: 'rules', anchor: 'Draft', heading: 'Draft', body: 'Coming later.' }, [adminCookie]);
    expect(res.status).toBe(201);
    expect(lastArg(m('contentSection').create)).toEqual({ data: { page: 'rules', anchor: 'draft', heading: 'Draft', body: 'Coming later.', sortOrder: 12, updatedBy: 1 } });

    m('contentSection').create.mockRejectedValue(knownError('P2002'));
    const dup = await call('POST', '/api/content-sections', { page: 'rules', anchor: 'play', heading: 'X', body: 'Y' }, [adminCookie]);
    expect(dup.status).toBe(400);
    expect((await json<{ fields: Record<string, string[]> }>(dup)).fields.anchor).toBeDefined();

    const bad = await call('POST', '/api/content-sections', { page: 'home', anchor: 'a b', heading: '', body: '' }, [adminCookie]);
    expect(Object.keys((await json<{ fields: Record<string, string[]> }>(bad)).fields).sort()).toEqual(['anchor', 'body', 'heading', 'page']);
  });

  it('saves a new order only when it lists every section once', async () => {
    m('contentSection').findMany.mockResolvedValue([{ id: 1 }, { id: 2 }, { id: 3 }]);
    m('contentSection').update.mockResolvedValue({});
    expect((await call('PUT', '/api/content-sections/order', { page: 'rules', ids: [3, 1, 2] }, [adminCookie])).status).toBe(204);
    expect(m('contentSection').update.mock.calls.map(([a]) => a as unknown)).toEqual([
      { where: { id: 3 }, data: { sortOrder: 1 } },
      { where: { id: 1 }, data: { sortOrder: 2 } },
      { where: { id: 2 }, data: { sortOrder: 3 } },
    ]);
    expect((await call('PUT', '/api/content-sections/order', { page: 'rules', ids: [1, 2] }, [adminCookie])).status).toBe(400);
    expect((await call('PUT', '/api/content-sections/order', { page: 'rules', ids: [1, 1, 2] }, [adminCookie])).status).toBe(400);
    expect((await call('PUT', '/api/content-sections/order', { page: 'rules', ids: [1, 2, 4] }, [adminCookie])).status).toBe(400);
  });

  it('clears the cached Rules page when a section is saved', async () => {
    m('contentSection').findMany.mockResolvedValue([{ anchor: 'play', heading: 'Old', body: 'Old text.' }]);
    await call('GET', '/api/public/rules');
    m('contentSection').findMany.mockResolvedValue([{ anchor: 'play', heading: 'New', body: 'New text.' }]);
    expect((await json<{ sections: { heading: string }[] }>(await call('GET', '/api/public/rules'))).sections[0]!.heading).toBe('Old');

    m('contentSection').update.mockResolvedValue({ id: 1, page: 'rules' });
    expect((await call('PATCH', '/api/content-sections/1', { heading: 'New' }, [adminCookie])).status).toBe(200);
    expect((await json<{ sections: { heading: string }[] }>(await call('GET', '/api/public/rules'))).sections[0]!.heading).toBe('New');
  });

  it('clears the cached public data when a news item is saved', async () => {
    m('news').findMany.mockResolvedValue([]);
    m('news').count.mockResolvedValue(0);
    await call('GET', '/api/public/news');
    expect(m('news').count).toHaveBeenCalledTimes(1);
    await call('GET', '/api/public/news');
    expect(m('news').count).toHaveBeenCalledTimes(1);

    m('news').delete.mockResolvedValue({});
    expect((await call('DELETE', '/api/news/1', undefined, [adminCookie])).status).toBe(204);
    await call('GET', '/api/public/news');
    expect(m('news').count).toHaveBeenCalledTimes(2);
  });
});

describe('image hosts', () => {
  it('only passes images from the allowed CDNs to the player app', async () => {
    m('turn').count.mockResolvedValue(1);
    m('elgGame').findFirst.mockResolvedValue({
      tipOffAt: null,
      confirmedTime: false,
      home: { ...team('OLY'), crestUrl: 'https://img.example.com/OLY.png' },
      away: { ...team('PAN'), crestUrl: 'http://media-cdn.cortextech.io/PAN.png' },
    });
    const body = await json<{ firstGame: { home: { crestUrl: string | null }; away: { crestUrl: string | null } } }>(await call('GET', '/api/public/game-state'));
    expect(body.firstGame.home.crestUrl).toBeNull();
    expect(body.firstGame.away.crestUrl).toBeNull();
  });

  it.each(['/api/news', '/api/prizes'])('refuses an image on another host in %s', async (path) => {
    const body = path === '/api/news' ? { title: 'Tips', body: 'Text.' } : { seasonCode: 'E2026', title: 'Champion', rankFrom: 1, rankTo: 1 };
    const res = await call('POST', path, { ...body, imageUrl: 'https://img.example.com/a.png' }, [adminCookie]);
    expect(res.status).toBe(400);
    const { fields } = await json<{ fields: Record<string, string[]> }>(res);
    expect(fields.imageUrl?.[0]).toMatch(/media-cdn\.incrowdsports\.com/);
  });
});

describe('public cache after admin writes', () => {
  /** Loads /api/public/prizes twice (the second from the cache), runs the write, and reports whether it reloaded. */
  async function reloadsAfter(write: () => Promise<Response>, expectedStatus: number) {
    m('prize').findMany.mockResolvedValue([]);
    await call('GET', '/api/public/prizes');
    await call('GET', '/api/public/prizes');
    expect(m('prize').findMany).toHaveBeenCalledTimes(1);
    expect((await write()).status).toBe(expectedStatus);
    await new Promise((resolve) => setTimeout(resolve, 20)); // invalidateOnWrite runs once the answer is sent
    await call('GET', '/api/public/prizes');
    return m('prize').findMany.mock.calls.length === 2;
  }

  it('clears it when a prize is deleted', async () => {
    m('prize').delete.mockResolvedValue({});
    expect(await reloadsAfter(() => call('DELETE', '/api/prizes/1', undefined, [adminCookie]), 204)).toBe(true);
  });

  it('clears it when a Round is deleted', async () => {
    m('league').count.mockResolvedValue(0);
    m('round').delete.mockResolvedValue({});
    expect(await reloadsAfter(() => call('DELETE', '/api/rounds/1', undefined, [adminCookie]), 204)).toBe(true);
  });

  it('clears it when a Turn is deleted, but not when the delete is refused', async () => {
    m('turn').findUnique.mockResolvedValue({ _count: { games: 2 } });
    expect(await reloadsAfter(() => call('DELETE', '/api/turns/7', undefined, [adminCookie]), 409)).toBe(false);

    clearMemoryCache();
    m('prize').findMany.mockClear();
    m('turn').findUnique.mockResolvedValue({ _count: { games: 0 } });
    m('turn').delete.mockResolvedValue({});
    expect(await reloadsAfter(() => call('DELETE', '/api/turns/7', undefined, [adminCookie]), 204)).toBe(true);
  });

  it('clears it when the game settings are saved, not when they are invalid', async () => {
    m('round').findUnique.mockResolvedValue({ seasonCode: 'E2026' });
    m('turn').findUnique.mockResolvedValue({ roundId: 3, round: { seasonCode: 'E2026' } });
    m('gameSettings').upsert.mockResolvedValue({});
    expect(await reloadsAfter(() => call('PATCH', '/api/game-settings', { budget: 'lots' }, [adminCookie]), 400)).toBe(false);

    clearMemoryCache();
    m('prize').findMany.mockClear();
    expect(await reloadsAfter(() => call('PATCH', '/api/game-settings', { status: 'GAME_LOCKED' }, [adminCookie]), 200)).toBe(true);
  });
});
