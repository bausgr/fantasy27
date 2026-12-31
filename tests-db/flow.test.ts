// The lock, the status flow and the completion guards (f27_lock_turn, f27_complete_turn, f27_complete_round).
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../src/db.js';
import { closeTurn, lockTurn, storeLineups } from '../src/engine/sql.js';
import { connect, one, pirLine, reset, rows, storedLineup, World, type Client, type StoredLineup } from './helpers.js';
import { testPrisma } from './prisma.js';

let c: Client;
let w: World;
let db: Db;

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
  await reset(c);
  w = new World(c);
});

const settings = () =>
  one<{ status: string; current_round_id: number | null; current_turn_id: number | null }>(
    c,
    `SELECT status, current_round_id, current_turn_id FROM game_settings`,
  );
const turnStatus = async (id: number) => (await one<{ status: string }>(c, `SELECT status FROM turns WHERE id = $1`, [id])).status;
const roundStatus = async (id: number) => (await one<{ status: string }>(c, `SELECT status FROM rounds WHERE id = $1`, [id])).status;
const count = async (sql: string, params: unknown[] = []) => (await one<{ n: number }>(c, `SELECT count(*)::int AS n FROM ${sql}`, params)).n;
const lock = async (turnId: number) => (await one<{ n: number }>(c, `SELECT f27_lock_turn($1) AS n`, [turnId])).n;
const complete = async (turnId: number) => (await one<{ s: string }>(c, `SELECT f27_complete_turn($1) AS s`, [turnId])).s;

/** One Round of two Turns (lock times given in hours from now), a second Round, and a full saved team. */
async function setup(t1Lock = -2, t2Lock = 24, r2Lock = 24 * 7) {
  const r1 = await w.round(1);
  const t1 = await w.turn(r1, 1, t1Lock);
  const t2 = await w.turn(r1, 2, t2Lock);
  const r2 = await w.round(2);
  const r2t1 = await w.turn(r2, 1, r2Lock);
  const g1 = await w.game(t1, 'AAA', 'BBB', { home: 80, away: 70 });
  await w.game(t2, 'CCC', 'DDD', { home: 70, away: 60 });
  await w.game(r2t1, 'AAA', 'CCC', { home: 70, away: 60 });
  const star = await w.player('star', 'AAA', 'G');
  await w.line(g1, 'star', 'AAA', true, pirLine(10));
  const rest = await w.players('z', 'ZZZ', 'F', 10);
  const squad = [star, ...rest];
  const team = await w.userteam({ squad, captain: star, bank: 2.5 });
  await w.settings(r1, t1, 'TRADES_OPEN');
  return { r1, t1, t2, r2, r2t1, g1, squad, team };
}

describe('lock', () => {
  it('locks the Turn, starts the Round, sets Live games and snapshots each saved full team once', async () => {
    const { r1, t1, team, squad } = await setup();
    const tooSmall = await w.userteam({ squad: squad.slice(0, 10) });
    const unsaved = await w.userteam({ squad, saved: false });

    expect(await lock(t1)).toBe(1);
    expect(await turnStatus(t1)).toBe('LOCKED');
    expect(await roundStatus(r1)).toBe('IN_PROGRESS');
    expect((await settings()).status).toBe('GAME_LOCKED');
    const snaps = await rows<{ userteam_id: number }>(c, `SELECT userteam_id FROM userteam_turns WHERE turn_id = $1`, [t1]);
    expect(snaps.map((s) => s.userteam_id)).toEqual([team]);
    expect(snaps.some((s) => s.userteam_id === tooSmall || s.userteam_id === unsaved)).toBe(false);

    // The snapshot (and the Round base, the same without the formation) keeps slots, roles, captain and bank.
    const lineup = await storedLineup(c, team, t1);
    expect(lineup.slots).toHaveLength(11);
    expect(lineup.slots[0]).toMatchObject({ slot: 1, role: 'STARTER', playerId: squad[0] });
    expect(lineup).toMatchObject({ captainPlayerId: squad[0], formation: '2-2-1', bank: 2.5 });
    const { base } = await one<{ base: Record<string, unknown> }>(c, `SELECT base FROM userteam_rounds WHERE userteam_id = $1 AND round_id = $2`, [team, r1]);
    expect(base).toEqual({ slots: lineup.slots, captainPlayerId: lineup.captainPlayerId, bank: lineup.bank });

    // A second lock (the ticker again, or completion) changes nothing, even after the team changed.
    await c.query(`UPDATE userteams SET captain_player_id = $2 WHERE id = $1`, [team, squad[1]]);
    expect(await lock(t1)).toBe(0);
    const again = await one<{ captain: number }>(
      c,
      `SELECT captain_player_id AS captain FROM userteam_turns WHERE userteam_id = $1 AND turn_id = $2`,
      [team, t1],
    );
    expect(again.captain).toBe(squad[0]);
  });

  it('leaves the game status alone when the Turn is not the current one, or the status is not open', async () => {
    const { t1, t2 } = await setup();
    await lock(t2);
    expect((await settings()).status).toBe('TRADES_OPEN');
    await w.status('CHECK_LIVE_SCORES');
    await lock(t1);
    expect((await settings()).status).toBe('CHECK_LIVE_SCORES');
  });
});

describe('the lock in steps', () => {
  const lineupsStored = async (turnId: number) => (await one<{ at: Date | null }>(c, `SELECT lineups_at AS at FROM turns WHERE id = $1`, [turnId])).at !== null;
  const snapshots = async (turnId: number) => {
    const stored = await rows<{ userteam_id: number }>(c, `SELECT userteam_id FROM userteam_turns WHERE turn_id = $1 ORDER BY userteam_id`, [turnId]);
    const out: { userteam_id: number; lineup: StoredLineup }[] = [];
    for (const { userteam_id } of stored) out.push({ userteam_id, lineup: await storedLineup(c, userteam_id, turnId) });
    return out;
  };
  const bases = (roundId: number) => rows(c, `SELECT userteam_id, base FROM userteam_rounds WHERE round_id = $1 ORDER BY userteam_id`, [roundId]);

  it('closes the Turn first, then stores the lineups in portions: the same rows as in one go', async () => {
    const { r1, t1, squad } = await setup();
    for (let i = 0; i < 4; i++) await w.userteam({ squad, captain: squad[i + 1]!, bank: i });
    await w.userteam({ squad: squad.slice(0, 10) }); // not full: skipped, and never holds up the portions after it
    const last = await w.userteam({ squad, bank: 9 });

    await closeTurn(db, t1);
    expect(await turnStatus(t1)).toBe('LOCKED');
    expect(await roundStatus(r1)).toBe('IN_PROGRESS');
    expect((await settings()).status).toBe('GAME_LOCKED');
    expect(await count('userteam_turns')).toBe(0);
    expect(await lineupsStored(t1)).toBe(false);

    expect(await storeLineups(db, t1, 2)).toBe(6);
    expect(await lineupsStored(t1)).toBe(true);
    const inPortions = [await snapshots(t1), await bases(r1)];
    expect(inPortions[0]!.at(-1)).toMatchObject({ userteam_id: last, lineup: { bank: 9 } });
    expect(await storeLineups(db, t1, 2)).toBe(0);

    await c.query('DELETE FROM userteam_turns');
    await c.query('DELETE FROM userteam_rounds');
    expect(await lock(t1)).toBe(6);
    expect([await snapshots(t1), await bases(r1)]).toEqual(inPortions);
  });

  it('goes on after the portions already stored', async () => {
    const { t1, squad } = await setup();
    for (let i = 0; i < 3; i++) await w.userteam({ squad });
    await closeTurn(db, t1);
    await c.query('SELECT * FROM f27_store_lineups($1, 0, 2)', [t1]); // then the server stops
    expect(await count('userteam_turns')).toBe(2);
    expect(await lineupsStored(t1)).toBe(false);
    expect(await storeLineups(db, t1)).toBe(2);
    expect(await count('userteam_turns')).toBe(4);
    expect(await lineupsStored(t1)).toBe(true);
  });

  it('lets a completion store what is missing, and then adds nothing to the completed Turn', async () => {
    const { t1, team, squad } = await setup();
    await closeTurn(db, t1);
    await w.status('CHECK_LIVE_SCORES');
    expect(await complete(t1)).toBe('SUBS_OPEN');
    expect(await one(c, `SELECT score FROM userteam_turns WHERE userteam_id = $1 AND turn_id = $2`, [team, t1])).toEqual({ score: '22.0' });
    expect(await lineupsStored(t1)).toBe(true);
    await w.userteam({ squad }); // saved after the completion
    expect(await storeLineups(db, t1)).toBe(0);
    expect(await count('userteam_turns')).toBe(1);
  });

  it('starts over when a Turn is opened again and locked once more', async () => {
    const { t1, squad } = await setup();
    expect(await lockTurn(db, t1)).toBe(1);
    await c.query(`UPDATE turns SET status = 'UPCOMING' WHERE id = $1`, [t1]);
    await w.status('TRADES_OPEN');
    await w.userteam({ squad });
    await closeTurn(db, t1);
    expect(await lineupsStored(t1)).toBe(false);
    expect(await storeLineups(db, t1)).toBe(1);
  });
});

describe('Turn completion', () => {
  it('refuses unless the Turn is the current one in Check results', async () => {
    const { t1, t2 } = await setup();
    await lock(t1);
    await expect(complete(t1)).rejects.toThrow(/not the current turn in Check live scores/);
    await w.status('CHECK_LIVE_SCORES');
    await expect(complete(t2)).rejects.toThrow(/not the current turn/);
    expect(await count(`players_performance`)).toBe(0);
  });

  it('refuses while a played game has no final stats, and accepts postponed and cancelled games without them', async () => {
    const { t1 } = await setup();
    const late = await w.game(t1, 'EEE', 'FFF', { home: 90, away: 80, synced: false });
    await w.game(t1, 'GGG', 'HHH', { outcome: 'POSTPONED' });
    await w.game(t1, 'JJJ', 'KKK', { outcome: 'CANCELLED' });
    await lock(t1);
    await w.status('CHECK_LIVE_SCORES');
    await expect(complete(t1)).rejects.toThrow(/1 game\(s\) of turn \d+ have no final stats yet/);
    // Nothing half-written: the refused call left no scores and the Turn is still locked.
    expect(await count(`players_performance`)).toBe(0);
    expect(await turnStatus(t1)).toBe('LOCKED');

    await c.query(`UPDATE elg_games SET stats_synced_at = CURRENT_TIMESTAMP WHERE game_code = $1`, [late]);
    expect(await complete(t1)).toBe('SUBS_OPEN');
  });

  it('completes the Turn and opens substitutions for the next one', async () => {
    const { r1, t1, t2, team } = await setup();
    expect(await w.lockAndComplete(t1)).toBe('SUBS_OPEN');
    expect(await turnStatus(t1)).toBe('COMPLETED');
    expect(await one(c, `SELECT completed_at IS NOT NULL AS done FROM turns WHERE id = $1`, [t1])).toEqual({ done: true });
    expect(await settings()).toEqual({ status: 'SUBS_OPEN', current_round_id: r1, current_turn_id: t2 });
    expect(await roundStatus(r1)).toBe('IN_PROGRESS');
    // 11.0 for the star, doubled as captain
    expect(await one(c, `SELECT score FROM userteam_turns WHERE userteam_id = $1 AND turn_id = $2`, [team, t1])).toEqual({ score: '22.0' });
    // A completed Turn can't be completed twice.
    await w.status('CHECK_LIVE_SCORES', t1);
    await expect(complete(t1)).rejects.toThrow(/already completed/);
  });

  it('locks the next Turn at once when its lock time passed during the check', async () => {
    const { t1, t2, team } = await setup(-5, -1);
    expect(await w.lockAndComplete(t1)).toBe('GAME_LOCKED');
    expect((await settings()).current_turn_id).toBe(t2);
    expect(await turnStatus(t2)).toBe('LOCKED');
    expect(await count(`userteam_turns WHERE turn_id = $1 AND userteam_id = $2`, [t2, team])).toBe(1);
  });

  it('completes the Round after its last Turn and opens trades for the next Round’s first Turn', async () => {
    const { r1, t1, t2, r2, r2t1 } = await setup();
    await w.lockAndComplete(t1);
    expect(await w.lockAndComplete(t2)).toBe('TRADES_OPEN');
    expect(await roundStatus(r1)).toBe('COMPLETED');
    expect(await settings()).toEqual({ status: 'TRADES_OPEN', current_round_id: r2, current_turn_id: r2t1 });
    expect(await turnStatus(r2t1)).toBe('UPCOMING');
  });

  it('locks the next Round’s first Turn at once when its lock time has passed', async () => {
    const { t1, t2, r2t1 } = await setup(-5, -3, -1);
    await w.lockAndComplete(t1);
    await w.status('CHECK_LIVE_SCORES', t2);
    expect(await complete(t2)).toBe('GAME_LOCKED');
    expect(await settings()).toMatchObject({ status: 'GAME_LOCKED', current_turn_id: r2t1 });
  });

  it('ends the season after the last Round: the status stays Check results', async () => {
    const { t1, t2, r2, r2t1 } = await setup();
    await w.lockAndComplete(t1);
    await w.lockAndComplete(t2);
    expect(await w.lockAndComplete(r2t1)).toBe('SEASON_OVER');
    expect(await roundStatus(r2)).toBe('COMPLETED');
    expect(await settings()).toMatchObject({ status: 'CHECK_LIVE_SCORES', current_round_id: r2, current_turn_id: r2t1 });
  });

  it('rolls everything back when Round completion fails (next Round without Turns)', async () => {
    const { r1, t1, t2, r2t1 } = await setup();
    await w.lockAndComplete(t1);
    await c.query(`DELETE FROM turn_games WHERE turn_id = $1`, [r2t1]);
    await c.query(`DELETE FROM turns WHERE id = $1`, [r2t1]);
    const before = await count(`players_performance`);
    await w.status('CHECK_LIVE_SCORES', t2);
    await c.query(`SELECT f27_lock_turn($1)`, [t2]);
    await expect(complete(t2)).rejects.toThrow(/has no Turns/);
    expect(await turnStatus(t2)).toBe('LOCKED');
    expect(await roundStatus(r1)).toBe('IN_PROGRESS');
    expect(await count(`players_performance`)).toBe(before);
    expect(await count(`players_statistics`)).toBe(0);
    expect((await settings()).status).toBe('CHECK_LIVE_SCORES');
  });

  it('keeps scored history: a scored Turn or game cannot be deleted', async () => {
    const { t1, g1 } = await setup();
    await w.lockAndComplete(t1);
    await expect(c.query(`DELETE FROM turns WHERE id = $1`, [t1])).rejects.toThrow(/foreign key/);
    await expect(c.query(`DELETE FROM elg_games WHERE game_code = $1`, [g1])).rejects.toThrow(/foreign key/);
  });
});
