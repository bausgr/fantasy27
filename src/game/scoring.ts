// Fantasy scoring. Phase 4 uses the base score (Leaders on the home page); Phase 6 adds captain, bench and coach
// (live scores in TS; final scores in the SQL engine, migration turn_engine, with the same rules).
import type { ElgPlayerGameStat } from '../generated/prisma/client.js';

/** The stat-line columns the PIR formula reads. */
export type PirStats = Pick<
  ElgPlayerGameStat,
  | 'points'
  | 'totalRebounds'
  | 'assistances'
  | 'steals'
  | 'blocksFavour'
  | 'foulsReceived'
  | 'turnovers'
  | 'blocksAgainst'
  | 'foulsCommited'
  | 'fieldGoalsMade2'
  | 'fieldGoalsAttempted2'
  | 'fieldGoalsMade3'
  | 'fieldGoalsAttempted3'
  | 'freeThrowsMade'
  | 'freeThrowsAttempted'
>;

/**
 * Performance index rating: PTS + REB + AST + STL + BLK + fouls drawn − TO − blocks against − fouls committed
 * − missed field goals − missed free throws. Matches the API's `valuation`.
 */
export function pirFromStats(s: PirStats): number {
  const missedFieldGoals = s.fieldGoalsAttempted2 - s.fieldGoalsMade2 + (s.fieldGoalsAttempted3 - s.fieldGoalsMade3);
  const missedFreeThrows = s.freeThrowsAttempted - s.freeThrowsMade;
  return (
    s.points +
    s.totalRebounds +
    s.assistances +
    s.steals +
    s.blocksFavour +
    s.foulsReceived -
    s.turnovers -
    s.blocksAgainst -
    s.foulsCommited -
    missedFieldGoals -
    missedFreeThrows
  );
}

/** Rounds to 1 decimal, halves away from zero (2.25 → 2.3, −2.25 → −2.3). */
export function round1(value: number): number {
  const rounded = Math.round(Math.abs(value) * 10 + 1e-9) / 10;
  return value < 0 ? -rounded || 0 : rounded;
}

/** The share of |score| added when the player's team wins. */
export const WIN_BONUS = 0.1;

/**
 * Base score of one game: PIR, plus 10% of |PIR| when the player's team won (final games only: pass `won`
 * as null while the game is not final). Rounded to 1 decimal at the end.
 */
export function baseScore(pir: number, won: boolean | null): number {
  return round1(won ? pir + WIN_BONUS * Math.abs(pir) : pir);
}

/** Whether the player's side won a final game; null when the score is missing or tied. */
export function sideWon(isHome: boolean, homeScore: number | null, awayScore: number | null): boolean | null {
  if (homeScore === null || awayScore === null || homeScore === awayScore) return null;
  return isHome ? homeScore > awayScore : awayScore > homeScore;
}

/**
 * Head coach points from his club's result (the same bands as f27_coach_score in the turn_engine migration):
 * win +10 (1–10 or overtime), +20 (11–20), +25 (21+); loss −5 (1–10 or overtime), −10 (11–20), −20 (21+);
 * 0 without a result. Live, the current margin counts.
 */
export function coachScore(own: number | null, opp: number | null, overtimes: number = 0): number {
  if (own === null || opp === null || own === opp) return 0;
  const margin = Math.abs(own - opp);
  const close = overtimes > 0 || margin <= 10;
  if (own > opp) return close ? 10 : margin <= 20 ? 20 : 25;
  return close ? -5 : margin <= 20 ? -10 : -20;
}

/** Turn points of one player in a lineup: captain ×2 (×1 on a postponed game's awarded average), bench ×0.5. */
export function lineupPoints(base: number, role: string, isCaptain: boolean, outcome: string = 'PLAYED'): number {
  const multiplier = role === 'BENCH' ? 0.5 : role === 'STARTER' && isCaptain && outcome !== 'POSTPONED' ? 2 : 1;
  return round1(base * multiplier);
}
