// What the public pages and the admin panel show while a season simulation stands at Round 2 Turn 1 (src/game/sim-view.ts), on the real
// schema: box scores exist for both Rounds, but only Round 1 counts. Without a simulation everything counts.
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../src/db.js';
import { stubFrontend } from '../tests/helpers.js';
import { testDatabaseUrl } from './guard.js';
import { connect, one, pirLine, reset, World, type Client } from './helpers.js';

const url = testDatabaseUrl();
process.env['DATABASE_URL'] = url;
process.env['DATABASE_URL_POOLED'] = '';
process.env['REDIS_URL'] = '';
process.env['KV_URL'] = '';
process.env['JWT_SECRET'] = 'test-secret-for-vitest-only-0123456789abcdef';
process.env['ALLOW_GAME_RESET'] = 'true';
process.env['BASE_URL'] = 'http://localhost:3000';

let c: Client;
let db: Db;
let world: World;
let api: {
  gameState: typeof import('../src/public/game-routes.js').gameState;
  homeData: typeof import('../src/public/game-routes.js').homeData;
  loadMarket: typeof import('../src/public/market-routes.js').loadMarket;
  buildCard: typeof import('../src/public/market-routes.js').buildCard;
  buildSeasonStats: typeof import('../src/public/stats-routes.js').buildSeasonStats;
  standingsData: typeof import('../src/public/stats-routes.js').standingsData;
  scheduleData: typeof import('../src/public/stats-routes.js').scheduleData;
  loadPlayers: typeof import('../src/userteams/state.js').loadPlayers;
  dashboardData: typeof import('../src/dashboard/routes.js').dashboardData;
  roundsData: typeof import('../src/game/rounds-routes.js').roundsData;
  clear: () => void;
};
const turns: Record<string, number> = {};
const games: Record<string, string> = {};
let guard: number;

const startSimulation = async () => {
  const { saveOriginalState } = await import('../src/sim/world.js');
  await saveOriginalState(db, 'E2026');
};
const stopSimulation = () => c.query('DROP SCHEMA IF EXISTS f27_sim CASCADE');

beforeAll(async () => {
  c = connect(url);
  await c.connect();
  await stopSimulation();
  await reset(c);
  world = new World(c);
  guard = await world.player('G1', 'AAA', 'G', 10);
  await world.player('HC1', 'AAA', 'HC', 5);
  await world.player('G2', 'BBB', 'G', 10);
  await world.roster('G1', 'AAA', 'J', -5000, 5000, 1);
  const roundIds: number[] = [];
  for (const [r, days] of [[1, 20], [2, 10]] as const) {
    const round = await world.round(r);
    roundIds.push(round);
    for (const t of [1, 2]) {
      const turn = (turns[`${r}.${t}`] = await world.turn(round, t, -24 * days + t));
      const [home, away] = t === 1 ? ['AAA', 'BBB'] : ['BBB', 'AAA'];
      const game = (games[`${r}.${t}`] = await world.game(turn, home!, away!, { home: 90, away: 80, overtimes: r === 2 ? 1 : 0 }));
      await c.query(`UPDATE elg_games SET gameday = $2, date = CURRENT_DATE - $3::int, tip_off_at = now() - make_interval(days => $3::int) WHERE game_code = $1`, [game, r, days - t]);
      await world.line(game, 'G1', 'AAA', home === 'AAA', pirLine(r * 10));
      await world.line(game, 'G2', 'BBB', home === 'BBB', pirLine(r * 10));
    }
  }
  await c.query(`UPDATE players SET availability_status = 'OUT' WHERE id = $1`, [guard]);
  await c.query(`UPDATE turns SET status = 'COMPLETED' WHERE round_id = $1`, [roundIds[0]]);
  await c.query(`UPDATE rounds SET status = 'COMPLETED' WHERE id = $1`, [roundIds[0]]);
  await world.settings(roundIds[1]!, turns['2.1']!, 'TRADES_OPEN');

  db = (await import('../src/db.js')).prisma;
  const [home, market, stats, state, dashboard, rounds, cache] = await Promise.all([
    import('../src/public/game-routes.js'),
    import('../src/public/market-routes.js'),
    import('../src/public/stats-routes.js'),
    import('../src/userteams/state.js'),
    import('../src/dashboard/routes.js'),
    import('../src/game/rounds-routes.js'),
    import('../src/lib/cache.js'),
  ]);
  api = { ...home, ...market, ...stats, ...state, ...dashboard, ...rounds, clear: cache.clearMemoryCache };
}, 60_000);

beforeEach(async () => {
  await stopSimulation();
  await world.status('TRADES_OPEN', turns['2.1']);
  api.clear();
});

afterAll(async () => {
  await stopSimulation();
  await c.end();
  await db?.$disconnect();
});

describe('during a simulation at Round 2 Turn 1, Trades open', () => {
  beforeEach(startSimulation);

  it('Home: Leaders come from Round 1 and the Round 2 games have no score', async () => {
    const home = await api.homeData();
    expect(home.leaders.round?.number).toBe(1);
    const shown = home.round!.turns.flatMap((t) => t.games);
    expect(shown).toHaveLength(2);
    for (const g of shown) expect(g).toMatchObject({ played: false, homeScore: null, awayScore: null });
  });

  it('Market: averages count Round 1 only, with the current player status', async () => {
    const market = await api.loadMarket();
    // PIR 10: 11 with the win bonus in Turn 1, 10 in the lost Turn 2 game.
    expect(market.players.find((p) => p.code === 'G1')).toMatchObject({ games: 2, avgScore: 10.5, availabilityStatus: 'OUT', availability: 'Out' });
  });

  it('player pop-up: Round 1 games are played, Round 2 games come next', async () => {
    const card = (await api.buildCard('E2026', 'G1'))!;
    expect(card.games.map((g) => g.round)).toEqual([1, 1]);
    expect(card.averages).toMatchObject({ games: 2, season: 10.5 });
    expect(card.next.map((g) => g.gameCode)).toEqual([games['2.1'], games['2.2']]);
    expect(card.player.availabilityStatus).toBe('OUT');
    const coach = (await api.buildCard('E2026', 'HC1'))!;
    expect(coach.games.map((g) => g.round)).toEqual([1, 1]);
  });

  it('Stats: no lines, scores or coach points of Round 2', async () => {
    const stats = await api.buildSeasonStats('E2026');
    expect(stats.games.map((g) => [g.round, g.played, g.homeScore])).toEqual([[1, true, 90], [1, true, 90], [2, false, null], [2, false, null]]);
    expect(stats.games[2]!.overtimes).toBe(0);
    expect(stats.lines).toHaveLength(4);
    expect(stats.coachLines).toHaveLength(2);
    expect(stats.players.filter((p) => p.availabilityStatus !== 'READY').map((p) => [p.code, p.availabilityStatus])).toEqual([['G1', 'OUT']]);
  });

  it('Standings: after Round 1', async () => {
    const standings = await api.standingsData();
    expect(standings.afterRound).toBe(1);
    const row = standings.rows.find((r) => r.club === 'AAA')!;
    expect(row).toMatchObject({ played: 2, wins: 1, losses: 1 });
  });

  it('Schedule: Round 2 is still to play', async () => {
    const schedule = await api.scheduleData();
    const played = schedule.rounds.map((r) => r.turns.flatMap((t) => t.games.map((g) => [g.played, g.homeScore])));
    expect(played).toEqual([[[true, 90], [true, 90]], [[false, null], [false, null]]]);
  });

  it('shows the real tip-offs, not the ones the simulation moved', async () => {
    const real = await one<{ at: Date }>(c, `SELECT tip_off_at AS at FROM elg_games WHERE game_code = $1`, [games['2.1']]);
    try {
      await c.query(`UPDATE elg_games SET tip_off_at = now() + interval '30 days' WHERE game_code = $1`, [games['2.1']]);
      const [state, home, card, stats, schedule] = await Promise.all([
        api.gameState(),
        api.homeData(),
        api.buildCard('E2026', 'G1'),
        api.buildSeasonStats('E2026'),
        api.scheduleData(),
      ]);
      const iso = real.at.toISOString();
      expect(new Date(state.firstGame!.tipOffAt!).toISOString()).toBe(iso);
      expect(new Date(home.round!.turns[0]!.games[0]!.tipOffAt!).toISOString()).toBe(iso);
      expect(card!.next[0]!.date).toBe(iso);
      expect(stats.games.find((g) => g.code === games['2.1'])!.tipOffAt).toBe(iso);
      expect(schedule.rounds[1]!.turns[0]!.games[0]!.tipOffAt).toBe(iso);
    } finally {
      await c.query(`UPDATE elg_games SET tip_off_at = $2 WHERE game_code = $1`, [games['2.1'], real.at]);
    }
  });

  it('the team page shows the current player status', async () => {
    const { views } = await api.loadPlayers('E2026', [guard]);
    expect(views[0]!.availabilityStatus).toBe('OUT');
  });

  it('admin dashboard: games, recent games, top players and score check stop at Round 1', async () => {
    const dashboard = await api.dashboardData('E2026');
    expect(dashboard.simulation).toEqual({ round: 'Round 2', turn: 1 });
    expect(dashboard.games).toMatchObject({ played: 2, remaining: 2, total: 4, next: { gameday: 2 } });
    expect(dashboard.recentGames.map((g) => g.gameCode)).toEqual([games['1.2'], games['1.1']]);
    // Two games each so far: below the minimum of three.
    expect(dashboard.topPlayers).toEqual([]);
    // Every test game's score differs from its few stat lines: only the shown ones are listed.
    expect(dashboard.scoreCheck.count).toBe(2);
  });

  it('admin dashboard: Check results adds the current Turn', async () => {
    await world.status('CHECK_LIVE_SCORES');
    api.clear();
    const dashboard = await api.dashboardData('E2026');
    expect(dashboard.games).toMatchObject({ played: 3, remaining: 1 });
    expect(dashboard.recentGames[0]!.gameCode).toBe(games['2.1']);
    expect(dashboard.topPlayers.map((p) => p.games)).toEqual([3, 3]);
  });

  it('admin dashboard: a season that is not the simulated one is left alone', async () => {
    expect((await api.dashboardData('E2025')).simulation).toBeNull();
  });

  it('admin Rounds and turns: played games stop at Round 1, at the real lock times and tip-offs', async () => {
    const real = await one<{ lock: Date; tip: Date }>(
      c,
      `SELECT t.lock_at AS lock, g.tip_off_at AS tip FROM turns t JOIN turn_games tg ON tg.turn_id = t.id JOIN elg_games g ON g.game_code = tg.game_code WHERE t.id = $1`,
      [turns['2.1']],
    );
    try {
      await c.query(`UPDATE turns SET lock_at = now() + interval '30 days' WHERE id = $1`, [turns['2.1']]);
      await c.query(`UPDATE elg_games SET tip_off_at = now() + interval '30 days' WHERE game_code = $1`, [games['2.1']]);
      const data = await api.roundsData('E2026');
      expect(data.simulation).toEqual({ round: 'Round 2', turn: 1 });
      expect(data.items.map((r) => r.turns.map((t) => t.games.map((g) => g.game.played)))).toEqual([[[true], [true]], [[false], [false]]]);
      const turn = data.items[1]!.turns[0]!;
      expect(turn.lockAt).toEqual(real.lock);
      expect(turn.games[0]!.game.tipOffAt).toEqual(real.tip);
      expect((await api.roundsData('E2025')).simulation).toBeNull();
    } finally {
      await c.query(`UPDATE turns SET lock_at = $2 WHERE id = $1`, [turns['2.1'], real.lock]);
      await c.query(`UPDATE elg_games SET tip_off_at = $2 WHERE game_code = $1`, [games['2.1'], real.tip]);
    }
  });

  it.each(['GAME_LOCKED', 'SUBS_OPEN'] as const)('%s: the current Turn stays hidden', async (status) => {
    await world.status(status);
    api.clear();
    expect((await api.buildSeasonStats('E2026')).lines).toHaveLength(4);
  });

  it('Check results shows the current Turn, not the next one', async () => {
    await world.status('CHECK_LIVE_SCORES');
    api.clear();
    const stats = await api.buildSeasonStats('E2026');
    expect(stats.games.map((g) => g.played)).toEqual([true, true, true, false]);
    expect(stats.lines).toHaveLength(6);
    expect((await api.homeData()).leaders.round?.number).toBe(2);
  });

  it('deletes nothing', async () => {
    await Promise.all([api.homeData(), api.loadMarket(), api.buildSeasonStats('E2026'), api.standingsData(), api.scheduleData()]);
    expect(await one(c, `SELECT count(*)::int AS n FROM elg_player_game_stats`)).toEqual({ n: 8 });
    expect(await one(c, `SELECT count(*)::int AS n FROM elg_games WHERE played AND home_score = 90`)).toEqual({ n: 4 });
    expect(await one(c, `SELECT availability_status AS s FROM players WHERE id = $1`, [guard])).toEqual({ s: 'OUT' });
  });
});

describe('without a simulation', () => {
  it('live games: only those that have tipped off and are not over, never the whole Turn', async () => {
    const turn = turns['2.1']!;
    const live = async () => {
      api.clear();
      return (await api.gameState()).liveGames;
    };
    const before = await one<{ final_at: Date | null }>(c, `SELECT final_at FROM turn_games WHERE game_code = $1`, [games['2.1']]);
    const added: string[] = [];
    const add = async (minutesAgo: number, outcome: 'PLAYED' | 'POSTPONED' = 'PLAYED') => {
      const code = await world.game(turn, 'AAA', 'BBB', { outcome });
      added.push(code);
      await c.query(`UPDATE elg_games SET tip_off_at = now() - make_interval(mins => $2::int) WHERE game_code = $1`, [code, minutesAgo]);
      return code;
    };
    try {
      await world.status('GAME_LOCKED', turn);
      await c.query(`UPDATE turn_games SET final_at = now() WHERE game_code = $1`, [games['2.1']]);
      const first = await add(30);
      const second = await add(-120);
      await add(30, 'POSTPONED');
      expect(await live()).toBe(1);
      await c.query(`UPDATE elg_games SET tip_off_at = now() - interval '1 minute' WHERE game_code = $1`, [second]);
      expect(await live()).toBe(2);
      await c.query(`UPDATE turn_games SET final_at = now() WHERE game_code = $1`, [first]);
      expect(await live()).toBe(1);
    } finally {
      await c.query(`DELETE FROM turn_games WHERE game_code = ANY($1)`, [added]);
      await c.query(`DELETE FROM elg_games WHERE game_code = ANY($1)`, [added]);
      await c.query(`UPDATE turn_games SET final_at = $2 WHERE game_code = $1`, [games['2.1'], before.final_at]);
    }
  });

  it('every page shows every played game and the real availability', async () => {
    const [home, market, card, stats, standings, schedule, team] = await Promise.all([
      api.homeData(),
      api.loadMarket(),
      api.buildCard('E2026', 'G1'),
      api.buildSeasonStats('E2026'),
      api.standingsData(),
      api.scheduleData(),
      api.loadPlayers('E2026', [guard]),
    ]);
    expect(home.leaders.round?.number).toBe(2);
    expect(home.round!.turns.flatMap((t) => t.games).every((g) => g.played && g.homeScore === 90)).toBe(true);
    expect(market.players.find((p) => p.code === 'G1')).toMatchObject({ games: 4, availabilityStatus: 'OUT' });
    expect(card!.games).toHaveLength(4);
    expect(card!.next).toEqual([]);
    expect(stats.lines).toHaveLength(8);
    expect(standings.afterRound).toBe(2);
    expect(schedule.rounds.every((r) => r.turns.every((t) => t.games.every((g) => g.played)))).toBe(true);
    expect(team.views[0]!.availabilityStatus).toBe('OUT');
  });

  it('the admin dashboard counts the whole season', async () => {
    const dashboard = await api.dashboardData('E2026');
    expect(dashboard.simulation).toBeNull();
    expect(dashboard.games).toEqual({ played: 4, remaining: 0, total: 4, next: null });
    expect(dashboard.recentGames).toHaveLength(4);
    expect(dashboard.topPlayers.map((p) => p.games)).toEqual([4, 4]);
    expect(dashboard.scoreCheck.count).toBe(4);
  });

  it('admin Rounds and turns shows every played game', async () => {
    const data = await api.roundsData('E2026');
    expect(data.simulation).toBeNull();
    expect(data.items.every((r) => r.turns.every((t) => t.games.every((g) => g.game.played)))).toBe(true);
  });
});

// The admin panel's data pages, over HTTP: what a list shows, what it hides and which writes are refused.
describe('admin data pages', () => {
  interface Listed {
    items: Record<string, unknown>[];
    total: number;
    simulation: unknown;
  }
  let server: Server;
  let base: string;
  let cookie: string;
  const CSRF = 'a'.repeat(43);
  const point = { round: 'Round 2', turn: 1 };

  const call = (method: string, path: string, body?: unknown) =>
    fetch(base + path, {
      method,
      headers: { cookie, 'X-CSRF-Token': CSRF, ...(body !== undefined && { 'Content-Type': 'application/json' }) },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
  const get = async <T = Listed>(path: string): Promise<T> => {
    const res = await call('GET', path);
    expect(res.status).toBe(200);
    return (await res.json()) as T;
  };

  beforeAll(async () => {
    const admin = await one<{ id: number }>(
      c,
      `INSERT INTO users (name, email, role, email_verified_at, updated_at) VALUES ('Admin', 'admin-sim@example.com', 'ADMIN', now(), now()) RETURNING id`,
    );
    // Round 2's first lock was 239 hours ago. MOVED changed club after it, LATER joined after it, GONE left before it.
    await world.roster('MOVED', 'BBB', 'J', -5000, -100, 2);
    await world.roster('MOVED', 'AAA', 'J', -100, 5000, 2);
    await world.roster('LATER', 'AAA', 'J', -100, 5000, 2);
    await world.roster('GONE', 'AAA', 'J', -5000, -300, 2);
    const { signAccessToken } = await import('../src/auth/tokens.js');
    const token = signAccessToken({ id: admin.id, role: 'ADMIN' });
    cookie = `csrf_token=${CSRF}; access_token=${token}`;
    const { createApp } = await import('../src/create-app.js');
    server = createApp({ frontend: stubFrontend }).listen(0);
    await new Promise((resolve) => server.once('listening', resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

  describe('during a simulation at Round 2 Turn 1, Trades open', () => {
    beforeEach(startSimulation);

    it('Player stats: only the lines of Round 1, also when a later game is asked for', async () => {
      const all = await get('/api/stat-lines?season=E2026');
      expect(all.simulation).toEqual(point);
      expect(all.total).toBe(4);
      expect(new Set(all.items.map((l) => l['gameCode']))).toEqual(new Set([games['1.1'], games['1.2']]));
      expect((await get(`/api/stat-lines?season=E2026&game=${games['1.1']}`)).total).toBe(2);
      expect((await get(`/api/stat-lines?season=E2026&game=${games['2.1']}`)).total).toBe(0);
    });

    it('Player stats: Check results adds the current Turn', async () => {
      await world.status('CHECK_LIVE_SCORES');
      api.clear();
      expect((await get('/api/stat-lines?season=E2026')).total).toBe(6);
    });

    it('Games: Round 2 is upcoming, without scores, at its real tip-off; the Played filter agrees', async () => {
      const real = await one<{ at: Date }>(c, `SELECT tip_off_at AS at FROM elg_games WHERE game_code = $1`, [games['2.1']]);
      try {
        await c.query(`UPDATE elg_games SET tip_off_at = now() + interval '30 days' WHERE game_code = $1`, [games['2.1']]);
        const all = await get('/api/games?season=E2026');
        expect(all.simulation).toEqual(point);
        const byCode = new Map(all.items.map((g) => [g['gameCode'], g]));
        expect(byCode.get(games['1.1'])).toMatchObject({ played: true, homeScore: 90, score: { home: 10, away: 10 } });
        expect(byCode.get(games['2.1'])).toMatchObject({
          played: false, homeScore: null, awayScore: null, overtimes: 0, score: null, statsSyncedAt: null, tipOffAt: real.at.toISOString(),
        });
        const codes = async (played: boolean) => (await get(`/api/games?season=E2026&played=${played}`)).items.map((g) => g['gameCode']).sort();
        expect(await codes(true)).toEqual([games['1.1'], games['1.2']]);
        expect(await codes(false)).toEqual([games['2.1'], games['2.2']]);
      } finally {
        await c.query(`UPDATE elg_games SET tip_off_at = $2 WHERE game_code = $1`, [games['2.1'], real.at]);
      }
    });

    it('Games: in Round order, a postponed game with its own Round; newest first again without a simulation', async () => {
      const order = async () => (await get('/api/games?season=E2026')).items.map((g) => g['gameCode']);
      const { date } = await one<{ date: string }>(c, `SELECT date::text AS date FROM elg_games WHERE game_code = $1`, [games['1.2']]);
      try {
        await c.query(`UPDATE elg_games SET date = CURRENT_DATE WHERE game_code = $1`, [games['1.2']]);
        expect(await order()).toEqual([games['1.1'], games['1.2'], games['2.1'], games['2.2']]);
        await stopSimulation();
        api.clear();
        expect(await order()).toEqual([games['1.2'], games['2.2'], games['2.1'], games['1.1']]);
      } finally {
        await c.query(`UPDATE elg_games SET date = $2::date WHERE game_code = $1`, [games['1.2'], date]);
      }
    });

    it('Game page: no score or box score before the game is reached', async () => {
      const later = await get<Record<string, unknown>>(`/api/games/${games['2.1']}`);
      expect(later).toMatchObject({ played: false, homeScore: null, awayScore: null, score: null, stats: [], simulation: point });
      const reached = await get<Record<string, unknown>>(`/api/games/${games['1.1']}`);
      expect(reached).toMatchObject({ played: true, homeScore: 90 });
      expect(reached['stats']).toHaveLength(2);
    });

    it('Players: the club of that Round, and nobody who joined later', async () => {
      const list = await get('/api/players?season=E2026&search=MOVED');
      expect(list.simulation).toEqual(point);
      expect(list.items[0]!['rosters']).toEqual([expect.objectContaining({ teamCode: 'BBB', active: true })]);
      expect((await get('/api/players?season=E2026&search=LATER')).total).toBe(0);
      expect((await get('/api/players?season=E2026&team=AAA&search=MOVED')).total).toBe(0);
    });

    it('Player page: game log and averages up to Round 1, stints up to that Round', async () => {
      const g1 = await get<{ gameLog: { gameCode: string }[]; summary: unknown; simulation: unknown }>('/api/players/G1?season=E2026');
      expect(g1.simulation).toEqual(point);
      expect(g1.gameLog.map((l) => l.gameCode).sort()).toEqual([games['1.1'], games['1.2']]);
      expect(g1.summary).toMatchObject({ games: 2, points: 10 });
      const moved = await get<{ rosters: Record<string, unknown>[] }>('/api/players/MOVED?season=E2026');
      expect(moved.rosters).toEqual([expect.objectContaining({ teamCode: 'BBB', active: true, endDate: null })]);
    });

    it('Rosters: the squads of that Round; the Active filter agrees', async () => {
      const list = await get('/api/rosters?season=E2026');
      expect(list.simulation).toEqual(point);
      const shown = list.items.map((r) => [r['playerCode'], r['teamCode'], r['active'], r['endDate'] === null]).sort();
      expect(shown).toEqual([['G1', 'AAA', true, false], ['GONE', 'AAA', false, false], ['MOVED', 'BBB', true, true]]);
      const names = async (active: boolean) => (await get(`/api/rosters?season=E2026&active=${active}`)).items.map((r) => r['playerCode']).sort();
      expect(await names(true)).toEqual(['G1', 'MOVED']);
      expect(await names(false)).toEqual(['GONE']);
    });

    it('Game players: the current status, also in the filter', async () => {
      const list = await get('/api/game-players?season=E2026');
      expect(list.simulation).toEqual(point);
      expect(list.items.map((p) => p['availabilityStatus']).sort()).toEqual(['OUT', 'READY', 'READY']);
      expect((await get('/api/game-players?season=E2026&availability=READY')).total).toBe(2);
      expect((await get('/api/game-players?season=E2026&availability=OUT')).total).toBe(1);
    });

    it('Dashboard: the next lock at its real time', async () => {
      const real = await one<{ at: Date }>(c, `SELECT lock_at AS at FROM turns WHERE id = $1`, [turns['2.1']]);
      try {
        await c.query(`UPDATE turns SET lock_at = now() + interval '30 days' WHERE id = $1`, [turns['2.1']]);
        expect((await api.dashboardData('E2026')).game.nextLock).toMatchObject({ id: turns['2.1'], lockAt: real.at });
      } finally {
        await c.query(`UPDATE turns SET lock_at = $2 WHERE id = $1`, [turns['2.1'], real.at]);
      }
    });

    it('another season is left alone', async () => {
      expect((await get('/api/games?season=E2025')).simulation).toBeNull();
    });

    it.each([
      ['POST', '/api/stat-lines/E2026_1/G1/unlock', undefined],
      ['PATCH', '/api/stat-lines/E2026_1/G1', { points: 1 }],
      ['PATCH', '/api/games/E2026_1', { homeScore: 1 }],
      ['DELETE', '/api/games/E2026_1', undefined],
      ['POST', '/api/rosters/1/unlock', undefined],
      ['PATCH', '/api/rosters/1', { active: false }],
      ['POST', '/api/game-players/build', { season: 'E2026' }],
      ['POST', '/api/euroleague-sync/games', undefined],
      ['POST', '/api/engine/reset', { confirm: 'RESET' }],
      ['PATCH', '/api/game-settings', { status: 'SUBS_OPEN' }],
      ['PATCH', '/api/game-settings', { currentTurnId: null }],
    ])('%s %s is refused and changes nothing', async (method, path, body) => {
      const res = await call(method, path, body);
      expect(res.status).toBe(409);
      expect(((await res.json()) as { error: string }).error).toMatch(/simulation/);
      expect(await one(c, `SELECT count(*)::int AS n FROM jobs`)).toEqual({ n: 0 });
      expect(await one(c, `SELECT count(*)::int AS n FROM elg_games WHERE home_score = 90 AND NOT locked`)).toEqual({ n: 4 });
      expect(await one(c, `SELECT status, current_turn_id AS turn FROM game_settings`)).toEqual({ status: 'TRADES_OPEN', turn: turns['2.1'] });
    });

    it('the other settings and a price can still be saved', async () => {
      const settings = await call('PATCH', '/api/game-settings', { tradesPerRound: 5 });
      expect(settings.status).toBe(200);
      expect(await settings.json()).toMatchObject({ tradesPerRound: 5, simulation: point });
      try {
        const player = await call('PATCH', `/api/game-players/${guard}`, { price: 11 });
        expect(await player.json()).toMatchObject({ price: 11, availabilityStatus: 'OUT' });
        expect(await one(c, `SELECT availability_status AS s FROM players WHERE id = $1`, [guard])).toEqual({ s: 'OUT' });
      } finally {
        await c.query(`UPDATE players SET price = 10, locked = false WHERE id = $1`, [guard]);
        await c.query(`UPDATE game_settings SET trades_per_round = 4`);
      }
    });
  });

  it('without a simulation every page shows the stored data', async () => {
    const [lines, listed, game, players, rosters, gamePlayers] = await Promise.all([
      get('/api/stat-lines?season=E2026'),
      get('/api/games?season=E2026&played=true'),
      get<Record<string, unknown>>(`/api/games/${games['2.1']}`),
      get('/api/players?season=E2026&search=MOVED'),
      get('/api/rosters?season=E2026'),
      get('/api/game-players?season=E2026&availability=OUT'),
    ]);
    for (const page of [lines, listed, game, players, rosters, gamePlayers]) expect(page['simulation']).toBeNull();
    expect(lines.total).toBe(8);
    expect(listed.total).toBe(4);
    expect(game['stats']).toHaveLength(2);
    expect(players.items[0]!['rosters']).toEqual([expect.objectContaining({ teamCode: 'AAA', active: true })]);
    expect(rosters.total).toBe(5);
    expect(rosters.items.filter((r) => r['active'] === false)).toHaveLength(2);
    expect(gamePlayers.total).toBe(1);
  });
});
