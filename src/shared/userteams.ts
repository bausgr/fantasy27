// Userteam request schemas and response shapes, shared by the server and the player app. No server imports.
import { z } from 'zod';
import { SLOT_LAYOUT, type Draft, type Evaluation, type Role, type TeamStatus } from './team-rules.js';

export const TEAM_NAME_MIN = 3;
export const TEAM_NAME_MAX = 24;
export const MAX_TEAMS = 2;

export const teamNameField = z
  .string({ error: 'Enter a team name.' })
  .trim()
  .min(TEAM_NAME_MIN, `Use at least ${TEAM_NAME_MIN} characters.`)
  .max(TEAM_NAME_MAX, `Use at most ${TEAM_NAME_MAX} characters.`)
  .regex(/^[\p{L}\p{N}][\p{L}\p{N} .'&-]*$/u, 'Use letters, numbers, spaces and . \' & -');

const favouriteTeamField = z.string({ error: 'Pick your favourite team.' }).trim().toUpperCase().regex(/^[A-Z0-9]{2,5}$/, 'Pick your favourite team.');

export const createTeamSchema = z.object({ name: teamNameField, favouriteTeamCode: favouriteTeamField });
export const renameTeamSchema = z
  .object({ name: teamNameField.optional(), favouriteTeamCode: favouriteTeamField.optional() })
  .refine((v) => v.name !== undefined || v.favouriteTeamCode !== undefined, 'Nothing to change.');

const playerId = z.number().int().positive().max(2_147_483_647);
const role = z.enum(['STARTER', 'SIXTH', 'BENCH', 'COACH'] satisfies Role[]);

/** A whole draft as the page sends it. The slot layout is fixed; the rules module checks everything else. */
export const draftSchema = z.object({
  slots: z
    .array(
      z.object({
        slot: z.number().int().min(1).max(SLOT_LAYOUT.length),
        position: z.enum(['G', 'F', 'C', 'HC']),
        role,
        playerId: playerId.nullable(),
      }),
    )
    .length(SLOT_LAYOUT.length),
  captainPlayerId: playerId.nullable(),
  baseVersion: z.number().int().min(0).max(2_147_483_647),
});

/** A player as the builder shows him (market rows, court tokens, held players). */
export interface TeamPlayerView {
  id: number;
  code: string;
  surname: string;
  firstName: string;
  position: 'G' | 'F' | 'C' | 'HC';
  teamCode: string;
  teamName: string;
  crestUrl: string | null;
  headshotUrl: string | null;
  price: number | null;
  active: boolean;
  availabilityStatus: string;
  availability: string;
}

export interface UserteamSummary {
  id: number;
  teamNumber: number;
  name: string;
  favouriteTeamCode: string | null;
  bank: number;
  /** Bank + the squad at today's prices. */
  value: number;
  saved: boolean;
}

export interface UserteamList {
  items: UserteamSummary[];
  maxTeams: number;
  /** A new team's budget: the start budget plus the late-join credits. */
  newTeamBudget: number;
  /** Rounds before the joining Round: the late-join credits are paid for each. */
  roundsPlayed: number;
  joiningRound: { number: number; name: string } | null;
  budget: number;
  lateJoinPerRound: number;
  maxPerClub: number;
}

export interface UserteamState {
  team: UserteamSummary & { budget: number; version: number; joinedRoundNumber: number | null };
  /** The saved team; for a team never saved, an empty draft. */
  saved: Draft;
  /** The team at the start of the Round (Reset ↺ in trades open); null when Reset has nothing to go back to. */
  roundBase: Draft | null;
  status: TeamStatus;
  round: { id: number; number: number; name: string; unlimitedTrades: boolean } | null;
  turn: { number: number; lockAt: string | null } | null;
  tradesLimit: number | null;
  maxPerClub: number;
  formations: string[];
  /** Players (in this team) whose club has already played in the current Round. */
  playedPlayerIds: number[];
  /** A valid unsaved draft from this status window, if any. */
  draft: Draft | null;
  /** The server's evaluation of the draft (or of the saved team). */
  evaluation: Evaluation;
  /** Every player in the saved team, the Round base and the draft. */
  players: TeamPlayerView[];
  /** False in production without Redis: unsaved changes are lost on reload. */
  draftsKept: boolean;
}

export interface MarketFixture {
  turn: number;
  opponentCode: string;
  home: boolean;
}

export interface MarketPlayer extends TeamPlayerView {
  /** Average base score over the season's played games; null before his first game. */
  avgScore: number | null;
  games: number;
  /** Share of saved userteams holding him, 0–100 (whole numbers). */
  pickedPct: number;
}

export interface Market {
  season: string;
  round: { number: number; name: string } | null;
  /** The current Round's games per club: Turn, opponent, home or away. */
  fixtures: Record<string, MarketFixture[]>;
  players: MarketPlayer[];
}

export interface CardTeam {
  code: string;
  shortName: string;
  crestUrl: string | null;
}

export interface PlayerCard {
  player: TeamPlayerView;
  last: { gameCode: string; date: string; opponent: CardTeam; home: boolean; score: number }[];
  next: { gameCode: string; date: string; round: number; opponent: CardTeam; home: boolean }[];
  averages: { games: number; points: number | null; rebounds: number | null; assists: number | null; minutes: number | null; score: number | null };
}
