// The save's single statement (writeTeam in src/userteams/save.ts) on the real schema: what it writes, two saves at
// once, a status change in the middle, the lock second and today's prices. DATABASE_URL is pointed at the test
// database before anything imports src/db.ts; no Redis.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Draft, Slot } from '../src/shared/team-rules.js';
import { testDatabaseUrl } from './guard.js';
import { connect, LAYOUT, one, reset, ROLES, rows, World, type Client } from './helpers.js';

const url = testDatabaseUrl();
process.env['DATABASE_URL'] = url;
process.env['DATABASE_URL_POOLED'] = '';
process.env['REDIS_URL'] = '';
process.env['KV_URL'] = '';

let c: Client;
let w: World;
let saveTeam: typeof import('../src/userteams/save.js').saveTeam;
let deactivateTeam: typeof import('../src/userteams/save.js').deactivateTeam;
let findOwnTeam: typeof import('../src/userteams/state.js').findOwnTeam;
let loadTeamState: typeof import('../src/userteams/routes.js').loadTeamState;
let clearMemoryCache: typeof import('../src/lib/cache.js').clearMemoryCache;
let prisma: typeof import('../src/db.js').prisma;

beforeAll(async () => {
  c = connect(url);
  await c.connect();
  ({ prisma } = await import('../src/db.js'));
  ({ saveTeam, deactivateTeam } = await import('../src/userteams/save.js'));
  ({ findOwnTeam } = await import('../src/userteams/state.js'));
  ({ loadTeamState } = await import('../src/userteams/routes.js'));
  ({ clearMemoryCache } = await import('../src/lib/cache.js'));
});
afterAll(async () => {
  await prisma.$disconnect();
  await c.end();
});

let round: number;
let turn: number;
let squad: number[];

beforeEach(async () => {
  await reset(c);
  clearMemoryCache();
  w = new World(c);
  round = await w.round(1);
  turn = await w.turn(round, 1, 24);
  await w.settings(round, turn, 'TRADES_OPEN');
  squad = [];
  for (const [i, position] of LAYOUT.entries()) squad.push(await w.player(`p${i}`, `CL${i % 4}`, position, 5));
});

const draftOf = (players: number[], baseVersion = 0, captain = players[0]!): Draft => ({
  slots: LAYOUT.map((position, i): Slot => ({ slot: i + 1, position, role: ROLES[i]!, playerId: players[i]! })),
  captainPlayerId: captain,
  baseVersion,
});
const owner = async (id: number) => (await one<{ user_id: number }>(c, `SELECT user_id FROM userteams WHERE id = $1`, [id])).user_id;
const stored = (id: number) =>
  one<{ version: number; bank: string; budget: string; captain_player_id: number; joined_round_id: number | null; first_saved_at: Date | null }>(
    c,
    `SELECT version, bank, budget, captain_player_id, joined_round_id, first_saved_at FROM userteams WHERE id = $1`,
    [id],
  );
const players = async (id: number) => (await rows<{ player_id: number }>(c, `SELECT player_id FROM userteam_slots WHERE userteam_id = $1 ORDER BY slot`, [id])).map((r) => r.player_id);

/** A new team, never saved: 100 credits. */
const newTeam = () => w.userteam({ squad: [], bank: 100, saved: false });

describe('saving a team', () => {
  it('writes a first save: team, Round base and players, with the times in UTC', async () => {
    const id = await newTeam();
    expect(await saveTeam(await owner(id), id, draftOf(squad))).toMatchObject({ version: 1, evaluation: { bank: 45, complete: true } });
    expect(await stored(id)).toMatchObject({ version: 1, bank: '45.0', budget: '100.0', captain_player_id: squad[0], joined_round_id: round });
    expect(await players(id)).toEqual(squad);
    const base = await one<{ base: { bank: number; slots: unknown[] }; trades_used: number }>(c, `SELECT base, trades_used FROM userteam_rounds WHERE userteam_id = $1 AND round_id = $2`, [id, round]);
    expect(base).toMatchObject({ trades_used: 0, base: { bank: 45, captainPlayerId: squad[0] } });
    expect(base.base.slots).toHaveLength(11);
    const times = await one<{ off: number }>(
      c,
      `SELECT max(abs(extract(epoch FROM t.at - (now() AT TIME ZONE 'UTC'))))::float8 AS off
         FROM (SELECT first_saved_at AS at FROM userteams WHERE id = $1 UNION ALL SELECT updated_at FROM userteams WHERE id = $1
               UNION ALL SELECT updated_at FROM userteam_rounds WHERE userteam_id = $1 UNION ALL SELECT created_at FROM userteam_rounds WHERE userteam_id = $1) t`,
      [id],
    );
    expect(times.off).toBeLessThan(60);
  });

  it('writes a later save: players change places, the Round base and the first save stay', async () => {
    const id = await newTeam();
    const userId = await owner(id);
    await saveTeam(userId, id, draftOf(squad));
    const first = await stored(id);
    const spare = await w.player('spare', 'CL9', 'F', 7);
    // Guards 1 and 2 swap places, and forward 5 is sold for the spare.
    const next = [squad[1]!, squad[0]!, ...squad.slice(2, 4), spare, ...squad.slice(5)];
    expect(await saveTeam(userId, id, draftOf(next, 1, squad[1]))).toMatchObject({ version: 2, evaluation: { bank: 43, tradesUsed: 1 } });
    expect(await players(id)).toEqual(next);
    expect(await stored(id)).toMatchObject({ version: 2, bank: '43.0', budget: '100.0', captain_player_id: squad[1], first_saved_at: first.first_saved_at });
    const base = await one<{ base: { slots: { playerId: number }[] }; trades_used: number }>(c, `SELECT base, trades_used FROM userteam_rounds WHERE userteam_id = $1`, [id]);
    expect(base.trades_used).toBe(1);
    expect(base.base.slots.map((s) => s.playerId)).toEqual(squad);
  });

  it('lets one of several saves of the same team through', async () => {
    const id = await newTeam();
    const userId = await owner(id);
    await saveTeam(userId, id, draftOf(squad));
    const starters = squad.filter((_, i) => ROLES[i] === 'STARTER').slice(1); // each save names another captain
    const results = await Promise.allSettled(starters.map((captain) => saveTeam(userId, id, draftOf(squad, 1, captain))));
    const refused = results.filter((r) => r.status === 'rejected');
    expect(refused).toHaveLength(3);
    for (const r of refused) expect((r.reason as Error).message).toBe('Your team changed on another device.');
    const winner = results.findIndex((r) => r.status === 'fulfilled');
    expect(await stored(id)).toMatchObject({ version: 2, captain_player_id: starters[winner] });
    expect(await players(id)).toEqual(squad);
  });

  it('waits for a status change under way, and is then refused', async () => {
    const id = await newTeam();
    const userId = await owner(id);
    await c.query('BEGIN');
    await c.query(`UPDATE game_settings SET status = 'GAME_LOCKED'`);
    const save = saveTeam(userId, id, draftOf(squad)).then(
      () => 'saved',
      (err: Error) => err.message,
    );
    await expect
      .poll(async () => (await one<{ n: number }>(c, `SELECT count(*)::int AS n FROM pg_locks WHERE NOT granted`)).n, { timeout: 5000 })
      .toBeGreaterThan(0);
    await c.query('COMMIT');
    expect(await save).toBe('The game status changed while you were saving. Check your team and save again.');
    expect(await stored(id)).toMatchObject({ version: 0, first_saved_at: null });
    expect(await players(id)).toEqual([]);
  });

  it('is refused once the lock time has passed, even while the copy of the settings is older', async () => {
    const id = await newTeam();
    const userId = await owner(id);
    await loadTeamState(userId, await findOwnTeam(userId, id)); // the server now holds the settings with the later lock
    await c.query(`UPDATE turns SET lock_at = now() - interval '1 second' WHERE id = $1`, [turn]);
    await expect(saveTeam(userId, id, draftOf(squad))).rejects.toThrow('The game status changed while you were saving.');
    expect(await stored(id)).toMatchObject({ version: 0 });
  });

  it('charges the price of now, not the one in the shared copy', async () => {
    const id = await newTeam();
    const userId = await owner(id);
    await loadTeamState(userId, await findOwnTeam(userId, id));
    await c.query(`UPDATE players SET price = 9 WHERE id = $1`, [squad[0]]);
    expect(await saveTeam(userId, id, draftOf(squad))).toMatchObject({ evaluation: { bank: 41 } });
    expect(await stored(id)).toMatchObject({ bank: '41.0' });
  });

  it('never writes a team its owner deleted meanwhile', async () => {
    const id = await newTeam();
    const userId = await owner(id);
    const [saved, deleted] = await Promise.allSettled([saveTeam(userId, id, draftOf(squad)), deactivateTeam(userId, id, 'Team 1')]);
    expect(deleted.status).toBe('fulfilled');
    // Either the save came first, or nothing of it was written.
    expect(await players(id)).toHaveLength(saved.status === 'fulfilled' ? 11 : 0);
    await expect(saveTeam(userId, id, draftOf(squad, 1))).rejects.toThrow('Team not found.');
  });
});
