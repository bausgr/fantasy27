// Userteam request schemas and response shapes, shared by the server and the player app. No server imports.
import { z } from 'zod';
import type { TeamLeague } from './leagues.js';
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

// Greek and Cyrillic letters that look like Latin ones (upper and lower case), folded for the uniqueness key only.
const LOOK_ALIKES: Record<string, string> = {
  Α: 'a', Β: 'b', Ε: 'e', Ζ: 'z', Η: 'h', Ι: 'i', Κ: 'k', Μ: 'm', Ν: 'n', Ο: 'o', Ρ: 'p', Τ: 't', Υ: 'y', Χ: 'x',
  α: 'a', ι: 'i', κ: 'k', ν: 'v', ο: 'o', ρ: 'p', υ: 'u', χ: 'x',
  А: 'a', В: 'b', Е: 'e', К: 'k', М: 'm', Н: 'h', О: 'o', Р: 'p', С: 'c', Т: 't', У: 'y', Х: 'x', І: 'i', Ј: 'j', Ѕ: 's',
  а: 'a', е: 'e', о: 'o', р: 'p', с: 'c', у: 'y', х: 'x', і: 'i', ј: 'j', ѕ: 's',
};

/**
 * The key that makes team names unique per season (`userteams.name_key`): compatibility forms folded (NFKD),
 * accents dropped, look-alike Greek/Cyrillic letters read as Latin, lower case, one space between words. So
 * "Οlympiacos" with a Greek Omicron, "OLYMPIACOS" and "Olympiacós" all clash with "Olympiacos". The name itself is
 * shown as typed.
 */
export function teamNameKey(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .replace(/./gu, (ch) => LOOK_ALIKES[ch] ?? ch)
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

const favouriteTeamField = z.string({ error: 'Pick your favourite team.' }).trim().toUpperCase().regex(/^[A-Z0-9]{2,5}$/, 'Pick your favourite team.');

export const createTeamSchema = z.object({ name: teamNameField, favouriteTeamCode: favouriteTeamField });
export const renameTeamSchema = z
  .object({ name: teamNameField.optional(), favouriteTeamCode: favouriteTeamField.optional() })
  .refine((v) => v.name !== undefined || v.favouriteTeamCode !== undefined, 'Nothing to change.');

/** DELETE /api/userteams/:id: the team's name, typed to confirm. */
export const deleteTeamSchema = z.object({ confirm: z.string({ error: 'Type the team name.' }).trim().min(1, 'Type the team name.').max(TEAM_NAME_MAX, 'The name does not match.') });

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

/** The club abbreviation the app shows: the official site's (as on the Stats page, "RMB"), else the club's code ("MAD"). */
export const teamTag = (t: { code: string; tvCode: string | null }): string => t.tvCode || t.code;

/** A player as the builder shows him (market rows, court tokens, held players). */
export interface TeamPlayerView {
  id: number;
  code: string;
  surname: string;
  firstName: string;
  position: 'G' | 'F' | 'C' | 'HC';
  /** His club's key (fixtures, club limit). */
  teamCode: string;
  /** The abbreviation to show. */
  teamTag: string;
  teamName: string;
  crestUrl: string | null;
  headshotUrl: string | null;
  /** The number on his jersey at this club ("0", "14"); left out when the feed has none. */
  jerseyNumber?: string;
  price: number | null;
  active: boolean;
  availabilityStatus: string;
  availability: string;
  /** The injury report's comment on that status (the injury badge's tooltip); left out when there is none or the status was set by hand. */
  availabilityNote?: string;
  /** Hot badge: his score beat his own price in each of the last 3 completed Rounds (Phase 6). */
  hot?: boolean;
}

/** The latest Round a team has points in; while games are on, the points so far and no rank. */
export interface LatestRound {
  number: number;
  points: number;
  rank: number | null;
  /** The rank in the Round before, for the change shown with the rank; missing without either rank. */
  rankBefore?: number;
  live: boolean;
  final: boolean;
}

export interface UserteamSummary {
  id: number;
  teamNumber: number;
  name: string;
  favouriteTeamCode: string | null;
  /** That club's abbreviation on screen (its jersey on Home). */
  favouriteTeamTag?: string | null;
  bank: number;
  /** Bank + the squad at today's prices. */
  value: number;
  saved: boolean;
  /** Phase 6: points so far this season (a live Turn's too), and the Global League rank (null until the first completed Turn). */
  seasonScore: number;
  globalRank: number | null;
  /** The Global League rank at the end of the Round before the latest one: worked out, so a few places off among equal points. */
  globalRankBefore?: number;
  /** The current Round's points and rank (provisional until the Round is completed). */
  roundScore: number | null;
  roundRank: number | null;
  /** What the home card shows: the last Round played while trades are open, else the current one so far. */
  latestRound: LatestRound | null;
}

export interface UserteamList {
  items: UserteamSummary[];
  /** All teams of the season, as the Rankings page counts them: the Global rank is shown out of these. */
  totalTeams: number;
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

/** A completed Round of a team: a line in the Round box's menu. */
export interface PlayedRound {
  number: number;
  points: number;
  rank: number | null;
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
  /** Trades open: the change in the team's total credits with the last Round's new prices; null when there is none to compare. */
  creditsChange: number | null;
  /** The team's completed Rounds, newest first. */
  playedRounds: PlayedRound[];
  maxPerClub: number;
  formations: string[];
  /** Players (in this team) whose club has already played in the current Round. */
  playedPlayerIds: number[];
  /** Substitutions open: each player's role at the Round's latest lock (TeamContext.lockedRoles); empty otherwise. */
  lockedRoles: { playerId: number; role: Role }[];
  /** The captain at that lock (TeamContext.lockedCaptainId); null otherwise. */
  lockedCaptainId: number | null;
  /** A valid unsaved draft from this status window, if any. */
  draft: Draft | null;
  /** The server's evaluation of the draft (or of the saved team). */
  evaluation: Evaluation;
  /** Every player in the saved team, the Round base and the draft. */
  players: TeamPlayerView[];
  /** False in production without Redis: unsaved changes are lost on reload. */
  draftsKept: boolean;
}

/**
 * POST /api/userteams/:id/save: the new version, the server's check of the saved team and the builder's new state
 * (null when it couldn't be read after the save: the team is saved, the page loads it itself).
 */
export interface SaveResult {
  version: number;
  evaluation: Evaluation;
  state: UserteamState | null;
}

export interface MarketFixture {
  turn: number;
  opponentTag: string;
  home: boolean;
}

export interface MarketPlayer extends TeamPlayerView {
  /** Average base score over the season's played games (a head coach: over his club's); null before the first game. */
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
  tag: string;
  shortName: string;
  crestUrl: string | null;
}

/** The counts that make up his PIR (missed = attempted − made). */
export interface CardStats {
  points: number;
  rebounds: number;
  assists: number;
  steals: number;
  blocks: number;
  foulsDrawn: number;
  turnovers: number;
  blocksAgainst: number;
  foulsCommitted: number;
  missedShots: number;
  missedFreeThrows: number;
}

/** One played game of his club: his line, or DNP. */
export interface CardGame {
  gameCode: string;
  round: number;
  /** null: the game is in no built Turn. */
  turn: number | null;
  date: string;
  home: boolean;
  /** The club he played for in this game. */
  team: CardTeam;
  opponent: CardTeam;
  teamScore: number | null;
  opponentScore: number | null;
  /** null without a final, untied score. */
  won: boolean | null;
  dnp: boolean;
  /** Fantasy points before captain and bench; 0 for DNP. */
  score: number;
  /** null for DNP and for head coaches. */
  pir: number | null;
  seconds: number;
  starter: boolean;
  stats: CardStats | null;
  /** His club's points minus the opponent's while he was on the court; null for DNP and head coaches, left out of the live game. */
  plusMinus?: number | null;
  /** His price in that Round and its change after it; null until the Round is completed. */
  price: number | null;
  priceChange: number | null;
  /** Only on the live game: true while it is on, false once it has ended and the final stats aren't stored yet. */
  playing?: boolean;
}

/** GET /api/public/live-scores: the current Turn's players whose game has tipped off, by game player id. */
export interface LiveScores {
  /** The Turn these scores belong to; null while no Turn is locked (then `players` is empty). */
  turn: number | null;
  /** Fantasy points so far, before captain and bench. */
  players: Record<string, number>;
  /** The Turn's games that have a score so far, by game code. */
  games: Record<string, { home: number; away: number }>;
}

export interface CardNextGame {
  gameCode: string;
  round: number;
  date: string;
  /** Date and time confirmed (else TBC). */
  confirmed: boolean;
  home: boolean;
  opponent: CardTeam;
}

/** GET /api/public/players/:code/card: the player pop-up. */
export interface PlayerCard {
  player: TeamPlayerView;
  /** The season's price change so far (price − initial value). */
  gain: number | null;
  /** Share of saved teams holding him, 0–100 (whole numbers). */
  pickedPct: number;
  /** Average score per game played (DNP left out): season, last 5, last 10. */
  averages: { games: number; season: number | null; last5: number | null; last10: number | null };
  /** Newest first. */
  games: CardGame[];
  /** His game in the locked Turn, from tip-off until its final stats are in `games`: his numbers so far. */
  live?: CardGame;
  next: CardNextGame[];
}

// ---------------------------------------------------------------------------
// Phase 6: scores, rankings and other teams.
// ---------------------------------------------------------------------------

/** One slot of a lineup snapshot with its points in that Turn (null before his club has played). */
export interface ScoredSlot {
  slot: number;
  position: string;
  role: string;
  player: TeamPlayerView | null;
  /** Base score before captain and bench. */
  base: number | null;
  /** Turn points: captain ×2, bench ×0.5. */
  points: number | null;
  dnp: boolean;
  /** Live Turn: his game is on now (tipped off, not final). Not whether he is on the court: the API doesn't say. */
  playing?: boolean;
  /** His points in the Round's earlier Turns (a Turn 1 player during Turn 2); null when he had none. */
  earlier: { turns: number[]; base: number; points: number; dnp: boolean } | null;
  /** The Round so far: earlier Turns plus this one; null while he has no points yet. */
  roundPoints: number | null;
  /** Every game he had this Round so far, he didn't play. */
  roundDnp: boolean;
}

/**
 * A player's Round points if he counts from `role` instead of the scored lineup's: once he is benched, all his points
 * of the Round are halved, and a captain who gives the captaincy away (`lostCaptaincy`) loses the double (the engine
 * does the same at the next lock). Halves round away from zero, per Turn.
 */
export function roundPointsInRole(scored: Pick<ScoredSlot, 'role' | 'base' | 'earlier' | 'roundPoints'>, role: string, lostCaptaincy = false): number | null {
  if (scored.roundPoints === null) return null;
  if (role !== 'BENCH' && lostCaptaincy) return Math.round(((scored.base ?? 0) + (scored.earlier?.base ?? 0)) * 10) / 10;
  if (role !== 'BENCH' || scored.role === 'BENCH') return scored.roundPoints;
  const half = (base: number) => (Math.sign(base) * Math.round(Math.abs(base) * 5 + 1e-9)) / 10 || 0;
  return Math.round((half(scored.base ?? 0) + half(scored.earlier?.base ?? 0)) * 10) / 10;
}

/** GET /api/userteams/:id/scores: the own team's Turn and Round scores (live while games are on). */
export interface TeamScores {
  round: { number: number; name: string } | null;
  turns: { number: number; status: string; score: number | null; live: boolean }[];
  /** The latest locked Turn's lineup with per-player points; null before the Round's first lock. */
  current: { turnNumber: number; live: boolean; total: number | null; slots: ScoredSlot[]; captainPlayerId: number | null } | null;
  roundScore: number | null;
  roundRank: number | null;
  /** Round rank final (Round completed) or provisional. */
  final: boolean;
  seasonScore: number;
  globalRank: number | null;
}

/** A league that is a part of the Global League: the managers of one country, or the teams of one favourite club. */
export interface RankingLeague {
  kind: 'country' | 'club';
  /** The key for links and filters: the country's ISO code or the club's `code`. */
  code: string;
  name: string;
}

/** One of the team's Main leagues, with its rank in it (null until the first completed Turn) over the league's teams. */
export interface OverviewLeague {
  kind: 'global' | RankingLeague['kind'];
  code: string | null;
  name: string;
  rank: number | null;
  total: number;
}

/** GET /api/userteams/:id/overview: the own team's overview page. */
export interface TeamOverview {
  team: { id: number; name: string; saved: boolean; favouriteTeamTag: string | null; crestUrl: string | null };
  round: LatestRound | null;
  /** Points of the season so far: completed Turns plus the live one. */
  seasonScore: number;
  /** Global, then the manager's country (left out when unknown), then the favourite club. */
  leagues: OverviewLeague[];
  /** The private and public leagues the team is in (src/leagues/), oldest first. */
  personalLeagues: TeamLeague[];
}

/** GET /api/userteams/:id/rounds/:number: the own team in one completed Round. */
export interface TeamRound {
  team: { id: number; name: string };
  round: { number: number; name: string };
  /** The Round the game is in now; null between seasons. */
  currentRound: number | null;
  points: number;
  rank: number | null;
  /** New players bought in that Round: the whole squad (11) in the one the team joined. */
  tradesUsed: number;
  /** The change in the team's total credits with that Round's new prices; null when no prices were kept. */
  creditsChange: number | null;
  /** The lineup at the Round's last lock, which decides the points of all its Turns. */
  slots: ScoredSlot[];
  captainPlayerId: number | null;
  playedRounds: PlayedRound[];
}

/** GET /api/userteam-views/:id: another team at its latest lock. */
export interface TeamView {
  team: { id: number; name: string; ownerName: string; favouriteTeamTag: string | null; crestUrl: string | null; seasonScore: number; globalRank: number | null };
  turn: { roundNumber: number; roundName: string; number: number; live: boolean } | null;
  slots: ScoredSlot[];
  captainPlayerId: number | null;
  formation: string | null;
  turnScore: number | null;
  roundScore: number | null;
  roundRank: number | null;
  final: boolean;
}

export interface RankingRow {
  /** Null: not ranked yet (listed after the ranked teams), and then the score is null too. */
  rank: number | null;
  teamId: number;
  name: string;
  ownerName: string;
  favouriteTeamTag: string | null;
  crestUrl: string | null;
  score: number | null;
}

/** GET /api/public/rankings. */
export interface Rankings {
  scope: 'season' | 'round';
  /** The league asked for (ranks are inside it); null: the Global League. */
  league: RankingLeague | null;
  round: { number: number; name: string; provisional: boolean } | null;
  /** Rounds that have ranks (the Round picker). */
  rounds: { number: number; name: string }[];
  items: RankingRow[];
  total: number;
  page: number;
  pageSize: number;
  pages: number;
}
