// The stored popularity (src/game/popularity.ts) on the real schema: what counts as a team that holds a player, the
// hourly gate, and that it is no edit (locked rows get it too, updated_at stays).
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { testDatabaseUrl } from './guard.js';
import { connect, LAYOUT, one, reset, rows, World, type Client } from './helpers.js';

const url = testDatabaseUrl();
process.env['DATABASE_URL'] = url;
process.env['DATABASE_URL_POOLED'] = '';
process.env['REDIS_URL'] = '';
process.env['KV_URL'] = '';

let c: Client;
let w: World;
let prisma: typeof import('../src/db.js').prisma;
let refreshPopularity: typeof import('../src/game/popularity.js').refreshPopularity;
let DELETE_LOCK_KEY: number;
let TICK_LOCK_KEY: number;

beforeAll(async () => {
  c = connect(url);
  await c.connect();
  ({ prisma } = await import('../src/db.js'));
  ({ refreshPopularity } = await import('../src/game/popularity.js'));
  ({ DELETE_LOCK_KEY } = await import('../src/userteams/save.js'));
  ({ TICK_LOCK_KEY } = await import('../src/engine/tick.js'));
});
afterAll(async () => {
  await prisma.$disconnect();
  await c.end();
});
beforeEach(async () => {
  await reset(c);
  w = new World(c);
});

const pct = async (id: number) => (await one<{ picked_pct: number }>(c, `SELECT picked_pct FROM players WHERE id = $1`, [id])).picked_pct;

/** Three saved teams, one never saved and one deleted; `star` is in one saved team, the never-saved and the deleted one. */
async function teams() {
  const round = await w.round(1);
  const turn = await w.turn(round, 1, 24);
  await w.settings(round, turn, 'TRADES_OPEN');
  const star = await w.player('star', 'AAA', 'G');
  const other = await w.player('other', 'AAA', 'G');
  const rest: number[] = [];
  for (const [i, pos] of LAYOUT.slice(1).entries()) rest.push(await w.player(`p${i}`, 'ZZZ', pos, 5));
  await w.userteam({ squad: [star, ...rest] });
  await w.userteam({ squad: [other, ...rest] });
  await w.userteam({ squad: [other, ...rest] });
  await w.userteam({ squad: [star, ...rest], saved: false });
  const deleted = await w.userteam({ squad: [star, ...rest] });
  await c.query(`UPDATE userteams SET deactivated_at = CURRENT_TIMESTAMP WHERE id = $1`, [deleted]);
  return { star, other, everywhere: rest[0]! };
}

describe('refreshPopularity', () => {
  it('stores the share of saved, active teams that hold each player, locked rows included, and is no edit', async () => {
    const { star, other, everywhere } = await teams();
    const nobody = await w.player('nobody', 'BBB', 'F');
    await c.query(`UPDATE players SET locked = true, picked_pct = 9 WHERE id = ANY($1)`, [[star, nobody]]);
    const before = await rows(c, `SELECT id, updated_at, locked, price FROM players ORDER BY id`);

    expect(await refreshPopularity(prisma, { force: true })).toMatchObject({ changed: expect.any(Number) });

    expect([await pct(star), await pct(other), await pct(everywhere), await pct(nobody)]).toEqual([33, 67, 100, 0]);
    expect(await rows(c, `SELECT id, updated_at, locked, price FROM players ORDER BY id`)).toEqual(before);
    // Nothing moved since: nothing written.
    expect(await refreshPopularity(prisma, { force: true })).toMatchObject({ changed: 0 });
  });

  it('runs at once when it never ran, then once an hour, unless forced', async () => {
    await teams();
    const at = new Date();
    const later = (minutes: number) => new Date(at.getTime() + minutes * 60_000);
    expect(await refreshPopularity(prisma, { now: at })).toMatchObject({ at });
    expect(await refreshPopularity(prisma, { now: later(59) })).toBeNull();
    expect(await refreshPopularity(prisma, { now: later(59), force: true })).not.toBeNull();
    expect(await refreshPopularity(prisma, { now: later(61) })).toBeNull(); // an hour from the forced one
    expect(await refreshPopularity(prisma, { now: later(120) })).not.toBeNull();
  });

  it('gives way to a writer that holds a player (a Turn being completed), and leaves everything as it was', async () => {
    const { star } = await teams();
    await c.query('BEGIN');
    try {
      await c.query(`SELECT 1 FROM players WHERE id = $1 FOR UPDATE`, [star]);
      await expect(refreshPopularity(prisma, { force: true })).rejects.toThrow(/lock timeout/);
    } finally {
      await c.query('ROLLBACK');
    }
    expect(await pct(star)).toBe(0);
    expect(await refreshPopularity(prisma)).not.toBeNull(); // still due
  });

  it('runs while a team is being deleted or the tick makes its claims: their locks are not its own', async () => {
    const { star } = await teams();
    await c.query('BEGIN');
    try {
      for (const key of [DELETE_LOCK_KEY, TICK_LOCK_KEY]) await c.query('SELECT pg_advisory_xact_lock($1::bigint)', [key]);
      expect(await refreshPopularity(prisma, { force: true })).not.toBeNull();
    } finally {
      await c.query('ROLLBACK');
    }
    expect(await pct(star)).toBe(33);
  });

  it('answers 0% while no team is saved', async () => {
    const round = await w.round(1);
    await w.settings(round, await w.turn(round, 1, 24), 'TRADES_OPEN');
    const alone = await w.player('alone', 'AAA', 'G');
    expect(await refreshPopularity(prisma)).toMatchObject({ changed: 0 });
    expect(await pct(alone)).toBe(0);
  });
});
