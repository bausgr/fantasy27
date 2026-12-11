// Base score (Phase 4 Leaders): PIR from the stat line, the 10% win bonus and rounding.
import { describe, expect, it } from 'vitest';
import { baseScore, pirFromStats, round1, sideWon, type PirStats } from '../src/game/scoring.js';
import { fixtureJson } from './helpers.js';

type Side = { players: { stats: PirStats & { valuation: number } }[] };

describe('pirFromStats', () => {
  it("matches the API's valuation for every player in the fixture game", () => {
    const game = fixtureJson('stats.json') as { local: Side; road: Side };
    const players = [...game.local.players, ...game.road.players];
    expect(players.length).toBeGreaterThan(2);
    for (const { stats } of players) expect(pirFromStats(stats)).toBe(stats.valuation);
  });

  it('subtracts turnovers, blocks against, fouls committed and missed shots', () => {
    const zero: PirStats = {
      points: 0,
      totalRebounds: 0,
      assistances: 0,
      steals: 0,
      blocksFavour: 0,
      foulsReceived: 0,
      turnovers: 2,
      blocksAgainst: 1,
      foulsCommited: 3,
      fieldGoalsMade2: 0,
      fieldGoalsAttempted2: 2,
      fieldGoalsMade3: 0,
      fieldGoalsAttempted3: 1,
      freeThrowsMade: 1,
      freeThrowsAttempted: 3,
    };
    expect(pirFromStats({ ...zero, points: 1 })).toBe(1 - 2 - 1 - 3 - 3 - 2);
  });
});

describe('baseScore', () => {
  it('adds 10% of the score on a win', () => {
    expect(baseScore(18, true)).toBe(19.8);
    expect(baseScore(18, false)).toBe(18);
    expect(baseScore(18, null)).toBe(18);
  });

  it('adds 10% of the size of a negative score on a win', () => {
    expect(baseScore(-3, true)).toBe(-2.7);
    expect(baseScore(-3, false)).toBe(-3);
  });

  it('gives 0 for 0 on a win, never -0', () => {
    expect(Object.is(baseScore(0, true), 0)).toBe(true);
  });
});

describe('round1', () => {
  it('rounds halves away from zero', () => {
    expect(round1(2.25)).toBe(2.3);
    expect(round1(-2.25)).toBe(-2.3);
    expect(round1(19.800000000000001)).toBe(19.8);
    expect(round1(-0.04)).toBe(0);
  });
});

describe('sideWon', () => {
  it('reads the final score from either side', () => {
    expect(sideWon(true, 80, 70)).toBe(true);
    expect(sideWon(false, 80, 70)).toBe(false);
    expect(sideWon(false, 70, 80)).toBe(true);
    expect(sideWon(true, null, 80)).toBeNull();
    expect(sideWon(true, 80, 80)).toBeNull();
  });
});
