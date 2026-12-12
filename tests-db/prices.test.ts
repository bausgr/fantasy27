// Price formula (f27_price_change) and Round statistics and prices (f27_complete_round).
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { connect, num, one, pirLine, reset, rows, World, type Client } from './helpers.js';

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

describe('f27_price_change', () => {
  it.each([
    // price, average, games, club played, coach → new price
    ['20 cr scoring 30: +1.0', 20, 30, 1, true, false, 21],
    ['8 cr scoring 12: +0.4', 8, 12, 1, true, false, 8.4],
    ['capped at +1.0', 10, 40, 1, true, false, 11],
    ['capped at −1.0', 10, -5, 1, true, false, 9],
    ['half away from zero: +0.55 → +0.6', 10, 15.5, 2, true, false, 10.6],
    ['DNP: −0.1', 4.2, null, 0, true, false, 4.1],
    ['floor: DNP at 4.0 stays 4.0', 4, null, 0, true, false, 4],
    ['floor: 4.3 scoring 0 stops at 4.0', 4.3, 0, 1, true, false, 4],
    ['an admin price below 4.0 is not raised by the floor', 3.5, null, 0, true, false, 3.5],
    ['an admin price below 4.0 still rises with a good score', 3.5, 10, 1, true, false, 4.2],
    ['club without a played game: no change', 10, null, 0, false, false, 10],
    ['no price yet: stays empty', null, 20, 1, true, false, null],
    ['coach: +0.2', 5, 10, 1, true, true, 5.2],
    ['coach: capped at +0.5', 5, 30, 1, true, true, 5.5],
    ['coach: −0.1', 5, -5, 1, true, true, 4.9],
    ['coach: floor 4.0', 4, -20, 1, true, true, 4],
    ['coach whose club had no played game: no change', 5, null, 0, false, true, 5],
  ])('%s', async (_label, price, avg, games, clubPlayed, coach, expected) => {
    const row = await one<{ p: string | null }>(c, `SELECT f27_price_change($1, $2, $3, $4, $5) AS p`, [price, avg, games, clubPlayed, coach]);
    expect(num(row.p)).toBe(expected);
  });
});

describe('Round completion', () => {
  /**
   * R1: T1 AAA 80–70 BBB; T2 AAA 70–75 CCC and DDD–EEE postponed. R2: T1 BBB 80–70 AAA.
   *   a  (AAA, 10.0): 11.0 (won) + 20.0 (lost) → 2 games, 31.0, avg 15.5 → +0.6 → 10.6; R2 5.0 → −0.6 → 10.0
   *   b  (AAA, 8.0, locked row): DNP, then 4.0 → 1 game, avg 4.0 → −0.4 → 7.6
   *   c  (AAA, 4.2): DNP twice → −0.1 → 4.1; DNP again in R2 → 4.0
   *   d  (ZZZ, 6.0): no game → unchanged, no stats games
   *   e  (DDD, 7.0): postponed, no history → 0.0, price unchanged
   *   hc (AAA coach, 5.0): +10, −5 → 5.0, avg 2.5 → +0.05 → +0.1 → 5.1
   *   np (AAA, no price): DNP → still no price
   */
  async function season() {
    const r1 = await w.round(1);
    const t1 = await w.turn(r1, 1, -3);
    const t2 = await w.turn(r1, 2, 24);
    const r2 = await w.round(2);
    const r2t1 = await w.turn(r2, 1, 24 * 7);
    const g1 = await w.game(t1, 'AAA', 'BBB', { home: 80, away: 70 });
    const g2 = await w.game(t2, 'AAA', 'CCC', { home: 70, away: 75 });
    await w.game(t2, 'DDD', 'EEE', { outcome: 'POSTPONED' });
    const g4 = await w.game(r2t1, 'BBB', 'AAA', { home: 80, away: 70 });
    const ids = {
      a: await w.player('a', 'AAA', 'G', 10),
      b: await w.player('b', 'AAA', 'F', 8),
      c: await w.player('c', 'AAA', 'C', 4.2),
      d: await w.player('d', 'ZZZ', 'G', 6),
      e: await w.player('e', 'DDD', 'G', 7),
      hc: await w.player('hc', 'AAA', 'HC', 5),
      np: await w.player('np', 'AAA', 'G', null),
    };
    await c.query(`UPDATE players SET locked = true WHERE id = $1`, [ids.b]);
    await w.line(g1, 'a', 'AAA', true, pirLine(10));
    await w.line(g2, 'a', 'AAA', true, pirLine(20));
    await w.line(g2, 'b', 'AAA', true, pirLine(4));
    await w.line(g4, 'a', 'AAA', false, pirLine(5));
    await w.settings(r1, t1, 'TRADES_OPEN');
    return { r1, t1, t2, r2, r2t1, ids };
  }

  type Stat = {
    player_id: number;
    games: number;
    round_score: string;
    avg_last3: string | null;
    season_total: string;
    season_avg: string | null;
    price_before: string | null;
    price_after: string | null;
    price_change: string | null;
  };
  const stats = async (roundId: number) =>
    new Map((await rows<Stat>(c, `SELECT * FROM players_statistics WHERE round_id = $1`, [roundId])).map((s) => [s.player_id, s]));
  const prices = async () => new Map((await rows<{ id: number; price: string | null }>(c, `SELECT id, price FROM players`)).map((p) => [p.id, num(p.price)]));

  it('writes each player’s Round statistics and new price only when the Round is completed', async () => {
    const { r1, t1, t2, ids } = await season();
    await w.lockAndComplete(t1);
    expect((await stats(r1)).size).toBe(0);
    expect((await prices()).get(ids.a)).toBe(10);

    expect(await w.lockAndComplete(t2)).toBe('TRADES_OPEN');
    const s = await stats(r1);
    expect(s.size).toBe(7);
    expect(s.get(ids.a)).toMatchObject({ games: 2, round_score: '31.0', price_before: '10.0', price_after: '10.6', price_change: '0.6' });
    expect(s.get(ids.b)).toMatchObject({ games: 1, round_score: '4.0', price_after: '7.6', price_change: '-0.4' });
    expect(s.get(ids.c)).toMatchObject({ games: 0, round_score: '0.0', price_after: '4.1', price_change: '-0.1' });
    expect(s.get(ids.d)).toMatchObject({ games: 0, price_after: '6.0', price_change: '0.0' });
    expect(s.get(ids.e)).toMatchObject({ round_score: '0.0', price_after: '7.0', price_change: '0.0' });
    expect(s.get(ids.hc)).toMatchObject({ round_score: '5.0', price_after: '5.1' });
    expect(s.get(ids.np)).toMatchObject({ price_before: null, price_after: null, price_change: null });

    const p = await prices();
    expect([p.get(ids.a), p.get(ids.b), p.get(ids.c), p.get(ids.d), p.get(ids.e), p.get(ids.hc), p.get(ids.np)]).toEqual([
      10.6, 7.6, 4.1, 6, 7, 5.1, null,
    ]);
  });

  it('keeps averages over the Rounds a player had games in, and season totals per game', async () => {
    const { t1, t2, r2, r2t1, ids } = await season();
    await w.lockAndComplete(t1);
    await w.lockAndComplete(t2);
    expect(await w.lockAndComplete(r2t1)).toBe('SEASON_OVER');
    const s = await stats(r2);
    // a: Rounds 31.0 and 5.0 → avg 18.0; 36.0 over 3 games → 12.0; 5.0 at 10.6 → −0.56 → −0.6
    expect(s.get(ids.a)).toMatchObject({ games: 1, avg_last3: '18.0', season_total: '36.0', season_avg: '12.0', price_after: '10.0' });
    // c never played: no average, total 0, and the floor stops him at 4.0
    expect(s.get(ids.c)).toMatchObject({ games: 0, avg_last3: null, season_total: '0.0', season_avg: null, price_after: '4.0' });
  });
});
