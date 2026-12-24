import type { AvailabilityStatus, GamePosition } from '../generated/prisma/client.js';

/**
 * Per-competition game rules: positions, squad shape, formations and availability.
 * Everything competition-specific sits here so another league can be added as one more entry.
 */
export interface CompetitionRules {
  competition: string;
  name: string;
  /** Positions in display order (the head coach last). */
  positions: readonly GamePosition[];
  /** Squad slots per position: 4 G, 4 F, 2 C + 1 head coach. */
  squad: Readonly<Record<GamePosition, number>>;
  /** Starting-five shapes as guards-forwards-centers. The 6th man can be any position; the other 4 sit on the bench. */
  formations: readonly string[];
  /** Roster position number (elg_season_rosters.position) → game position. */
  rosterPositions: Readonly<Record<number, GamePosition>>;
  /** Roster type (elg_season_rosters.type) that is the head coach. */
  coachType: string;
  /** Roster type of a player. */
  playerType: string;
}

export const EUROLEAGUE: CompetitionRules = {
  competition: 'E',
  name: 'EuroLeague',
  positions: ['G', 'F', 'C', 'HC'],
  squad: { G: 4, F: 4, C: 2, HC: 1 },
  formations: ['2-2-1', '1-2-2', '2-1-2', '1-3-1', '3-1-1'],
  rosterPositions: { 1: 'G', 2: 'F', 3: 'C' },
  coachType: 'E',
  playerType: 'J',
};

const RULES: Readonly<Record<string, CompetitionRules>> = { E: EUROLEAGUE };

/** The default (and for now only) competition. */
export const DEFAULT_COMPETITION = 'E';

/**
 * Userteams that take part in the game. "Delete team" only sets `deactivated_at`: every query that reads or counts
 * userteams spreads this filter, so a deactivated team shows nowhere.
 */
export const ACTIVE_TEAM = { deactivatedAt: null } as const;

export function rulesFor(competition: string = DEFAULT_COMPETITION): CompetitionRules {
  const rules = RULES[competition];
  if (!rules) throw new Error(`No game rules for competition "${competition}"`);
  return rules;
}

/** Game position for a roster stint: the head coach type → HC; position 1/2/3 → G/F/C; anything else → null. */
export function positionFromRoster(
  type: string,
  position: number | null | undefined,
  rules: CompetitionRules = EUROLEAGUE,
): GamePosition | null {
  if (type === rules.coachType) return 'HC';
  if (type !== rules.playerType || position === null || position === undefined) return null;
  return rules.rosterPositions[position] ?? null;
}

/** Availability statuses in order, from fit to out. */
export const AVAILABILITY_STATUSES = [
  'READY',
  'EXPECTED',
  'GAME_TIME',
  'QUESTIONABLE',
  'UNCERTAIN',
  'DOUBTFUL',
  'OUT',
] as const satisfies readonly AvailabilityStatus[];

/** The bar value for each status (derived in code, never stored, never shown as a number or %). */
export const AVAILABILITY_VALUE: Readonly<Record<AvailabilityStatus, number>> = {
  READY: 100,
  EXPECTED: 85,
  GAME_TIME: 65,
  QUESTIONABLE: 50,
  UNCERTAIN: 50,
  DOUBTFUL: 25,
  OUT: 0,
};

/** The label shown on the bar (and read by screen readers). */
export const AVAILABILITY_LABEL: Readonly<Record<AvailabilityStatus, string>> = {
  READY: 'Ready',
  EXPECTED: 'Expected',
  GAME_TIME: 'Game-time decision',
  QUESTIONABLE: 'Questionable',
  UNCERTAIN: 'Uncertain',
  DOUBTFUL: 'Doubtful',
  OUT: 'Out',
};

/** The time zone used to split a Round's games into game days (Turns). */
export const TURN_TIME_ZONE = 'Europe/Madrid';

/** The PIR actions as shown on the Rules page (the formula itself is pirFromStats in scoring.ts). */
export const PIR_ACTIONS: readonly { action: string; points: number }[] = [
  { action: 'Point scored', points: 1 },
  { action: 'Rebound', points: 1 },
  { action: 'Assist', points: 1 },
  { action: 'Steal', points: 1 },
  { action: 'Block made', points: 1 },
  { action: 'Foul drawn', points: 1 },
  { action: 'Turnover', points: -1 },
  { action: 'Shot blocked by an opponent', points: -1 },
  { action: 'Foul committed', points: -1 },
  { action: 'Missed shot', points: -1 },
  { action: 'Missed free throw', points: -1 },
];

/** Head coach points by the margin of his team's result (scored from Phase 6; shown on the Rules page now). */
export const COACH_BANDS: readonly { result: string; win: number; loss: number }[] = [
  { result: 'By 1 to 10 points, or in overtime', win: 10, loss: -5 },
  { result: 'By 11 to 20 points', win: 20, loss: -10 },
  { result: 'By 21 points or more', win: 25, loss: -20 },
];
