// The whole season simulation (src/sim/run.ts) on the real schema: 3 Rounds of 2 Turns, box scores for Rounds 1–2,
// a switcher, a departed player, a late joiner and a coach change. The app's own code runs against the test
// database (DATABASE_URL is pointed at it before anything imports src/db.ts; no Redis, no sync).
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '../src/db.js';
import type { SimReport } from '../src/sim/run.js';
import type { EuroleagueApi } from '../src/euroleague/client.js';
import { testDatabaseUrl } from './guard.js';
import { connect, one, pirLine, reset, rows, World, type Client, type Position } from './helpers.js';

const url = testDatabaseUrl();
process.env['DATABASE_URL'] = url;
process.env['DATABASE_URL_POOLED'] = '';
process.env['REDIS_URL'] = '';
process.env['KV_URL'] = '';
process.env['F27_SIM_PASSWORD_FILE'] = join(mkdtempSync(join(tmpdir(), 'f27-sim-test-')), 'password.txt');

let c: Client;
let db: Db;
let run: (seed?: number) => Promise<SimReport>;
let saveOriginalState: (db: Db, season: string) => Promise<void>;
let report: SimReport;
let before: Awaited<ReturnType<typeof snapshot>>;
const ids: Record<string, number> = {};
const turns: Record<string, number> = {};
const roundIds: number[] = [];
/** Every progress report of the first run. */
const progress: { progress: number; message?: string }[] = [];

const POS: Record<Exclude<Position, 'HC'>, number> = { G: 1, F: 2, C: 3 };

async function member(code: string, club: string, position: Position, price: number, stints: [string, number, number][] = [[club, -1000, 5000]]) {
  const id = await w().player(code, club, position, price);
  await c.query(`UPDATE players SET initial_value = price WHERE id = $1`, [id]);
  for (const [stintClub, from, to] of stints) await w().roster(code, stintClub, position === 'HC' ? 'E' : 'J', from, to, position === 'HC' ? null : POS[position]);
  ids[code] = id;
  return id;
}

let world: World;
const w = () => world;

/** Club squads in a Round: who has a stat line in its games. */
const squad = (club: string, round: number): string[] => {
  const base = ['G1', 'G2', 'G3', 'G4', 'F1', 'F2', 'F3', 'F4', 'C1', 'C2', 'C3'].map((s) => `${club}${s}`);
  if (club === 'AAA' && round === 1) base.push('SW', 'DEP');
  if (club === 'BBB' && round === 2) base.push('SW');
  return base;
};

async function season() {
  await c.query(`INSERT INTO users (name, email, role, updated_at) VALUES ('Admin One', 'admin1@example.com', 'ADMIN', now()), ('Admin Two', 'admin2@example.com', 'ADMIN', now())`);
  await c.query(`INSERT INTO users (name, email, role, status, updated_at) VALUES ('Old Admin', 'old-admin@example.com', 'ADMIN', 'INACTIVE', now())`);
  await c.query(`INSERT INTO users (name, email, email_verified_at, updated_at) VALUES ('Player One', 'player1@example.com', now(), now()), ('Not Verified', 'unverified@example.com', NULL, now())`);
  for (const [n, club] of ['AAA', 'BBB', 'CCC', 'DDD'].entries()) {
    for (let i = 1; i <= 4; i++) await member(`${club}G${i}`, club, 'G', 5 + ((i + n) % 4));
    for (let i = 1; i <= 4; i++) await member(`${club}F${i}`, club, 'F', 5 + ((i + n + 1) % 4));
    for (let i = 1; i <= 3; i++) await member(`${club}C${i}`, club, 'C', 6 + ((i + n) % 3));
    if (club !== 'CCC') await member(`${club}HC`, club, 'HC', 5);
  }
  // CCC's coach: OLDC until Round 2, NEWC since (today's code on the club's coach row).
  await member('NEWC', 'CCC', 'HC', 5, [['CCC', -250, 5000]]);
  await w().roster('OLDC', 'CCC', 'E', -1000, -250);
  // Switcher: AAA in Round 1, BBB from Round 2 (today's club BBB).
  await member('SW', 'BBB', 'G', 7, [['AAA', -1000, -250], ['BBB', -250, 5000]]);
  // Late joiner: CCC from Round 3.
  await member('LATE', 'CCC', 'C', 6, [['CCC', -150, 5000]]);
  // Departed after Round 1, never a game player.
  await w().roster('DEP', 'AAA', 'J', -1000, -250, 2);

  for (const [r, hours] of [[1, -300], [2, -200], [3, -100]] as const) {
    const round = await w().round(r);
    roundIds.push(round);
    turns[`${r}.1`] = await w().turn(round, 1, hours);
    turns[`${r}.2`] = await w().turn(round, 2, hours + 10);
  }
  const schedule: [string, string, string, number][] = [['1.1', 'AAA', 'BBB', 1], ['1.2', 'CCC', 'DDD', 1], ['2.1', 'AAA', 'CCC', 2], ['2.2', 'BBB', 'DDD', 2]];
  for (const [turn, home, away, round] of schedule) {
    const game = await w().game(turns[turn]!, home, away, { home: 85, away: 70 + round * 4 });
    for (const club of [home, away]) {
      for (const [i, code] of squad(club, round).entries()) await w().line(game, code, club, club === home, pirLine(((i * 7 + round * 3) % 25) - 3));
    }
  }
  await w().game(turns['2.2']!, 'AAA', 'DDD', { outcome: 'POSTPONED' });
  await w().game(turns['3.1']!, 'AAA', 'BBB');
  await w().game(turns['3.2']!, 'CCC', 'DDD');
  await c.query(`UPDATE elg_games g SET tip_off_at = t.lock_at FROM turn_games tg JOIN turns t ON t.id = tg.turn_id WHERE tg.game_code = g.game_code`);
  await w().settings(roundIds[0]!, turns['1.1']!, 'TRADES_OPEN');
}

async function snapshot() {
  return {
    locks: await rows(c, `SELECT id, lock_at FROM turns ORDER BY id`),
    tips: await rows(c, `SELECT game_code, tip_off_at FROM elg_games ORDER BY game_code`),
    players: await rows(c, `SELECT id, team_code, active, player_code, initial_value FROM players WHERE id <= $1 ORDER BY id`, [ids['LATE']]),
    stats: await one(c, `SELECT count(*)::int AS n, sum(points)::int AS pts, sum(turnovers)::int AS tov FROM elg_player_game_stats`),
  };
}

beforeAll(async () => {
  c = connect(url);
  await c.connect();
  await c.query('DROP SCHEMA IF EXISTS f27_sim CASCADE');
  await c.query('DROP TABLE IF EXISTS sim_saved_state'); // left by the first version of the simulation
  await reset(c);
  world = new World(c);
  await season();
  before = await snapshot();
  db = (await import('../src/db.js')).prisma;
  const { runSimulation } = await import('../src/sim/run.js');
  saveOriginalState = (await import('../src/sim/world.js')).saveOriginalState;
  run = (seed = 27) => runSimulation(db, {} as EuroleagueApi, { seed, sync: false, report: async () => undefined });
  report = await runSimulation(db, {} as EuroleagueApi, {
    seed: 27,
    sync: false,
    report: async (p, message) => {
      progress.push({ progress: p, message });
    },
  });
}, 180_000);

afterAll(async () => {
  await c.end();
  await db?.$disconnect();
});

describe('the season simulation', () => {
  it('plays every Turn with final stats and stops at the first without', async () => {
    expect(report.endedAt).toEqual({ round: 3, turn: 1, status: 'TRADES_OPEN' });
    expect(report.paused).toBe(false);
    expect(report.rounds.map((r) => [r.round, r.turns])).toEqual([[1, 2], [2, 2], [3, 0]]);
    const statuses = await rows<{ status: string }>(c, `SELECT status FROM rounds ORDER BY number`);
    expect(statuses.map((r) => r.status)).toEqual(['COMPLETED', 'COMPLETED', 'UPCOMING']);
    expect(report.warnings.some((m) => m.startsWith('Round 3 Turn 1: its lock time has passed'))).toBe(true);
  });

  it('completes a Round with a postponed game', async () => {
    const postponed = await rows(c, `SELECT 1 FROM turn_games WHERE turn_id = $1 AND outcome = 'POSTPONED'`, [turns['2.2']]);
    expect(postponed).toHaveLength(1);
    expect((await one<{ status: string }>(c, `SELECT status FROM turns WHERE id = $1`, [turns['2.2']])).status).toBe('COMPLETED');
  });

  it('creates 10 sim users and 2 teams for every account that can sign in', async () => {
    expect((await one<{ n: number }>(c, `SELECT count(*)::int AS n FROM users WHERE email LIKE 'sim%@example.com' AND role = 'USER'`)).n).toBe(10);
    const perUser = await rows<{ n: number }>(c, `SELECT count(*)::int AS n FROM userteams GROUP BY user_id`);
    expect(perUser).toHaveLength(13);
    expect(perUser.every((r) => r.n === 2)).toBe(true);
    expect(report.users).toHaveLength(13);
    expect(report.users).toContain('player1@example.com');
    expect(report.manual).toEqual([]);
    const inactive = await rows(c, `SELECT 1 FROM userteams u JOIN users x ON x.id = u.user_id WHERE x.status = 'INACTIVE' OR x.email = 'unverified@example.com'`);
    expect(inactive).toEqual([]);
  });

  it('reports its progress up to 98% at the last Turn it plays, then 100%', () => {
    const completed = progress.filter((p) => p.message?.endsWith('completed.'));
    expect(completed.at(-1)?.progress).toBe(98);
    expect(progress.at(-1)?.progress).toBe(100);
  });

  it('saves every team, and every save keeps the rules', async () => {
    expect(report.rounds.every((r) => r.refusedSaves === 0)).toBe(true);
    expect(report.rounds[0]!.teamsSaved).toBeGreaterThanOrEqual(26);
    const trades = await one<{ max: number | null }>(c, `SELECT max(trades_used)::int AS max FROM userteam_rounds WHERE round_id = ANY($1)`, [roundIds.slice(1)]);
    expect(trades.max ?? 0).toBeLessThanOrEqual(4);
    expect(report.rounds.slice(1).some((r) => r.trades > 0)).toBe(true);
  });

  it('never moves a player up in Turn 2 whose club played in Turn 1', async () => {
    const moved = await rows(
      c,
      `WITH t AS (SELECT r.number AS round, t1.id AS t1, t2.id AS t2 FROM rounds r
                    JOIN turns t1 ON t1.round_id = r.id AND t1.number = 1 JOIN turns t2 ON t2.round_id = r.id AND t2.number = 2
                   WHERE r.status = 'COMPLETED'),
            played AS (SELECT t.t1, unnest(ARRAY[g.home_code, g.away_code]) AS club
                         FROM t JOIN turn_games tg ON tg.turn_id = t.t1 JOIN elg_games g ON g.game_code = tg.game_code),
            l1 AS (SELECT t.t1, ut.userteam_id, (s->>'playerId')::int AS pid, s->>'role' AS role
                     FROM t JOIN userteam_turns ut ON ut.turn_id = t.t1, jsonb_array_elements(ut.lineup->'slots') s),
            l2 AS (SELECT t.t1, ut.userteam_id, (s->>'playerId')::int AS pid, s->>'role' AS role
                     FROM t JOIN userteam_turns ut ON ut.turn_id = t.t2, jsonb_array_elements(ut.lineup->'slots') s)
       SELECT l1.userteam_id, l1.pid FROM l1 JOIN l2 USING (t1, userteam_id, pid) JOIN players p ON p.id = l1.pid
        WHERE p.position <> 'HC' AND p.team_code IN (SELECT club FROM played WHERE played.t1 = l1.t1) AND array_position(ARRAY['STARTER','SIXTH','BENCH'], l2.role) < array_position(ARRAY['STARTER','SIXTH','BENCH'], l1.role)`,
    );
    expect(moved).toEqual([]);
    expect(report.rounds.reduce((n, r) => n + r.swaps, 0)).toBeGreaterThan(0);
  });

  it('scores and prices match the independent checks', async () => {
    expect(report.rounds.slice(0, 2).map((r) => r.checks)).toEqual(['OK', 'OK']);
    expect(report.rounds[0]!.leader).not.toBeNull();
    const total = await one<{ s: string }>(c, `SELECT sum(abs(score))::text AS s FROM userteam_turns`);
    expect(Number(total.s)).toBeGreaterThan(0);
  });

  it('the checks catch a wrong team score and a wrong price', async () => {
    const { checkTurn, checkRoundPrices } = await import('../src/sim/checks.js');
    // Round 1 Turn 2 (CCC-DDD): no switch touches it, so it still checks clean with today's clubs.
    const turn = turns['1.2']!;
    expect(await checkTurn(db, turn)).toMatchObject({ mismatches: 0 });
    const team = await one<{ userteam_id: number }>(c, `SELECT userteam_id FROM userteam_turns WHERE turn_id = $1 ORDER BY userteam_id LIMIT 1`, [turn]);
    await c.query(`UPDATE userteam_turns SET score = score + 1 WHERE turn_id = $1 AND userteam_id = $2`, [turn, team.userteam_id]);
    try {
      expect(await checkTurn(db, turn)).toMatchObject({ mismatches: 1 });
    } finally {
      await c.query(`UPDATE userteam_turns SET score = score - 1 WHERE turn_id = $1 AND userteam_id = $2`, [turn, team.userteam_id]);
    }
    // Prices of Round 2 against "before" prices that are each 1.0 higher: every priced player whose price moved is off.
    const priced = await rows<{ id: number; price_before: string }>(c, `SELECT player_id AS id, price_before FROM players_statistics WHERE round_id = $1`, [roundIds[1]]);
    const exact = new Map(priced.map((p) => [p.id, p.price_before === null ? null : Number(p.price_before)]));
    const prices = await checkRoundPrices(db, roundIds[1]!, exact);
    const off = await checkRoundPrices(db, roundIds[1]!, new Map([...exact].map(([id, p]) => [id, p === null ? null : p + 1])));
    // After the run the clubs are today's again, so only compare: the shifted snapshot must be worse.
    expect(off.bad).toBeGreaterThan(prices.bad);
  });

  it('puts every time, club, active flag and coach code back, and drops the scratch table', async () => {
    const after = await snapshot();
    expect(after).toEqual(before);
    expect((await one<{ t: string | null }>(c, `SELECT to_regclass('f27_sim.saved_state')::text AS t`)).t).toBeNull();
  });

  it('leaves the late joiner at his initial value (no DNP before he joined)', async () => {
    const late = await one<{ price: string; initial_value: string }>(c, `SELECT price, initial_value FROM players WHERE id = $1`, [ids['LATE']]);
    expect(late.price).toBe(late.initial_value);
    expect(await rows(c, `SELECT 1 FROM players_performance WHERE player_id = $1`, [ids['LATE']])).toEqual([]);
  });

  it('adds the departed player inactive and unpriced, and never buys him', async () => {
    expect(report.departedAdded).toEqual(['DEP']);
    const dep = await one<{ id: number; active: boolean; price: string | null }>(c, `SELECT id, active, price FROM players WHERE player_code = 'DEP'`);
    expect(dep).toMatchObject({ active: false, price: null });
    expect(await rows(c, `SELECT 1 FROM userteam_slots WHERE player_id = $1`, [dep.id])).toEqual([]);
    expect(await rows(c, `SELECT 1 FROM userteam_turns ut, jsonb_array_elements(ut.lineup->'slots') s WHERE (s->>'playerId')::int = $1`, [dep.id])).toEqual([]);
    expect(report.unpriced).toEqual(['DEP DEP']);
  });

  it('scored the old coach\'s games on the club\'s coach row in Round 1', async () => {
    const perf = await rows(c, `SELECT 1 FROM players_performance WHERE player_id = $1 AND round_id = $2`, [ids['NEWC'], roundIds[0]]);
    expect(perf).toHaveLength(1);
    expect((await one<{ player_code: string }>(c, `SELECT player_code FROM players WHERE id = $1`, [ids['NEWC']])).player_code).toBe('NEWC');
  });

  describe('a run stopped halfway (Ctrl+C)', () => {
    it('stops between Turns, puts everything back and leaves no scratch schema', async () => {
      const { runSimulation } = await import('../src/sim/run.js');
      const stop = new AbortController();
      const stopped = runSimulation(db, {} as EuroleagueApi, {
        seed: 5,
        sync: false,
        signal: stop.signal,
        report: async (_p, message) => {
          if (message?.startsWith('Round 1 Turn 1 completed')) stop.abort();
        },
      });
      await expect(stopped).rejects.toThrow(/stopped/i);
      expect(await snapshot()).toEqual(before);
      expect(await rows(c, `SELECT 1 FROM pg_namespace WHERE nspname = 'f27_sim'`)).toEqual([]);
    });
  });

  describe('a run whose job was marked failed meanwhile', () => {
    it('stops at its next step and leaves the originals to whoever took over', async () => {
      const { runSimulation } = await import('../src/sim/run.js');
      const { restoreOriginalState } = await import('../src/sim/world.js');
      let ours = true;
      const stopped = runSimulation(db, {} as EuroleagueApi, {
        seed: 5,
        sync: false,
        stillOurs: async () => ours,
        report: async (_p, message) => {
          if (message?.startsWith('Round 1 Turn 1 completed')) ours = false;
        },
      });
      await expect(stopped).rejects.toThrow(/marked failed/i);
      expect(await rows(c, `SELECT 1 FROM pg_namespace WHERE nspname = 'f27_sim'`)).toHaveLength(1);
      expect(await restoreOriginalState(db, 'E2026')).toBe(true);
      expect(await snapshot()).toEqual(before);
    });
  });

  describe('a second run', () => {
    let second: SimReport;
    beforeAll(async () => {
      // A run that stopped halfway: its scratch table holds the originals, and a lock is still shifted.
      await saveOriginalState(db, 'E2026');
      await c.query(`UPDATE turns SET lock_at = lock_at + interval '5 days' WHERE id = $1`, [turns['1.1']]);
      second = await run(28);
    }, 180_000);

    it('reuses the users and teams', async () => {
      expect((await one<{ n: number }>(c, `SELECT count(*)::int AS n FROM users`)).n).toBe(15);
      expect((await one<{ n: number }>(c, `SELECT count(*)::int AS n FROM userteams`)).n).toBe(26);
      expect(second.rounds.every((r) => r.refusedSaves === 0)).toBe(true);
      expect(second.endedAt).toEqual(report.endedAt);
    });

    it('restores the leftover scratch table first', async () => {
      expect(await snapshot()).toEqual(before);
      expect(second.warnings.some((m) => m.startsWith('A previous run had stopped halfway'))).toBe(true);
    });
  });

  describe('a team its owner plays', () => {
    const team = (id: number) => one<{ name: string; version: number; saved: boolean; slots: number }>(
      c,
      `SELECT name, version, first_saved_at IS NOT NULL AS saved, (SELECT count(*)::int FROM userteam_slots s WHERE s.userteam_id = u.id) AS slots FROM userteams u WHERE id = $1`,
      [id],
    );
    const lineup = (id: number) => rows(c, `SELECT slot, role, player_id FROM userteam_slots WHERE userteam_id = $1 ORDER BY slot`, [id]);
    let mine: number;
    let other: number;
    beforeAll(async () => {
      [mine, other] = (await rows<{ id: number }>(c, `SELECT t.id FROM userteams t JOIN users u ON u.id = t.user_id WHERE u.email = 'admin1@example.com' ORDER BY t.team_number`)).map((r) => r.id) as [number, number];
    });

    it('is emptied by the reset, then left alone, while the second team is played', async () => {
      const { runSimulation } = await import('../src/sim/run.js');
      const start = await team(mine);
      const result = await runSimulation(db, {} as EuroleagueApi, { seed: 27, sync: false, manual: [mine], report: async () => undefined });
      expect(result.manual).toEqual([start.name]);
      expect(await team(mine)).toEqual({ name: start.name, version: start.version + 1, saved: false, slots: 0 });
      expect(await team(other)).toMatchObject({ saved: true, slots: 11 });
    }, 180_000);

    it('keeps the lineup its owner saved, and scores it', async () => {
      const { runSimulation } = await import('../src/sim/run.js');
      let saved: unknown;
      await runSimulation(db, {} as EuroleagueApi, {
        seed: 27,
        sync: false,
        manual: [mine],
        report: async (_p, message) => {
          if (message !== 'Round 1 Turn 2 completed.') return;
          // The owner saves a team between two Rounds (here: a copy of the second team's lineup).
          await c.query(`INSERT INTO userteam_slots (userteam_id, slot, position, role, player_id) SELECT $1, slot, position, role, player_id FROM userteam_slots WHERE userteam_id = $2`, [mine, other]);
          await c.query(
            `UPDATE userteams m SET first_saved_at = now(), joined_round_id = $3, captain_player_id = o.captain_player_id, bank = o.bank FROM userteams o WHERE m.id = $1 AND o.id = $2`,
            [mine, other, roundIds[1]],
          );
          saved = await lineup(mine);
        },
      });
      expect(saved).toHaveLength(11);
      expect(await lineup(mine)).toEqual(saved);
      const scored = await rows<{ score: string | null }>(c, `SELECT ut.score FROM userteam_turns ut JOIN turns t ON t.id = ut.turn_id WHERE ut.userteam_id = $1 AND t.round_id = $2`, [mine, roundIds[1]]);
      expect(scored).toHaveLength(2);
      expect(scored.every((r) => r.score !== null)).toBe(true);
    }, 180_000);

    it('stops before the reset when the team does not exist', async () => {
      const { runSimulation } = await import('../src/sim/run.js');
      const start = await lineup(other);
      await expect(runSimulation(db, {} as EuroleagueApi, { seed: 27, sync: false, manual: [999_999], report: async () => undefined })).rejects.toThrow(/no team/i);
      expect(await lineup(other)).toEqual(start);
      await expect(snapshot()).resolves.toEqual(before);
    });

    it('is found by its name, whatever the case', async () => {
      const { findTeamsByName } = await import('../src/sim/managers.js');
      const { name } = await team(mine);
      expect(await findTeamsByName(db, [name.toUpperCase()])).toEqual([mine]);
      await expect(findTeamsByName(db, ['No Such Team'])).rejects.toThrow('There is no team called "No Such Team".');
    });
  });

  describe('a run with pauses', () => {
    type Sim = typeof import('../src/sim/run.js');
    let sim: Sim;
    let mine: number;
    let other: number;
    const quiet = async () => undefined;
    const start = (options: Partial<Parameters<Sim['runSimulation']>[2]> = {}) =>
      sim.runSimulation(db, {} as EuroleagueApi, { seed: 27, sync: false, manual: [mine], pauses: true, report: quiet, ...options });
    const go = (options: Partial<Parameters<Sim['continueSimulation']>[1]> = {}) => sim.continueSimulation(db, { report: quiet, ...options });
    /** The three moves of a Turn: Live games, Check results, the next open mode. */
    const playTurn = async () => (await go(), await go(), go());
    /** What an owner can change, for every team. */
    const allTeams = () =>
      rows(c, `SELECT t.id, t.captain_player_id, t.bank, t.formation, (SELECT jsonb_agg(jsonb_build_array(s.slot, s.role, s.player_id) ORDER BY s.slot) FROM userteam_slots s WHERE s.userteam_id = t.id) AS slots FROM userteams t ORDER BY t.id`);
    /** The owner's second team, saved as it is through the app's own save code. */
    const saveOther = async () => {
      const { findOwnTeam, savedDraft } = await import('../src/userteams/state.js');
      const { saveTeam } = await import('../src/userteams/save.js');
      const { user_id } = await one<{ user_id: number }>(c, `SELECT user_id FROM userteams WHERE id = $1`, [other]);
      const team = await findOwnTeam(user_id, other);
      return saveTeam(user_id, other, { ...savedDraft(team), baseVersion: team.version });
    };
    /** The owner's team, picked and saved through the app's own save code. */
    const saveMine = async () => {
      const { buildContext, findOwnTeam, teamSetup } = await import('../src/userteams/state.js');
      const { saveTeam } = await import('../src/userteams/save.js');
      const { createRandom, initialTeam } = await import('../src/sim/decide.js');
      const { emptyDraft } = await import('../src/shared/team-rules.js');
      const { user_id } = await one<{ user_id: number }>(c, `SELECT user_id FROM userteams WHERE id = $1`, [mine]);
      const team = await findOwnTeam(user_id, mine);
      const { ctx } = await buildContext(team, await teamSetup(team), null);
      const market = await db.player.findMany({ select: { id: true, position: true, teamCode: true, price: true, active: true } });
      const players = new Map(market.map((p) => [p.id, { ...p, price: p.price === null ? null : Number(p.price) }]));
      const { draft } = initialTeam(emptyDraft(team.version), { ...ctx, players }, createRandom(3));
      return saveTeam(user_id, mine, { ...draft, baseVersion: team.version });
    };
    type TeamRow = { id: number; slots: [number, string, number][] | null };
    const others = (teams: unknown) => (teams as TeamRow[]).filter((t) => t.id !== mine);
    const own = (teams: unknown) => (teams as TeamRow[]).find((t) => t.id === mine);
    /** Players each team has now and hadn't before: its trades. */
    const bought = (from: unknown, to: unknown) =>
      others(to).map((t) => {
        const had = new Set((others(from).find((x) => x.id === t.id)?.slots ?? []).map((s) => s[2]));
        return (t.slots ?? []).filter((s) => !had.has(s[2])).length;
      });
    /** The lineup each team was locked with. */
    const lockedSlots = (turn: string) =>
      rows(
        c,
        `SELECT userteam_id AS id, (SELECT jsonb_agg(jsonb_build_array((s->>'slot')::int, s->>'role', (s->>'playerId')::int) ORDER BY (s->>'slot')::int) FROM jsonb_array_elements(lineup->'slots') s) AS slots
           FROM userteam_turns WHERE turn_id = $1 ORDER BY userteam_id`,
        [turns[turn]],
      );
    const slotsOf = (teams: unknown) => (teams as TeamRow[]).map(({ id, slots }) => ({ id, slots }));
    const game = () => one<{ status: string; turn: number }>(c, `SELECT status, current_turn_id AS turn FROM game_settings`);
    const scratch = async () => (await rows(c, `SELECT 1 FROM pg_namespace WHERE nspname = 'f27_sim'`)).length === 1;
    const scoreOfMine = async (turn: string) => (await rows<{ score: string | null }>(c, `SELECT score FROM userteam_turns WHERE userteam_id = $1 AND turn_id = $2`, [mine, turns[turn]]))[0]?.score;

    beforeAll(async () => {
      sim = await import('../src/sim/run.js');
      [mine, other] = (await rows<{ id: number }>(c, `SELECT t.id FROM userteams t JOIN users u ON u.id = t.user_id WHERE u.email = 'admin1@example.com' ORDER BY t.team_number`)).map((r) => r.id) as [number, number];
    });

    it('waits at the first open phase, with no team saved yet and the lock far off', async () => {
      const first = await start();
      expect(first).toMatchObject({ paused: true, endedAt: { round: 1, turn: 1, status: 'TRADES_OPEN' } });
      expect(first.rounds.map((r) => [r.round, r.turns])).toEqual([[1, 0]]);
      expect(await scratch()).toBe(true);
      const { saved } = await one<{ saved: number }>(c, `SELECT count(*)::int AS saved FROM userteams WHERE first_saved_at IS NOT NULL`);
      expect(saved).toBe(0); // the simulated teams pick theirs on the next Continue
      const { days } = await one<{ days: number }>(c, `SELECT extract(epoch FROM lock_at - now())::float8 / 86400 AS days FROM turns WHERE id = $1`, [turns['1.1']]);
      expect(days).toBeGreaterThan(29);
    }, 180_000);

    it('is not thrown away by a plain run', async () => {
      await expect(run()).rejects.toThrow(/paused at Round 1 Turn 1/);
      expect(await scratch()).toBe(true);
      expect(await game()).toEqual({ status: 'TRADES_OPEN', turn: turns['1.1'] });
    });

    it('makes one move per Continue: Live games, Check results, then the evaluation and the next open mode', async () => {
      await saveMine();
      const atOpen = await allTeams();
      expect(own(atOpen)?.slots).toHaveLength(11);
      expect(others(atOpen).every((t) => t.slots === null)).toBe(true);
      const { turnScores } = await import('../src/engine/live-scores.js');
      const look = async () => {
        const scores = await turnScores(turns['1.1']!);
        const { ended } = await one<{ ended: number }>(c, `SELECT count(*)::int AS ended FROM turn_games WHERE turn_id = $1 AND final_at IS NOT NULL`, [turns['1.1']]);
        return { ...(await game()), live: Object.values(scores.players).filter((p) => p.base !== null).length, final: scores.final, ended };
      };

      const live = await go();
      expect(live).toMatchObject({ paused: true, endedAt: { round: 1, turn: 1, status: 'GAME_LOCKED' } });
      const inLive = await look();
      expect(inLive).toMatchObject({ status: 'GAME_LOCKED', turn: turns['1.1'], final: false, ended: 0 });
      expect(inLive.live).toBeGreaterThanOrEqual(22);
      // Every other team picked its players before the lock; the owner's is as they saved it.
      const atLock = await allTeams();
      expect(own(atLock)).toEqual(own(atOpen));
      expect(others(atLock)).toHaveLength(25);
      expect(others(atLock).every((t) => t.slots?.length === 11)).toBe(true);
      expect(await lockedSlots('1.1')).toEqual(slotsOf(atLock));
      expect(live.rounds[0]).toMatchObject({ teamsSaved: 25, refusedSaves: 0 });
      await expect(saveOther()).rejects.toThrow(/locked/i);

      const check = await go();
      expect(check).toMatchObject({ paused: true, endedAt: { round: 1, turn: 1, status: 'CHECK_LIVE_SCORES' } });
      const inCheck = await look();
      expect(inCheck).toMatchObject({ status: 'CHECK_LIVE_SCORES', turn: turns['1.1'], final: false, ended: 1 });
      expect(inCheck.live).toBeGreaterThanOrEqual(22);
      expect(await allTeams()).toEqual(atLock);
      await expect(saveOther()).rejects.toThrow(/locked/i);
      expect(await scoreOfMine('1.1')).toBeNull(); // nothing is evaluated before the next Continue

      // Nobody moves when the next mode opens: that waits for the owner's Continue.
      const evaluated: { score: string | null | undefined; status: string; teams: unknown }[] = [];
      const next = await go({
        report: async (_p, message) => {
          if (message === 'Round 1 Turn 1 completed.') evaluated.push({ score: await scoreOfMine('1.1'), status: (await game()).status, teams: await allTeams() });
        },
      });
      expect(evaluated).toEqual([{ score: expect.any(String), status: 'SUBS_OPEN', teams: atLock }]);
      expect(next).toMatchObject({ paused: true, endedAt: { round: 1, turn: 2, status: 'SUBS_OPEN' } });
      expect(next.rounds.map((r) => [r.round, r.turns, r.checks])).toEqual([[1, 1, 'OK']]);
      expect(await allTeams()).toEqual(atLock);
    }, 180_000);

    it('moves the teams once when the step to Live games stops between their moves and the lock', async () => {
      const { showLiveGames } = await import('../src/sim/world.js');
      const atOpen = await allTeams();
      const stop = new AbortController();
      await expect(
        go({
          signal: stop.signal,
          report: async (_p, message) => {
            if (message?.endsWith('making their moves…')) stop.abort(); // takes effect at the next step, the lock
          },
        }),
      ).rejects.toThrow(/stopped/i);
      const moved = await allTeams();
      expect(moved).not.toEqual(atOpen);
      expect(own(moved)).toEqual(own(atOpen));
      expect(bought(atOpen, moved).every((n) => n === 0)).toBe(true); // swaps only: substitutions are open
      expect((await game()).status).toBe('SUBS_OPEN');
      await showLiveGames(db, turns['1.2']!); // the live scores are in, the lock was never made
      expect(await go()).toMatchObject({ paused: true, endedAt: { round: 1, turn: 2, status: 'GAME_LOCKED' } });
      expect(await allTeams()).toEqual(moved);
      expect(await lockedSlots('1.2')).toEqual(slotsOf(moved));
      expect(await rows(c, `SELECT 1 FROM userteam_turns WHERE turn_id = $1`, [turns['1.2']])).toHaveLength(26);
    }, 180_000);

    it('keeps its place when a step is stopped, and goes on from there', async () => {
      await go(); // Check results
      const stop = new AbortController();
      await expect(
        go({
          signal: stop.signal,
          report: async (_p, message) => {
            if (message === 'Round 1 Turn 2 completed.') stop.abort();
          },
        }),
      ).rejects.toThrow(/stopped/i);
      expect(await scratch()).toBe(true);
      expect(await game()).toEqual({ status: 'TRADES_OPEN', turn: turns['2.1'] });
      const next = await go(); // the next mode was not opened yet: no lock
      expect(next).toMatchObject({ paused: true, endedAt: { round: 2, turn: 1, status: 'TRADES_OPEN' } });
      expect(next.rounds.map((r) => [r.round, r.turns, r.checks])).toEqual([[1, 2, 'OK'], [2, 0, 'OK']]);
      expect(next.rounds[0]!.leader).not.toBeNull();
      expect(next.warnings).toEqual([]);
    }, 180_000);

    it('lets the other teams trade on Continue, at most 4 players each, before the lock', async () => {
      const atOpen = await allTeams();
      const live = await go();
      expect(live).toMatchObject({ paused: true, endedAt: { round: 2, turn: 1, status: 'GAME_LOCKED' } });
      const atLock = await allTeams();
      expect(own(atLock)).toEqual(own(atOpen));
      const trades = bought(atOpen, atLock);
      expect(Math.max(...trades)).toBeGreaterThan(0);
      expect(Math.max(...trades)).toBeLessThanOrEqual(4);
      expect(live.rounds[1]).toMatchObject({ round: 2, trades: trades.reduce((n, t) => n + t, 0), refusedSaves: 0 });
      expect((atLock as { bank: string }[]).every((t) => Number(t.bank) >= 0)).toBe(true);
      expect(await lockedSlots('2.1')).toEqual(slotsOf(atLock));
    }, 180_000);

    it('goes on when the Turn was completed outside the simulation', async () => {
      const { completeTurn } = await import('../src/engine/sql.js');
      await c.query(`UPDATE game_settings SET status = 'CHECK_LIVE_SCORES'`);
      await completeTurn(db, turns['2.1']!);
      const next = await go();
      expect(next).toMatchObject({ paused: true, endedAt: { round: 2, turn: 2, status: 'SUBS_OPEN' } });
      expect(next.rounds[1]).toMatchObject({ round: 2, turns: 1, checks: 'OK' });
    }, 180_000);

    it('ends where the real game stands, with everything put back', async () => {
      await go();
      await go();
      const atCheck = await allTeams();
      const last = await go();
      expect(last).toMatchObject({ paused: false, endedAt: report.endedAt });
      // No Continue follows here, so the other teams make their trades right away.
      const trades = bought(atCheck, await allTeams());
      expect(Math.max(...trades)).toBeGreaterThan(0);
      expect(Math.max(...trades)).toBeLessThanOrEqual(4);
      expect(own(await allTeams())).toEqual(own(atCheck));
      expect(last.rounds.map((r) => [r.round, r.turns, r.checks])).toEqual([[1, 2, 'OK'], [2, 2, 'OK'], [3, 0, 'OK']]);
      expect(last.rounds.every((r) => r.refusedSaves === 0)).toBe(true);
      expect(await scratch()).toBe(false);
      expect(await snapshot()).toEqual(before);
      await expect(go()).rejects.toThrow('No simulation is paused');
    }, 180_000);

    it('can be ended halfway: the originals come back and the game stays where it is', async () => {
      await start();
      await playTurn();
      const ended = await sim.endSimulation(db, { report: quiet });
      expect(ended).toMatchObject({ paused: false, endedAt: { round: 1, turn: 2, status: 'SUBS_OPEN' } });
      expect(ended.rounds.map((r) => [r.round, r.turns])).toEqual([[1, 1]]);
      expect(await scratch()).toBe(false);
      expect(await snapshot()).toEqual(before);
      await expect(sim.endSimulation(db, { report: quiet })).rejects.toThrow('No simulation is paused');
    }, 180_000);

    it.each([
      ['Live games', 1, 'GAME_LOCKED'],
      ['Check results', 2, 'CHECK_LIVE_SCORES'],
    ])('can be ended in %s', async (_name, moves, status) => {
      await start();
      for (let i = 0; i < moves; i++) await go();
      expect(await sim.endSimulation(db, { report: quiet })).toMatchObject({ paused: false, endedAt: { round: 1, turn: 1, status } });
      expect(await scratch()).toBe(false);
      expect(await snapshot()).toEqual(before);
    }, 180_000);

    it('starts again from Round 1 only when asked to, also from Check results', async () => {
      await start();
      await go();
      await go();
      const again = await start({ restart: true });
      expect(again).toMatchObject({ paused: true, endedAt: { round: 1, turn: 1, status: 'TRADES_OPEN' }, warnings: [] });
      expect(await rows(c, `SELECT 1 FROM userteam_turns`)).toEqual([]);
      expect(await rows(c, `SELECT 1 FROM turn_games WHERE final_at IS NOT NULL`)).toEqual([]);
      await sim.endSimulation(db, { report: quiet });
      expect(await snapshot()).toEqual(before);
    }, 180_000);

    // Last: these users stay in the test database.
    describe('users added while it waits', () => {
      const LOAD = `u.email LIKE '%@load.example.com'`;
      const add = (count: number, options: Partial<Parameters<Sim['addUsers']>[2]> = {}) => sim.addUsers(db, count, { report: quiet, ...options });
      const perUser = () =>
        rows<{ id: number; teams: number; saved: number }>(
          c,
          `SELECT u.id, count(t.id)::int AS teams, count(t.first_saved_at)::int AS saved FROM users u LEFT JOIN userteams t ON t.user_id = u.id WHERE ${LOAD} GROUP BY u.id ORDER BY u.id`,
        );
      const loadFile = () => join(process.env['F27_SIM_PASSWORD_FILE']!, '..', 'f27-load-users.txt');

      it('is refused without a paused run and creates nobody', async () => {
        await expect(add(1)).rejects.toThrow('No simulation is paused');
        expect(await perUser()).toEqual([]);
      });

      it('creates them with 1 or 2 teams, and one password that shows only in the file', async () => {
        await start();
        await playTurn();
        await expect(add(1)).rejects.toThrow(/Trades open/); // substitutions are open
        await expect(go({ newUsers: 1 })).rejects.toThrow(/Trades open/);
        expect((await game()).status).toBe('SUBS_OPEN');
        await playTurn();
        const result = await add(12);
        expect(result).toMatchObject({ paused: true, endedAt: { round: 2, turn: 1, status: 'TRADES_OPEN' }, loadUsers: 12 });
        const users = await perUser();
        expect(users).toHaveLength(12);
        expect(users.every((u) => (u.teams === 1 || u.teams === 2) && u.saved === 0)).toBe(true);
        const newTeams = users.reduce((n, u) => n + u.teams, 0);
        expect(result.steps.at(-1)).toMatchObject({ kind: 'USERS', round: 2, turn: 1, users: 12, newTeams, teams: 26 + newTeams });

        const accounts = await rows<{ email: string; hash: string; reminders: boolean; marketing: boolean; role: string }>(
          c,
          `SELECT email, password_hash AS hash, round_reminders AS reminders, marketing_opt_in AS marketing, role FROM users u WHERE ${LOAD}`,
        );
        expect(accounts.every((a) => a.hash.startsWith('$argon2id$') && !a.reminders && !a.marketing && a.role === 'USER')).toBe(true);
        expect(existsSync(loadFile())).toBe(true);
        const lines = readFileSync(loadFile(), 'utf8').trim().split('\n').map((l) => l.split(',') as [string, string]);
        expect(lines.map(([email]) => email).sort()).toEqual(accounts.map((a) => a.email).sort());
        expect(new Set(lines.map(([, password]) => password)).size).toBe(1);
        expect(new Set((await rows<{ key: string }>(c, `SELECT name_key AS key FROM userteams`)).map((t) => t.key)).size).toBe(26 + newTeams);
        const { verify } = await import('@node-rs/argon2');
        expect(await verify(accounts.find((a) => a.email === lines[0]![0])!.hash, lines[0]![1])).toBe(true);
        const stored = JSON.stringify([result, await rows(c, `SELECT state FROM f27_sim.progress`)]);
        expect(lines.some(([, password]) => stored.includes(password))).toBe(false);
      }, 180_000);

      it('keeps those already made when it is stopped', async () => {
        const stop = new AbortController();
        await expect(
          add(20, {
            signal: stop.signal,
            report: async (_p, message) => {
              if (message === 'Adding users: 0/20') stop.abort();
            },
          }),
        ).rejects.toThrow(/stopped/i);
        const users = await perUser();
        expect(users).toHaveLength(32); // the stop takes effect after a whole batch, here all of them
        const { steps, managers } = (await one<{ state: { steps: { users?: number }[]; managers: { emails: string[] } } }>(c, `SELECT state FROM f27_sim.progress`)).state;
        expect(steps.at(-1)).toMatchObject({ kind: 'USERS', users: 20 });
        expect(managers.emails).toHaveLength(13); // the added users are found by their address, not listed
        // As a run paused before that change left it: the next step takes them out of the list.
        await c.query(`UPDATE f27_sim.progress SET state = jsonb_set(jsonb_set(state, '{managers,users,13}', $1::jsonb), '{managers,emails,13}', $2::jsonb)`, [String(users[0]!.id), '"old@load.example.com"']);
      }, 180_000);

      it('plays them from that Round on, with the late-join budget and clean checks, and times each step', async () => {
        const teams = (await perUser()).reduce((n, u) => n + u.teams, 0);
        const versions = async () => new Map((await rows<{ id: number; version: number }>(c, `SELECT id, version FROM userteams`)).map((t) => [t.id, t.version]));
        const atOpen = await versions();

        // A step that dies after the first 25 saves.
        const dying = go({
          atOnce: 25,
          report: async (_p, message) => {
            if (message?.endsWith('teams saved')) throw new Error('The server stopped.');
          },
        });
        await expect(dying).rejects.toThrow('The server stopped.');
        const halfway = await versions();
        const movedAlready = [...halfway].filter(([id, version]) => version !== atOpen.get(id)).map(([id]) => id);
        expect(movedAlready).toHaveLength(25);

        // A time for teams in which one team can't be saved: no lock without it.
        const { id: stuck } = await one<{ id: number }>(c, `SELECT t.id FROM userteams t JOIN users u ON u.id = t.user_id WHERE ${LOAD} AND t.first_saved_at IS NULL ORDER BY t.id LIMIT 1`);
        await c.query(`CREATE FUNCTION test_refuse_save() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.id = ${stuck} THEN RAISE EXCEPTION 'refused by the test'; END IF; RETURN NEW; END $$`);
        await c.query(`CREATE TRIGGER test_refuse_save BEFORE UPDATE ON userteams FOR EACH ROW EXECUTE FUNCTION test_refuse_save()`);
        try {
          await expect(go({ minutes: 0.02 })).rejects.toThrow(/Round 2 Turn 1: not locked, 1 of the simulated teams have no complete team/);
        } finally {
          await c.query(`DROP FUNCTION test_refuse_save() CASCADE`);
        }
        expect((await game()).status).toBe('TRADES_OPEN');

        const live = await go({ minutes: 0.02 });
        const { decisions, saves, period, moves, movedTeams } = live.steps.at(-1)!;
        expect(saves).toBeUndefined();
        expect(period).toMatchObject({ minutes: 0.02, opens: { count: movedTeams, failed: 0 }, changes: { failed: 0 }, failedAgain: 0 });
        expect(period!.saves.count).toBeGreaterThanOrEqual(1); // the team that was refused before
        expect(period!.changes.count).toBeGreaterThanOrEqual(11); // a new one: its players and coach one by one
        expect(moves).toBeGreaterThanOrEqual(decisions! + 0.02 * 60_000 - 2);
        // Nobody moved twice over the three tries.
        const atLock = await versions();
        expect([...atLock].filter(([id, version]) => version > atOpen.get(id)! + 1)).toEqual([]);
        expect(movedAlready.every((id) => atLock.get(id) === halfway.get(id))).toBe(true);
        const { state } = await one<{ state: { minutes?: number; movesStartedAt?: string } }>(c, `SELECT state FROM f27_sim.progress`);
        expect(state).toMatchObject({ minutes: 0.02 });
        expect(state.movesStartedAt).toBeUndefined();
        expect(await rows(c, `SELECT userteam_id FROM userteam_slots GROUP BY userteam_id HAVING count(*) <> 11 OR count(DISTINCT player_id) <> 11`)).toEqual([]);
        expect((await perUser()).every((u) => u.saved === u.teams)).toBe(true);
        expect(await rows(c, `SELECT 1 FROM userteam_turns WHERE turn_id = $1`, [turns['2.1']])).toHaveLength(25 + teams); // the owner's team was never saved
        const budgets = await rows<{ budget: string; bank: string }>(c, `SELECT t.budget, t.bank FROM userteams t JOIN users u ON u.id = t.user_id WHERE ${LOAD}`);
        expect(budgets.every((t) => Number(t.budget) > 100 && Number(t.bank) >= 0)).toBe(true);
        expect(live.steps.at(-1)).toMatchObject({ kind: 'LIVE', round: 2, turn: 1, moves: expect.any(Number), lock: expect.any(Number) });

        const check = await go();
        expect(check.steps.at(-1)).toMatchObject({ kind: 'CHECK', round: 2, turn: 1 });
        expect(check.steps.at(-1)).not.toHaveProperty('redis'); // none is set in the tests
        const next = await go();
        expect(next.rounds[1]).toMatchObject({ round: 2, turns: 1, checks: 'OK' });
        const evaluated = next.steps.at(-1)!;
        expect(evaluated).toMatchObject({ kind: 'EVALUATE', round: 2, turn: 1, evaluation: expect.any(Number), checks: expect.any(Number) });
        expect(evaluated.total).toBeGreaterThanOrEqual(evaluated.evaluation! + evaluated.checks! - 2);
        expect(evaluated.moves).toBeUndefined();
      }, 180_000);

      it('keeps the times in the last report, and their 1 or 2 teams in a new run', async () => {
        const users = await perUser();
        const live = await go({ atOnce: 20 });
        const { decisions, saves, moves } = live.steps.at(-1)!;
        expect(saves).toMatchObject({ atOnce: 20, failedAgain: 0 });
        expect(saves!.slowest).toBeGreaterThanOrEqual(saves!.typical);
        expect(moves).toBeGreaterThanOrEqual(decisions! + saves!.total - 2);
        await go();
        await go(); // where the real game stands: the run ends
        const again = await start();
        expect(again.steps).toEqual([]);
        expect(again.loadUsers).toBe(32);
        expect((await perUser()).map((u) => [u.id, u.teams])).toEqual(users.map((u) => [u.id, u.teams]));

        // New users with Continue: they join first, as a step of their own, and are locked with the others.
        await playTurn();
        await playTurn();
        const live2 = await go({ minutes: 0.02, newUsers: 7 });
        expect(live2).toMatchObject({ loadUsers: 39, endedAt: { round: 2, turn: 1, status: 'GAME_LOCKED' }, warnings: [] });
        const [joined, played] = live2.steps.slice(-2);
        expect(joined).toMatchObject({ kind: 'USERS', round: 2, turn: 1, users: 7 });
        const teams = users.reduce((n, u) => n + u.teams, 0) + joined!.newTeams!;
        expect(played).toMatchObject({ kind: 'LIVE', movedTeams: 25 + teams });
        expect((await perUser()).every((u) => u.saved === u.teams)).toBe(true);
        expect(await rows(c, `SELECT 1 FROM userteam_turns WHERE turn_id = $1`, [turns['2.1']])).toHaveLength(25 + teams);
        const ended = await sim.endSimulation(db, { report: quiet });
        expect(ended.paused).toBe(false);
        expect(ended.users).toHaveLength(13);
        expect(await snapshot()).toEqual(before);
      }, 180_000);
    });
  });
});
