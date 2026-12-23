// The season simulation's world (src/sim/world.ts) on the real schema: each Round's squads and coaches from the
// rosters, departed players, the moved times, and putting everything back exactly.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Db } from '../src/db.js';
import { clearDeadSimulation, heartbeat, markRunStarted, scratchExists, startHeartbeat } from '../src/sim/liveness.js';
import { addDepartedPlayers, applyRoundSquads, openTurn, PAUSED_OPEN_HOURS, restoreOriginalState, saveOriginalState } from '../src/sim/world.js';
import { connect, one, reset, rows, World, type Client } from './helpers.js';
import { testPrisma } from './prisma.js';

let c: Client;
let db: Db;
let w: World;

beforeAll(async () => {
  c = connect();
  await c.connect();
  db = testPrisma();
});
afterAll(async () => {
  await c.end();
  await db.$disconnect();
});
beforeEach(async () => {
  await c.query('DROP SCHEMA IF EXISTS f27_sim CASCADE');
  await c.query('DROP TABLE IF EXISTS sim_saved_state'); // left by the first version of the simulation
  await reset(c);
  w = new World(c);
});

/** Three Rounds (first locks 300, 200 and 100 hours ago), a switcher, a late joiner, a hand-locked inactive player, a coach change and a departed player. */
async function season() {
  const r1 = await w.round(1);
  const r2 = await w.round(2);
  const r3 = await w.round(3);
  const t = {
    r1t1: await w.turn(r1, 1, -300),
    r1t2: await w.turn(r1, 2, -280),
    r2t1: await w.turn(r2, 1, -200),
    r2t2: await w.turn(r2, 2, -180),
    r3t1: await w.turn(r3, 1, -100),
  };
  for (const [turn, home, away] of [[t.r1t1, 'AAA', 'BBB'], [t.r1t2, 'CCC', 'DDD'], [t.r2t1, 'AAA', 'CCC'], [t.r2t2, 'BBB', 'DDD'], [t.r3t1, 'AAA', 'DDD']] as const) {
    const code = await w.game(turn, home, away, { home: 80, away: 70 });
    await c.query(`UPDATE elg_games SET tip_off_at = (SELECT lock_at FROM turns WHERE id = $1) WHERE game_code = $2`, [turn, code]);
  }
  // Switcher: AAA until 250 h ago, then BBB (today's club BBB).
  const switcher = await w.player('S', 'BBB', 'G');
  await w.roster('S', 'AAA', 'J', -1000, -250, 1);
  await w.roster('S', 'BBB', 'J', -250, 5000, 1);
  // Late joiner: BBB from 150 h ago.
  const late = await w.player('L', 'BBB', 'F');
  await w.roster('L', 'BBB', 'J', -150, 5000, 2);
  // Hand-locked inactive (never plays), although on a roster.
  const kept = await w.player('K', 'AAA', 'C', 4, false);
  await c.query(`UPDATE players SET locked = true WHERE id = $1`, [kept]);
  await w.roster('K', 'AAA', 'J', -1000, 5000, 3);
  // AAA's coach row belongs to today's coach NEWC; OLDC coached until 250 h ago.
  const coach = await w.player('NEWC', 'AAA', 'HC');
  await w.roster('OLDC', 'AAA', 'E', -1000, -250);
  await w.roster('NEWC', 'AAA', 'E', -250, 5000);
  // Departed: AAA until 120 h ago, no game player. A pre-season cut never played a Round.
  await w.roster('D', 'AAA', 'J', -1000, -120, 2);
  await w.roster('X', 'CCC', 'J', -2000, -1500, 1);
  await w.settings(r1, t.r1t1, 'TRADES_OPEN');
  return { t, switcher, late, kept, coach };
}

const player = (id: number) =>
  one<{ team_code: string; active: boolean; player_code: string }>(c, `SELECT team_code, active, player_code FROM players WHERE id = $1`, [id]);
const snapshot = async () => ({
  turns: await rows(c, `SELECT id, lock_at FROM turns ORDER BY id`),
  games: await rows(c, `SELECT game_code, tip_off_at FROM elg_games ORDER BY game_code`),
  players: await rows(c, `SELECT id, team_code, active, player_code FROM players ORDER BY id`),
});

describe('the simulation world', () => {
  it('saves and restores times, clubs, active and coach codes exactly', async () => {
    const { t } = await season();
    const before = await snapshot();
    await saveOriginalState(db, 'E2026');
    await openTurn(db, t.r2t1);
    await applyRoundSquads(db, 'E2026', 2);
    expect(await snapshot()).not.toEqual(before);
    expect(await restoreOriginalState(db, 'E2026')).toBe(true);
    expect(await snapshot()).toEqual(before);
    expect((await one<{ t: string | null }>(c, `SELECT to_regclass('f27_sim.saved_state')::text AS t`)).t).toBeNull();
  });

  it('gives a switcher his old club before the switch Round and his new club from it', async () => {
    const { switcher } = await season();
    await saveOriginalState(db, 'E2026');
    await applyRoundSquads(db, 'E2026', 1);
    expect(await player(switcher)).toMatchObject({ team_code: 'AAA', active: true });
    const result = await applyRoundSquads(db, 'E2026', 2);
    expect(await player(switcher)).toMatchObject({ team_code: 'BBB', active: true });
    expect(result.switched).toBeGreaterThanOrEqual(0);
  });

  it('keeps a player who has not joined yet inactive, and activates him once he has', async () => {
    const { late } = await season();
    await saveOriginalState(db, 'E2026');
    await applyRoundSquads(db, 'E2026', 2);
    expect((await player(late)).active).toBe(false);
    await applyRoundSquads(db, 'E2026', 3);
    expect((await player(late)).active).toBe(true);
  });

  it('keeps a hand-locked inactive player inactive', async () => {
    const { kept } = await season();
    await saveOriginalState(db, 'E2026');
    for (const round of [1, 2, 3]) {
      await applyRoundSquads(db, 'E2026', round);
      expect((await player(kept)).active).toBe(false);
    }
  });

  it('shows each Round\'s coach on the club\'s coach row, and today\'s after the restore', async () => {
    const { coach } = await season();
    await saveOriginalState(db, 'E2026');
    const r1 = await applyRoundSquads(db, 'E2026', 1);
    expect(await player(coach)).toMatchObject({ player_code: 'OLDC', team_code: 'AAA', active: true });
    expect(r1.coachesSwapped).toBe(1);
    await applyRoundSquads(db, 'E2026', 2);
    expect((await player(coach)).player_code).toBe('NEWC');
    await applyRoundSquads(db, 'E2026', 1);
    await restoreOriginalState(db, 'E2026');
    expect((await player(coach)).player_code).toBe('NEWC');
  });

  it('adds departed players once, inactive and unpriced, never coaches or pre-season cuts', async () => {
    await season();
    const first = await addDepartedPlayers(db, 'E2026');
    expect(first.added).toEqual(['D']);
    const d = await one<Record<string, unknown>>(c, `SELECT * FROM players WHERE player_code = 'D'`);
    expect(d).toMatchObject({ team_code: 'AAA', position: 'F', active: false, price: null, initial_value: null, locked: false });
    expect((await addDepartedPlayers(db, 'E2026')).added).toEqual([]);
    expect(await rows(c, `SELECT 1 FROM players WHERE player_code IN ('OLDC', 'X')`)).toEqual([]);
  });

  it('opens a Turn: its lock in the future, later Turns after it, earlier ones in the past, tip-offs after each lock', async () => {
    const { t } = await season();
    await saveOriginalState(db, 'E2026');
    await openTurn(db, t.r2t1);
    const locks = await rows<{ id: number; future: boolean; lock_at: Date }>(c, `SELECT id, lock_at > now() AS future, lock_at FROM turns ORDER BY id`);
    const at = (id: number) => locks.find((l) => l.id === id)!;
    expect(at(t.r1t1).future).toBe(false);
    expect(at(t.r1t2).future).toBe(false);
    expect(at(t.r2t1).future).toBe(true);
    expect(at(t.r2t2).lock_at.getTime()).toBeGreaterThan(at(t.r2t1).lock_at.getTime());
    expect(at(t.r3t1).lock_at.getTime()).toBeGreaterThan(at(t.r2t2).lock_at.getTime());
    const bad = await rows(c, `SELECT g.game_code FROM elg_games g JOIN turn_games tg USING (game_code) JOIN turns t ON t.id = tg.turn_id WHERE g.tip_off_at < t.lock_at`);
    expect(bad).toEqual([]);
  });

  it('shows the real times of the Turns before it, and can keep a Turn open for a month (a run with pauses)', async () => {
    const { t } = await season();
    const before = await snapshot();
    await saveOriginalState(db, 'E2026');
    await openTurn(db, t.r1t2, PAUSED_OPEN_HOURS);
    await openTurn(db, t.r2t1, PAUSED_OPEN_HOURS);
    const after = await snapshot();
    expect(after.turns.slice(0, 2)).toEqual(before.turns.slice(0, 2));
    expect(after.games.slice(0, 2)).toEqual(before.games.slice(0, 2));
    const open = await rows<{ days: number }>(c, `SELECT extract(epoch FROM lock_at - now())::float8 / 86400 AS days FROM turns WHERE id = ANY($1) ORDER BY id`, [[t.r2t1, t.r2t2, t.r3t1]]);
    expect(open[0]!.days).toBeGreaterThan(29);
    expect(open[1]!.days).toBeGreaterThan(open[0]!.days);
    expect(open[2]!.days).toBeGreaterThan(open[1]!.days);
    expect(await restoreOriginalState(db, 'E2026')).toBe(true);
    expect(await snapshot()).toEqual(before);
  });

  it('keeps the originals in a schema of its own, never in public (Prisma migrations never see it)', async () => {
    await season();
    await saveOriginalState(db, 'E2026');
    expect((await one<{ t: string | null }>(c, `SELECT to_regclass('f27_sim.saved_state')::text AS t`)).t).not.toBeNull();
    expect(await rows(c, `SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tablename LIKE 'sim%'`)).toEqual([]);
    expect(await restoreOriginalState(db, 'E2026')).toBe(true);
    expect(await rows(c, `SELECT 1 FROM pg_namespace WHERE nspname = 'f27_sim'`)).toEqual([]);
  });

  it('moves a coach from one club to another and back, without tripping the unique codes', async () => {
    await season();
    // MOVER coached FFF until 250 h ago, then EEE (today's EEE row holds MOVER). FFF's today coach is FNEW; EEE
    // had EOLD before MOVER came.
    const eee = await w.player('MOVER', 'EEE', 'HC');
    const fff = await w.player('FNEW', 'FFF', 'HC');
    await w.roster('MOVER', 'FFF', 'E', -1000, -250);
    await w.roster('MOVER', 'EEE', 'E', -250, 5000);
    await w.roster('FNEW', 'FFF', 'E', -250, 5000);
    await w.roster('EOLD', 'EEE', 'E', -1000, -250);
    const before = await snapshot();
    await saveOriginalState(db, 'E2026');
    await applyRoundSquads(db, 'E2026', 1);
    expect(await player(eee)).toMatchObject({ player_code: 'EOLD', team_code: 'EEE' });
    expect(await player(fff)).toMatchObject({ player_code: 'MOVER', team_code: 'FFF' });
    await applyRoundSquads(db, 'E2026', 2);
    expect((await player(eee)).player_code).toBe('MOVER');
    expect((await player(fff)).player_code).toBe('FNEW');
    await applyRoundSquads(db, 'E2026', 1);
    expect(await restoreOriginalState(db, 'E2026')).toBe(true);
    expect(await snapshot()).toEqual(before);
    expect(await rows(c, `SELECT code FROM elg_players WHERE code LIKE '~sim~%'`)).toEqual([]);
  });

  it('never changes a coach row\'s club or active flag, only the person', async () => {
    await season();
    const idle = await w.player('IDLE', 'GGG', 'HC', 5, false);
    await w.roster('IDLE', 'GGG', 'E', -1000, 5000);
    await saveOriginalState(db, 'E2026');
    for (const round of [1, 2, 3]) {
      await applyRoundSquads(db, 'E2026', round);
      expect(await player(idle)).toMatchObject({ active: false, team_code: 'GGG', player_code: 'IDLE' });
    }
  });

  it('restoreOriginalState drops the scratch schema even when no originals were saved yet', async () => {
    await season();
    await markRunStarted(db);
    expect(await scratchExists(db)).toBe(true);
    expect(await restoreOriginalState(db, 'E2026')).toBe(false);
    expect(await scratchExists(db)).toBe(false);
  });

  describe('a run that stopped without a word (killed, server restarted)', () => {
    const job = (minutesAgo: number) =>
      c.query(`INSERT INTO jobs (type, status, progress, started_at) VALUES ('season-sim', 'RUNNING', 10, now() - make_interval(mins => $1::int))`, [minutesAgo]);
    const status = async () => (await one<{ status: string; error: string | null }>(c, `SELECT status, error FROM jobs ORDER BY id DESC LIMIT 1`));

    it('is marked failed once its heartbeat is 5 minutes old, so a new run can start at once', async () => {
      await job(20);
      await markRunStarted(db);
      await c.query(`UPDATE f27_sim.run SET heartbeat_at = now() - interval '6 minutes'`);
      expect(await clearDeadSimulation(db)).toBe(1);
      expect(await status()).toMatchObject({ status: 'FAILED', error: expect.stringContaining('no sign of life') });
    });

    it('is left alone while there is no scratch schema (just starting, or just finishing): the 60-minute window covers it', async () => {
      await job(20);
      expect(await clearDeadSimulation(db)).toBe(0);
    });

    it('keeps its heartbeat fresh on a timer, even through one long step', async () => {
      await markRunStarted(db);
      await c.query(`UPDATE f27_sim.run SET heartbeat_at = now() - interval '10 minutes'`);
      const stop = startHeartbeat(db, 20);
      try {
        await vi.waitFor(async () => {
          const r = await one<{ fresh: boolean }>(c, `SELECT heartbeat_at > now() - interval '1 minute' AS fresh FROM f27_sim.run`);
          expect(r.fresh).toBe(true);
        });
      } finally {
        stop();
      }
      await job(20);
      expect(await clearDeadSimulation(db)).toBe(0);
    });

    it('is left alone while its heartbeat is fresh, or when it has just started', async () => {
      await job(20);
      await markRunStarted(db);
      await heartbeat(db);
      expect(await clearDeadSimulation(db)).toBe(0);
      await c.query(`DROP SCHEMA f27_sim CASCADE`);
      await c.query(`UPDATE jobs SET started_at = now() - interval '1 minute'`);
      expect(await clearDeadSimulation(db)).toBe(0);
      expect((await status()).status).toBe('RUNNING');
    });
  });

  it('restoreOriginalState answers false when there is nothing to restore', async () => {
    await season();
    expect(await restoreOriginalState(db, 'E2026')).toBe(false);
  });
});
