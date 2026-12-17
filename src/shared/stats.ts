// The season stats payload (GET /api/public/stats/season), shared by Express (builds it) and the Nuxt app (reads
// it). Players, clubs, Rounds and games are sent once; every box-score line is a plain number array, so a whole
// season stays small. The browser computes PIR and FPT from the categories and the game score with the helpers
// below (the same formula as src/game/scoring.ts and the engine SQL).

/** Bump when the shape changes, so a browser holding an old copy fetches again. */
export const STATS_PAYLOAD_VERSION = 1;

/** Positions of the numbers in a line. */
export const L = {
  game: 0,
  /** Index into `players`, or -1 for a player who is not a game player (still counted in his club's totals). */
  player: 1,
  /** 1 home, 0 away. */
  home: 2,
  seconds: 3,
  pts: 4,
  fgm2: 5,
  fga2: 6,
  fgm3: 7,
  fga3: 8,
  ftm: 9,
  fta: 10,
  oreb: 11,
  dreb: 12,
  ast: 13,
  stl: 14,
  to: 15,
  blk: 16,
  blka: 17,
  fc: 18,
  fr: 19,
  plusMinus: 20,
} as const;
export const LINE_LENGTH = 21;
export type StatLine = number[];

export interface StatsClub {
  code: string;
  name: string;
  shortName: string;
  /** The code the official site shows (TM column). */
  tvCode: string | null;
  crestUrl: string | null;
}

export interface StatsRound {
  number: number;
  name: string;
  /** RS / PI / PO / FF */
  phase: string;
  turns: { number: number; gameDate: string }[];
}

export interface StatsGame {
  code: string;
  round: number;
  /** The Turn of its Round (null: not in a built Round). */
  turn: number | null;
  home: string;
  away: string;
  homeScore: number | null;
  awayScore: number | null;
  overtimes: number;
  played: boolean;
  tipOffAt: string | null;
  /** Date and time confirmed (else the app shows TBC). */
  confirmed: boolean;
}

export interface StatsPlayer {
  id: number;
  code: string;
  surname: string;
  firstName: string;
  position: 'G' | 'F' | 'C' | 'HC';
  club: string;
  price: number | null;
  initialValue: number | null;
  /** The season's change so far (price − initial value), as the official PLUS column. */
  plus: number | null;
  availabilityStatus: string;
  /** The label for the availability bar ("Game-time decision"). */
  availability: string;
  active: boolean;
  headshotUrl: string | null;
}

export interface SeasonStats {
  version: number;
  season: string;
  clubs: StatsClub[];
  rounds: StatsRound[];
  games: StatsGame[];
  players: StatsPlayer[];
  /** One line per player per played game (see `L`). */
  lines: StatLine[];
  /** Head coaches: [game index, player index, points] for each played game of their current club. */
  coachLines: [number, number, number][];
}

// ---- GET /api/public/standings (rows from src/game/standings.ts) ----

export interface WinLoss {
  w: number;
  l: number;
}

export interface StandingsRow {
  rank: number;
  club: string;
  played: number;
  wins: number;
  losses: number;
  /** 0–100, one decimal. */
  winPct: number;
  pointsFor: number;
  pointsAgainst: number;
  diff: number;
  home: WinLoss;
  away: WinLoss;
  overtime: WinLoss;
  last10: WinLoss;
  /** "W3", "L1", or "" before the first game. */
  streak: string;
}

export interface StandingsResponse {
  season: string;
  /** The last regular-season Round with a played game (null before the first). */
  afterRound: number | null;
  clubs: StatsClub[];
  rows: StandingsRow[];
}

// ---- GET /api/public/schedule ----

export interface ScheduleGame {
  code: string;
  home: string;
  away: string;
  homeScore: number | null;
  awayScore: number | null;
  overtimes: number;
  played: boolean;
  /** PLAYED / POSTPONED / CANCELLED (the Turn control outcome). */
  outcome: string;
  tipOffAt: string | null;
  confirmed: boolean;
}

export interface ScheduleRound {
  number: number;
  name: string;
  phase: string;
  status: string;
  turns: { number: number; gameDate: string; lockAt: string | null; games: ScheduleGame[] }[];
}

export interface ScheduleResponse {
  season: string;
  /** The game's current Round (null before the season or after it). */
  currentRound: number | null;
  clubs: StatsClub[];
  rounds: ScheduleRound[];
}

/** Rounds to 1 decimal, halves away from zero (as round1 in src/game/scoring.ts). */
export function round1(value: number): number {
  const rounded = Math.round(Math.abs(value) * 10 + 1e-9) / 10;
  return value < 0 ? -rounded || 0 : rounded;
}

/** Performance index rating of a line (matches the API's valuation). */
export function linePir(l: StatLine): number {
  const missed = l[L.fga2]! - l[L.fgm2]! + (l[L.fga3]! - l[L.fgm3]!) + (l[L.fta]! - l[L.ftm]!);
  return (
    l[L.pts]! + l[L.oreb]! + l[L.dreb]! + l[L.ast]! + l[L.stl]! + l[L.blk]! + l[L.fr]! - l[L.to]! - l[L.blka]! - l[L.fc]! - missed
  );
}

/** Whether the line's side won its game; null without a final, untied score. */
export function lineWon(l: StatLine, g: Pick<StatsGame, 'homeScore' | 'awayScore'>): boolean | null {
  if (g.homeScore === null || g.awayScore === null || g.homeScore === g.awayScore) return null;
  return l[L.home] === 1 ? g.homeScore > g.awayScore : g.awayScore > g.homeScore;
}

/** FPT of a line: PIR plus 10% of |PIR| on a win, rounded to 1 decimal (the market's base score). */
export function lineFpt(l: StatLine, g: Pick<StatsGame, 'homeScore' | 'awayScore'>): number {
  const pir = linePir(l);
  return round1(lineWon(l, g) ? pir + 0.1 * Math.abs(pir) : pir);
}

/** The club a line belongs to. */
export function lineClub(l: StatLine, g: Pick<StatsGame, 'home' | 'away'>): string {
  return l[L.home] === 1 ? g.home : g.away;
}

/**
 * Head coach points from his club's result (as coachScore in src/game/scoring.ts and f27_coach_score):
 * win +10 (1–10 or overtime), +20 (11–20), +25 (21+); loss −5, −10, −20; 0 without a result.
 */
export function coachPoints(own: number | null, opp: number | null, overtimes: number): number {
  if (own === null || opp === null || own === opp) return 0;
  const margin = Math.abs(own - opp);
  const close = overtimes > 0 || margin <= 10;
  if (own > opp) return close ? 10 : margin <= 20 ? 20 : 25;
  return close ? -5 : margin <= 20 ? -10 : -20;
}
