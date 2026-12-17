// Regular-season standings (src/game/standings.ts): records, splits, streaks and the EuroLeague tie-break.
import { describe, expect, it } from 'vitest';
import { computeStandings, type StandingsGame } from '../src/game/standings.js';

let clock = 0;
const g = (home: string, away: string, hs: number, as: number, over: Partial<StandingsGame> = {}): StandingsGame => ({
  home,
  away,
  homeScore: hs,
  awayScore: as,
  overtimes: 0,
  homeOtPoints: 0,
  awayOtPoints: 0,
  played: true,
  when: ++clock,
  ...over,
});

describe('computeStandings', () => {
  it('counts wins, losses, points, home/away and overtime records, last 10 and the streak', () => {
    const rows = computeStandings(
      ['AAA', 'BBB'],
      [g('AAA', 'BBB', 80, 70), g('BBB', 'AAA', 90, 85, { overtimes: 1, homeOtPoints: 12, awayOtPoints: 7 }), g('AAA', 'BBB', 77, 70), g('AAA', 'BBB', 77, 70, { played: false, homeScore: null, awayScore: null })],
    );
    const a = rows.find((r) => r.club === 'AAA')!;
    expect(a).toMatchObject({
      rank: 1,
      played: 3,
      wins: 2,
      losses: 1,
      winPct: 66.7,
      // The overtime game counts 78–78 for points (overtime left out), but still as a loss.
      pointsFor: 235,
      pointsAgainst: 218,
      diff: 17,
      home: { w: 2, l: 0 },
      away: { w: 0, l: 1 },
      overtime: { w: 0, l: 1 },
      last10: { w: 2, l: 1 },
      streak: 'W1',
    });
    expect(rows.find((r) => r.club === 'BBB')).toMatchObject({ rank: 2, wins: 1, losses: 2, streak: 'L1', overtime: { w: 1, l: 0 } });
  });

  it('lists clubs without games, and ignores unplayed or level games', () => {
    const rows = computeStandings(['ZZZ', 'AAA'], [g('AAA', 'ZZZ', 70, 70)]);
    expect(rows.map((r) => [r.club, r.played, r.streak, r.winPct])).toEqual([
      ['AAA', 0, '', 0],
      ['ZZZ', 0, '', 0],
    ]);
  });

  it('breaks a two-club tie on head-to-head wins once both games are played', () => {
    // A and B both 2–2. B has the far better point difference, but A won both their games.
    const rows = computeStandings(
      ['A', 'B', 'C', 'D'],
      [g('A', 'B', 71, 70), g('B', 'A', 69, 70), g('B', 'C', 100, 60), g('B', 'D', 100, 60), g('C', 'A', 80, 70), g('D', 'A', 75, 70)],
    );
    expect(rows.slice(0, 2).map((r) => [r.club, r.wins])).toEqual([
      ['A', 2],
      ['B', 2],
    ]);
  });

  it('skips head-to-head while the tied clubs have met only once (as euroleague.net does mid-season)', () => {
    // A and B both 2–1 and A won their only game, but B's point difference is far better.
    const rows = computeStandings(
      ['A', 'B', 'C', 'D'],
      [g('A', 'B', 71, 70), g('B', 'C', 100, 60), g('B', 'D', 100, 60), g('C', 'A', 80, 70), g('A', 'D', 75, 70)],
    );
    expect(rows.slice(0, 2).map((r) => r.club)).toEqual(['B', 'A']);
  });

  it('leaves overtime points out of the point difference', () => {
    // A won 100–80 after overtime, but the game was 75–75 after 40 minutes; B won 85–80 in regulation.
    const rows = computeStandings(
      ['A', 'B', 'C', 'D'],
      [g('A', 'C', 100, 80, { overtimes: 1, homeOtPoints: 25, awayOtPoints: 5 }), g('B', 'D', 85, 80)],
    );
    expect(rows.slice(0, 2).map((r) => [r.club, r.diff])).toEqual([
      ['B', 5],
      ['A', 0],
    ]);
  });

  it('uses head-to-head point difference when head-to-head wins are level', () => {
    // A and B 1–1 against each other: A won by 10, B by 3. Both 1–1 overall.
    const rows = computeStandings(['A', 'B'], [g('A', 'B', 80, 70), g('B', 'A', 73, 70)]);
    expect(rows.map((r) => r.club)).toEqual(['A', 'B']);
  });

  it('restarts head-to-head inside a smaller group after a three-club tie splits', () => {
    // A, B and C are all 4–3, and every pair has played twice. Among the three, A won all four of its games, so A
    // is first; B and C then start again on their own two games: 1–1 in wins, and B is +8 against C on points.
    // On overall point difference alone the order would be C, B, A.
    const games = [
      g('A', 'B', 80, 70),
      g('B', 'A', 70, 80),
      g('A', 'C', 80, 70),
      g('C', 'A', 70, 80),
      g('B', 'C', 90, 80),
      g('C', 'B', 72, 70),
      // Outside the group: A loses three times, B and C win three times each (C by far more).
      g('X', 'A', 100, 50),
      g('Y', 'A', 100, 50),
      g('Z', 'A', 100, 50),
      g('B', 'X', 61, 60),
      g('B', 'Y', 61, 60),
      g('B', 'Z', 61, 60),
      g('C', 'X', 90, 60),
      g('C', 'Y', 90, 60),
      g('C', 'Z', 90, 60),
    ];
    const rows = computeStandings(['A', 'B', 'C', 'X', 'Y', 'Z'], games);
    const group = rows.filter((r) => ['A', 'B', 'C'].includes(r.club));
    expect(group.map((r) => [r.club, r.wins, r.losses])).toEqual([
      ['A', 4, 3],
      ['B', 4, 3],
      ['C', 4, 3],
    ]);
  });

  it('falls back to overall point difference, then points scored', () => {
    // A and B never met; both 1–0. B won by more.
    expect(computeStandings(['A', 'B', 'C', 'D'], [g('A', 'C', 80, 79), g('B', 'D', 90, 70)]).slice(0, 2).map((r) => r.club)).toEqual(['B', 'A']);
    // Same margin: more points scored first.
    expect(computeStandings(['A', 'B', 'C', 'D'], [g('A', 'C', 80, 70), g('B', 'D', 90, 80)]).slice(0, 2).map((r) => r.club)).toEqual(['B', 'A']);
  });

  it('keeps only the last 10 games in L10 and counts the streak from the latest game', () => {
    const games = Array.from({ length: 12 }, (_, i) => (i < 3 ? g('A', 'B', 70, 80) : g('A', 'B', 80, 70)));
    const a = computeStandings(['A', 'B'], games).find((r) => r.club === 'A')!;
    expect(a.last10).toEqual({ w: 9, l: 1 });
    expect(a.streak).toBe('W9');
  });
});
