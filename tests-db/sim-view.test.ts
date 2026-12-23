// What the public pages show while a season simulation stands at Round 2 Turn 1 (src/game/sim-view.ts), on the real
// schema: box scores exist for both Rounds, but only Round 1 counts. Without a simulation everything counts.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../src/db.js';
import { testDatabaseUrl } from './guard.js';
import { connect, one, pirLine, reset, World, type Client } from './helpers.js';

const url = testDatabaseUrl();
process.env['DATABASE_URL'] = url;
process.env['DATABASE_URL_POOLED'] = '';
process.env['REDIS_URL'] = '';
process.env['KV_URL'] = '';

let c: Client;
let db: Db;
let world: World;
let api: {
  homeData: typeof import('../src/public/game-routes.js').homeData;
  loadMarket: typeof import('../src/public/market-routes.js').loadMarket;
  buildCard: typeof import('../src/public/market-routes.js').buildCard;
  buildSeasonStats: typeof import('../src/public/stats-routes.js').buildSeasonStats;
  standingsData: typeof import('../src/public/stats-routes.js').standingsData;
  scheduleData: typeof import('../src/public/stats-routes.js').scheduleData;
  loadPlayers: typeof import('../src/userteams/state.js').loadPlayers;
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
  const [home, market, stats, state, cache] = await Promise.all([
    import('../src/public/game-routes.js'),
    import('../src/public/market-routes.js'),
    import('../src/public/stats-routes.js'),
    import('../src/userteams/state.js'),
    import('../src/lib/cache.js'),
  ]);
  api = { ...home, ...market, ...stats, ...state, clear: cache.clearMemoryCache };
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

  it('Market: averages count Round 1 only, and everyone is Ready', async () => {
    const market = await api.loadMarket();
    // PIR 10: 11 with the win bonus in Turn 1, 10 in the lost Turn 2 game.
    expect(market.players.find((p) => p.code === 'G1')).toMatchObject({ games: 2, avgScore: 10.5, availabilityStatus: 'READY', availability: 'Ready' });
  });

  it('player pop-up: Round 1 games are played, Round 2 games come next', async () => {
    const card = (await api.buildCard('E2026', 'G1'))!;
    expect(card.games.map((g) => g.round)).toEqual([1, 1]);
    expect(card.averages).toMatchObject({ games: 2, season: 10.5 });
    expect(card.next.map((g) => g.gameCode)).toEqual([games['2.1'], games['2.2']]);
    expect(card.player.availabilityStatus).toBe('READY');
    const coach = (await api.buildCard('E2026', 'HC1'))!;
    expect(coach.games.map((g) => g.round)).toEqual([1, 1]);
  });

  it('Stats: no lines, scores or coach points of Round 2', async () => {
    const stats = await api.buildSeasonStats('E2026');
    expect(stats.games.map((g) => [g.round, g.played, g.homeScore])).toEqual([[1, true, 90], [1, true, 90], [2, false, null], [2, false, null]]);
    expect(stats.games[2]!.overtimes).toBe(0);
    expect(stats.lines).toHaveLength(4);
    expect(stats.coachLines).toHaveLength(2);
    expect(stats.players.every((p) => p.availabilityStatus === 'READY')).toBe(true);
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

  it('the team page shows everyone as Ready', async () => {
    const { views } = await api.loadPlayers('E2026', [guard]);
    expect(views[0]!.availabilityStatus).toBe('READY');
  });

  it.each(['GAME_LOCKED', 'SUBS_OPEN'] as const)('%s: the current Turn stays hidden', async (status) => {
    await world.status(status);
    api.clear();
    expect((await api.buildSeasonStats('E2026')).lines).toHaveLength(4);
  });

  it('Check live scores shows the current Turn, not the next one', async () => {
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
});
