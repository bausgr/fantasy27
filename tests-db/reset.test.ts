// The testing-only Reset (src/engine/reset.ts) on the real schema: the "empty every team" mode.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../src/db.js';
import { resetSeason } from '../src/engine/reset.js';
import { connect, LAYOUT, num, one, pirLine, reset, rows, World, type Client } from './helpers.js';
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
  await reset(c);
  w = new World(c);
});

/** One Round of two Turns with Turn 1 completed, two saved teams (the second owned by an admin) and a priced player. */
async function played() {
  const r1 = await w.round(1);
  const t1 = await w.turn(r1, 1, -2);
  await w.turn(r1, 2, 24);
  const g1 = await w.game(t1, 'AAA', 'BBB', { home: 80, away: 70 });
  const star = await w.player('star', 'AAA', 'G');
  await c.query(`UPDATE players SET initial_value = 6.0, price = 7.2 WHERE id = $1`, [star]);
  await w.line(g1, 'star', 'AAA', true, pirLine(10));
  const squad = async (prefix: string) => {
    const ids: number[] = [];
    for (const [i, pos] of LAYOUT.entries()) ids.push(i === 0 && prefix === 'a' ? star : await w.player(`${prefix}${i}`, 'ZZZ', pos, 5));
    return ids;
  };
  const teamA = await w.userteam({ squad: await squad('a'), captain: star, bank: 2.5 });
  const teamB = await w.userteam({ squad: await squad('b'), bank: 1 });
  const admin = await one<{ user_id: number }>(c, `SELECT user_id FROM userteams WHERE id = $1`, [teamB]);
  await c.query(`UPDATE users SET role = 'ADMIN' WHERE id = $1`, [admin.user_id]);
  await w.settings(r1, t1, 'TRADES_OPEN');
  await w.lockAndComplete(t1);
  return { star, teams: [teamA, teamB], adminId: admin.user_id };
}

describe('resetSeason, teams: empty', () => {
  it('keeps every team, empties it, budget and bank 100', async () => {
    const { star, teams, adminId } = await played();
    const adminBefore = await one(c, `SELECT * FROM users WHERE id = $1`, [adminId]);
    const versions = await rows<{ id: number; version: number }>(c, `SELECT id, version FROM userteams ORDER BY id`);
    const stats = await one<{ n: number }>(c, `SELECT count(*)::int AS n FROM elg_player_game_stats`);

    const result = await resetSeason(db, { teams: 'empty' });

    expect(result.teamsEmptied).toBe(2);
    expect((await one<{ n: number }>(c, `SELECT count(*)::int AS n FROM userteams`)).n).toBe(2);
    expect((await one<{ n: number }>(c, `SELECT count(*)::int AS n FROM userteam_slots`)).n).toBe(0);
    const after = await rows<Record<string, unknown>>(c, `SELECT * FROM userteams ORDER BY id`);
    for (const [i, team] of after.entries()) {
      expect(team.id).toBe(teams[i]);
      expect(num(team.budget)).toBe(100);
      expect(num(team.bank)).toBe(100);
      expect(team.captain_player_id).toBeNull();
      expect(team.formation).toBe('2-2-1');
      expect(team.first_saved_at).toBeNull();
      expect(team.joined_round_id).toBeNull();
      expect(team.version).toBeGreaterThan(versions[i]!.version);
    }
    expect((await one<{ n: number }>(c, `SELECT count(*)::int AS n FROM players_performance`)).n).toBe(0);
    expect((await one<{ n: number }>(c, `SELECT count(*)::int AS n FROM turns WHERE lineups_at IS NOT NULL`)).n).toBe(0);
    const player = await one<{ price: string; initial_value: string }>(c, `SELECT price, initial_value FROM players WHERE id = $1`, [star]);
    expect(num(player.price)).toBe(6);
    expect(num(player.initial_value)).toBe(6);
    expect(await one(c, `SELECT * FROM users WHERE id = $1`, [adminId])).toEqual(adminBefore);
    expect((await one<{ n: number }>(c, `SELECT count(*)::int AS n FROM elg_player_game_stats`)).n).toBe(stats.n);
  });
});
