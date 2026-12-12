// Round ranks, season totals and the Global League (f27_rank via Turn and Round completion).
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { connect, num, pirLine, reset, rows, World, type Client } from './helpers.js';

let c: Client;
let w: World;

beforeAll(async () => {
  c = connect();
  await c.connect();
});
afterAll(async () => {
  await c.end();
});
beforeEach(async () => {
  await reset(c);
  w = new World(c);
});

type RoundRow = { userteam_id: number; score: string | null; rank: number | null; final: boolean };
const roundRows = (roundId: number) =>
  rows<RoundRow>(c, `SELECT userteam_id, score, rank, final FROM userteam_rounds WHERE round_id = $1 ORDER BY rank NULLS LAST, userteam_id`, [roundId]);
const teams = () =>
  rows<{ id: number; season_score: string; global_rank: number | null }>(c, `SELECT id, season_score, global_rank FROM userteams ORDER BY id`);

/**
 * Six teams, all with the same scorer (11.0 in R1 T1) except E, whose captain doubles him (22.0):
 *   A: dear bench player, bank 3 → value 1 higher than B, bank 1 lower → A before B (value beats bank)
 *   B: cheap bench player, bank 4
 *   C: dear, bank 2 → same value as B, lower bank → after B
 *   D: same as C → full tie, created after C → after C
 *   E: captain → first
 *   F: never saved → no snapshot, no ranks
 */
async function league() {
  const r1 = await w.round(1);
  const t1 = await w.turn(r1, 1, -2);
  const t2 = await w.turn(r1, 2, 24);
  const r2 = await w.round(2);
  const r2t1 = await w.turn(r2, 1, 24 * 7);
  const g1 = await w.game(t1, 'AAA', 'BBB', { home: 80, away: 70 });
  await w.game(t2, 'CCC', 'DDD', { home: 70, away: 60 });
  const g3 = await w.game(r2t1, 'AAA', 'DDD', { home: 60, away: 70 });
  const scorer = await w.player('scorer', 'AAA', 'G', 10);
  await w.line(g1, 'scorer', 'AAA', true, pirLine(10)); // 11.0
  await w.line(g3, 'scorer', 'AAA', true, pirLine(5)); // lost: 5.0
  const common = await w.players('common', 'ZZZ', 'F', 8, 5);
  const dear = await w.player('dear', 'ZZZ', 'C', 6);
  const cheap = await w.player('cheap', 'ZZZ', 'C', 4);
  const coach = await w.player('zHC', 'ZZZ', 'HC', 5);
  const squad = (bench: number) => [scorer, ...common, bench, coach];
  const ids = {
    A: await w.userteam({ squad: squad(dear), bank: 3 }),
    B: await w.userteam({ squad: squad(cheap), bank: 4 }),
    C: await w.userteam({ squad: squad(dear), bank: 2 }),
    D: await w.userteam({ squad: squad(dear), bank: 2 }),
    E: await w.userteam({ squad: squad(cheap), bank: 0, captain: scorer }),
    F: await w.userteam({ squad: squad(cheap), bank: 0, saved: false }),
  };
  await w.settings(r1, t1, 'TRADES_OPEN');
  return { r1, t1, t2, r2, r2t1, ids };
}

describe('rankings', () => {
  it('orders by score, then team value, then bank, then the team created first (ROW_NUMBER, no shared ranks)', async () => {
    const { r1, t1, ids } = await league();
    await w.lockAndComplete(t1);
    const r = await roundRows(r1);
    expect(r.map((x) => x.userteam_id)).toEqual([ids.E, ids.A, ids.B, ids.C, ids.D]);
    expect(r.map((x) => x.rank)).toEqual([1, 2, 3, 4, 5]);
    expect(r.map((x) => num(x.score))).toEqual([22, 11, 11, 11, 11]);
    expect(r.every((x) => x.final === false)).toBe(true);
  });

  it('keeps the Global League in step and leaves never-saved teams unranked', async () => {
    const { t1, ids } = await league();
    await w.lockAndComplete(t1);
    const byId = new Map((await teams()).map((t) => [t.id, t]));
    expect(byId.get(ids.E)).toMatchObject({ season_score: '22.0', global_rank: 1 });
    expect(byId.get(ids.A)).toMatchObject({ season_score: '11.0', global_rank: 2 });
    expect(byId.get(ids.D)).toMatchObject({ global_rank: 5 });
    expect(byId.get(ids.F)).toMatchObject({ season_score: '0.0', global_rank: null });
  });

  it('starts a team that joins in a later Round from 0, and ranks it by its own points from then on', async () => {
    const { r1, t1, t2, r2, r2t1, ids } = await league();
    await w.lockAndComplete(t1);
    await w.lockAndComplete(t2);
    // Round 2, trades open: F saves for the first time.
    await c.query(`UPDATE userteams SET first_saved_at = CURRENT_TIMESTAMP WHERE id = $1`, [ids.F]);
    expect(await w.lockAndComplete(r2t1)).toBe('SEASON_OVER');

    expect((await roundRows(r1)).some((x) => x.userteam_id === ids.F)).toBe(false);
    const f = (await teams()).find((t) => t.id === ids.F)!;
    expect(f).toMatchObject({ season_score: '5.0', global_rank: 6 });
    // Round 2: E 10.0 (captain), then five teams on 5.0 ordered by value (after the Round 1 price change the
    // scorer is worth 10.1): A 64.1, B 63.1 (bank 4), C and D 63.1 (bank 2, C first), F 59.1.
    const r = await roundRows(r2);
    expect(r.map((x) => x.userteam_id)).toEqual([ids.E, ids.A, ids.B, ids.C, ids.D, ids.F]);
  });

  it('marks the Round final when its last Turn is completed, and sums the Rounds into the season score', async () => {
    const { r1, t1, t2, r2, r2t1, ids } = await league();
    await w.lockAndComplete(t1);
    expect(await w.lockAndComplete(t2)).toBe('TRADES_OPEN');
    const final = await roundRows(r1);
    expect(final.every((x) => x.final)).toBe(true);
    expect(final.map((x) => x.userteam_id)).toEqual([ids.E, ids.A, ids.B, ids.C, ids.D]);

    expect(await w.lockAndComplete(r2t1)).toBe('SEASON_OVER');
    const byId = new Map((await teams()).map((t) => [t.id, t]));
    expect(num(byId.get(ids.E)!.season_score)).toBe(22 + 10); // captain: 5.0 × 2
    expect(num(byId.get(ids.A)!.season_score)).toBe(16);
    expect((await roundRows(r2)).map((x) => x.rank)).toEqual([1, 2, 3, 4, 5]);
    // Final Round 1 ranks were set at the prices it was played with: the scorer's rise after it changes nothing.
    expect((await roundRows(r1)).map((x) => x.userteam_id)).toEqual([ids.E, ids.A, ids.B, ids.C, ids.D]);
  });
});
