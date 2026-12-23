// Player performances and Turn points (f27_turn_performances, f27_turn_userteam_scores, f27_coach_score).
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { connect, num, one, pirLine, reset, rows, World, type Client, type Role } from './helpers.js';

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

type Perf = { player_code: string; outcome: string; dnp: boolean; won: boolean | null; pir: number | null; base_score: string };
const perfs = async (turnId: number) =>
  rows<Perf>(
    c,
    `SELECT p.player_code, pp.outcome, pp.dnp, pp.won, pp.pir, pp.base_score
       FROM players_performance pp JOIN players p ON p.id = pp.player_id WHERE pp.turn_id = $1 ORDER BY p.player_code`,
    [turnId],
  );
const byCode = async (turnId: number) => new Map((await perfs(turnId)).map((p) => [p.player_code, p]));
const turnScore = async (teamId: number, turnId: number) =>
  num((await one<{ score: string }>(c, `SELECT score FROM userteam_turns WHERE userteam_id = $1 AND turn_id = $2`, [teamId, turnId])).score);

describe('f27_coach_score', () => {
  it.each([
    [80, 70, 0, 10],
    [81, 70, 0, 20],
    [90, 70, 0, 20],
    [91, 70, 0, 25],
    [70, 80, 0, -5],
    [70, 81, 0, -10],
    [70, 90, 0, -10],
    [70, 91, 0, -20],
    [100, 80, 1, 10],
    [80, 100, 2, -5],
    [75, 75, 0, 0],
    [null, 70, 0, 0],
  ])('own %s, opponent %s, %s OT → %s', async (own, opp, ot, expected) => {
    const row = await one<{ s: number }>(c, `SELECT f27_coach_score($1, $2, $3) AS s`, [own, opp, ot]);
    expect(row.s).toBe(expected);
  });
});

describe('player performances', () => {
  it('scores PIR plus 10% of |PIR| on a win, DNP as 0, and coaches by their band even without a stat line', async () => {
    const r1 = await w.round(1);
    const t1 = await w.turn(r1, 1, -2);
    const t2 = await w.turn(r1, 2, 24);
    await w.round(2).then((r2) => w.turn(r2, 1, 24 * 7));
    const g1 = await w.game(t1, 'AAA', 'BBB', { home: 80, away: 70 });
    await w.game(t2, 'CCC', 'DDD');
    await w.player('aWin', 'AAA', 'G');
    await w.player('aNeg', 'AAA', 'F');
    await w.player('aFull', 'AAA', 'F');
    await w.player('aDnp', 'AAA', 'C');
    await w.player('aZeroMin', 'AAA', 'C');
    await w.player('bLose', 'BBB', 'G');
    await w.player('aHC', 'AAA', 'HC');
    await w.player('bHC', 'BBB', 'HC');
    await w.player('cLater', 'CCC', 'G');
    await w.player('aGone', 'AAA', 'G', 10, false);
    await w.line(g1, 'aWin', 'AAA', true, pirLine(18));
    await w.line(g1, 'aNeg', 'AAA', true, pirLine(-3));
    // 20 + 5 + 3 + 1 + 4 − 2 − 3 − 4 missed 2s − 3 missed 3s − 1 missed FT = 20
    await w.line(g1, 'aFull', 'AAA', true, { pts: 20, fgm2: 6, fga2: 10, fgm3: 2, fga3: 5, ftm: 2, fta: 3, reb: 5, ast: 3, stl: 1, to: 2, fc: 3, fd: 4 });
    await w.line(g1, 'aZeroMin', 'AAA', true, { min: 0 });
    await w.line(g1, 'bLose', 'BBB', false, pirLine(17));
    await w.settings(r1, t1, 'TRADES_OPEN');

    expect(await w.lockAndComplete(t1)).toBe('SUBS_OPEN');
    const p = await byCode(t1);
    expect(p.get('aWin')).toMatchObject({ dnp: false, won: true, pir: 18, base_score: '19.8' });
    expect(p.get('aNeg')).toMatchObject({ pir: -3, base_score: '-2.7' });
    expect(p.get('aFull')).toMatchObject({ pir: 20, base_score: '22.0' });
    expect(p.get('aDnp')).toMatchObject({ dnp: true, pir: null, base_score: '0.0' });
    expect(p.get('aZeroMin')).toMatchObject({ dnp: true, pir: null, base_score: '0.0' });
    expect(p.get('bLose')).toMatchObject({ won: false, pir: 17, base_score: '17.0' });
    expect(p.get('aHC')).toMatchObject({ dnp: false, pir: null, base_score: '10.0' });
    expect(p.get('bHC')).toMatchObject({ base_score: '-5.0' });
    // Not his Turn, and an inactive player without a stat line is left out.
    expect(p.has('cLater')).toBe(false);
    expect(p.has('aGone')).toBe(false);
  });

  it('is re-runnable: a second run rewrites the Turn rows instead of adding to them', async () => {
    const r1 = await w.round(1);
    const t1 = await w.turn(r1, 1, -2);
    const g1 = await w.game(t1, 'AAA', 'BBB', { home: 80, away: 70 });
    await w.player('aWin', 'AAA', 'G');
    await w.line(g1, 'aWin', 'AAA', true, pirLine(18));
    const first = await one<{ n: number }>(c, `SELECT f27_turn_performances($1) AS n`, [t1]);
    const second = await one<{ n: number }>(c, `SELECT f27_turn_performances($1) AS n`, [t1]);
    expect(second.n).toBe(first.n);
    expect((await perfs(t1)).length).toBe(first.n);
  });
});

describe('Turn points', () => {
  it('doubles the captain, halves the bench and rounds each player half away from zero', async () => {
    const r1 = await w.round(1);
    const t1 = await w.turn(r1, 1, -2);
    await w.turn(r1, 2, 24);
    const g1 = await w.game(t1, 'AAA', 'BBB', { home: 80, away: 70 });
    const cap = await w.player('cap', 'AAA', 'G');
    const sixth = await w.player('sixth', 'AAA', 'G');
    const bench19 = await w.player('bench19', 'AAA', 'G');
    const loser = await w.player('loser', 'BBB', 'F');
    const benchNeg = await w.player('benchNeg', 'AAA', 'F');
    const coach = await w.player('coach', 'AAA', 'HC');
    const idle = await w.players('z', 'ZZZ', 'G', 5);
    await w.line(g1, 'cap', 'AAA', true, pirLine(18)); // 19.8 × 2 = 39.6
    await w.line(g1, 'sixth', 'AAA', true, pirLine(-3)); // −2.7
    await w.line(g1, 'bench19', 'AAA', true, pirLine(19)); // 20.9 × 0.5 = 10.45 → 10.5
    await w.line(g1, 'loser', 'BBB', false, pirLine(17)); // 17.0
    await w.line(g1, 'benchNeg', 'AAA', true, pirLine(-3)); // −2.7 × 0.5 = −1.35 → −1.4
    // coach: AAA won by 10 → +10. Total 39.6 − 2.7 + 10.5 + 17.0 − 1.4 + 10 = 73.0
    const squad = [cap, idle[0]!, sixth, bench19, loser, idle[1]!, benchNeg, idle[2]!, idle[3]!, idle[4]!, coach];
    const team = await w.userteam({ squad, captain: cap });
    await w.settings(r1, t1, 'TRADES_OPEN');

    await w.lockAndComplete(t1);
    expect(await turnScore(team, t1)).toBe(73);
  });

  it('scores a player in the Turn his club plays, with his role at that Turn’s lock', async () => {
    const r1 = await w.round(1);
    const t1 = await w.turn(r1, 1, -2);
    const t2 = await w.turn(r1, 2, 24);
    await w.round(2).then((r2) => w.turn(r2, 1, 24 * 7));
    await w.game(t1, 'AAA', 'BBB', { home: 80, away: 70 });
    const g2 = await w.game(t2, 'CCC', 'DDD', { home: 90, away: 60 });
    const star = await w.player('star', 'CCC', 'G');
    const idle = await w.players('z', 'ZZZ', 'G', 10);
    await w.line(g2, 'star', 'CCC', true, pirLine(10)); // 11.0
    const roles: Role[] = ['STARTER', 'STARTER', 'SIXTH', 'BENCH', 'STARTER', 'STARTER', 'BENCH', 'BENCH', 'STARTER', 'BENCH', 'COACH'];
    // star sits on the bench (slot 4) at the T1 lock
    const team = await w.userteam({ squad: [idle[0]!, idle[1]!, idle[2]!, star, ...idle.slice(3, 10)], captain: idle[0]!, roles });
    await w.settings(r1, t1, 'TRADES_OPEN');
    await w.lockAndComplete(t1);
    expect(await turnScore(team, t1)).toBe(0);

    // Between the Turns he moves to the court and becomes captain.
    await c.query(`UPDATE userteam_slots SET role = 'STARTER' WHERE userteam_id = $1 AND slot = 4`, [team]);
    await c.query(`UPDATE userteam_slots SET role = 'BENCH' WHERE userteam_id = $1 AND slot = 1`, [team]);
    await c.query(`UPDATE userteams SET captain_player_id = $2 WHERE id = $1`, [team, star]);
    await w.lockAndComplete(t2);
    expect(await turnScore(team, t2)).toBe(22);
    // The T1 snapshot still shows him on the bench.
    const t1Lineup = await one<{ role: string }>(
      c,
      `SELECT e ->> 'role' AS role FROM userteam_turns ut, jsonb_array_elements(ut.lineup -> 'slots') e
        WHERE ut.userteam_id = $1 AND ut.turn_id = $2 AND (e ->> 'playerId')::int = $3`,
      [team, t1, star],
    );
    expect(t1Lineup.role).toBe('BENCH');
  });

  it('halves a benched starter\'s earlier points when the next Turn locks, and leaves other teams alone', async () => {
    const r1 = await w.round(1);
    const t1 = await w.turn(r1, 1, -2);
    const t2 = await w.turn(r1, 2, 24);
    await w.round(2).then((r2) => w.turn(r2, 1, 24 * 7));
    const g1 = await w.game(t1, 'AAA', 'BBB', { home: 80, away: 70 });
    const g2 = await w.game(t2, 'CCC', 'DDD', { home: 90, away: 60 });
    const poor = await w.player('poor', 'AAA', 'G');
    const late = await w.player('late', 'CCC', 'G');
    await w.line(g1, 'poor', 'AAA', true, pirLine(3)); // 3.3
    await w.line(g2, 'late', 'CCC', true, pirLine(10)); // 11.0
    const idle = await w.players('z', 'ZZZ', 'G', 9);
    const squad = [idle[0]!, poor, idle[1]!, late, ...idle.slice(2)];
    const swaps = await w.userteam({ squad, captain: idle[0]! });
    const keeps = await w.userteam({ squad, captain: idle[0]! });
    await w.settings(r1, t1, 'TRADES_OPEN');
    await w.lockAndComplete(t1);
    expect(await turnScore(swaps, t1)).toBe(3.3);

    await c.query(`UPDATE userteam_slots SET role = 'BENCH' WHERE userteam_id = $1 AND slot = 2`, [swaps]);
    await c.query(`UPDATE userteam_slots SET role = 'STARTER' WHERE userteam_id = $1 AND slot = 4`, [swaps]);
    await c.query(`SELECT f27_lock_turn($1)`, [t2]);
    expect(await turnScore(swaps, t1)).toBe(1.7); // 1.65, halves away from zero
    expect(await turnScore(keeps, t1)).toBe(3.3);
    const round = async (team: number) =>
      one<{ score: string; rank: number }>(c, `SELECT score, rank FROM userteam_rounds WHERE userteam_id = $1 AND round_id = $2`, [team, r1]);
    expect(await round(swaps)).toEqual({ score: '1.7', rank: 2 });

    await w.lockAndComplete(t2);
    expect(await turnScore(swaps, t2)).toBe(11);
    expect(await turnScore(keeps, t2)).toBe(5.5);
    expect(await round(swaps)).toEqual({ score: '12.7', rank: 1 });
    expect(await round(keeps)).toEqual({ score: '8.8', rank: 2 });
  });

  it('awards the season average for postponed and cancelled games; the captain is ×1 when postponed, ×2 when cancelled', async () => {
    const r1 = await w.round(1);
    const t1 = await w.turn(r1, 1, -4);
    const t2 = await w.turn(r1, 2, 1);
    const t3 = await w.turn(r1, 3, 2);
    const t4 = await w.turn(r1, 4, 3);
    const g1 = await w.game(t1, 'AAA', 'BBB', { home: 80, away: 70 }); // AAA wins by 10: coach +10
    const g2 = await w.game(t2, 'AAA', 'CCC', { home: 81, away: 70 }); // AAA by 11: +20
    const g3 = await w.game(t3, 'AAA', 'DDD', { home: 60, away: 85 }); // AAA loses by 25: −20
    await w.game(t4, 'AAA', 'BBB', { outcome: 'POSTPONED' });
    await w.game(t4, 'CCC', 'DDD', { outcome: 'CANCELLED' });
    const aHist = await w.player('aHist', 'AAA', 'G');
    const cHist = await w.player('cHist', 'CCC', 'G');
    const aHC = await w.player('aHC', 'AAA', 'HC');
    await w.line(g1, 'aHist', 'AAA', true, pirLine(9)); // 9.9
    // g2: aHist doesn't play (DNP, not in his average); cHist 10, lost → 10.0
    await w.line(g2, 'cHist', 'CCC', false, pirLine(10));
    await w.line(g3, 'aHist', 'AAA', true, pirLine(20)); // lost → 20.0
    // aHist average (9.9 + 20.0) / 2 = 14.95 → 15.0; cHist 10.0; coach (10 + 20 − 20) / 3 = 3.33 → 3.3
    const idle = await w.players('z', 'ZZZ', 'G', 8);
    const squad = [aHist, cHist, ...idle, aHC];
    const capPostponed = await w.userteam({ squad, captain: aHist });
    const capCancelled = await w.userteam({ squad, captain: cHist });
    await w.settings(r1, t1, 'TRADES_OPEN');
    for (const t of [t1, t2, t3]) await w.lockAndComplete(t);
    expect(await w.lockAndComplete(t4)).toBe('SEASON_OVER');

    const p = await byCode(t4);
    expect(p.get('aHist')).toMatchObject({ outcome: 'POSTPONED', dnp: false, won: null, pir: null, base_score: '15.0' });
    expect(p.get('cHist')).toMatchObject({ outcome: 'CANCELLED', base_score: '10.0' });
    expect(p.get('aHC')).toMatchObject({ outcome: 'POSTPONED', base_score: '3.3' });
    // 15.0 + 10.0 + 3.3, the captain doubled only on the cancelled game
    expect(await turnScore(capPostponed, t4)).toBe(28.3);
    expect(await turnScore(capCancelled, t4)).toBe(38.3);
  });
});
