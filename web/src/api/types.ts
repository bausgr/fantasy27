// Shapes of the API's JSON responses (dates arrive as ISO strings).

export interface Page<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
  pages: number;
  /** Set on the lists that follow a season simulation (src/game/sim-view.ts); null without one. */
  simulation?: SimPoint | null;
}

export interface SessionUser {
  id: number;
  name: string;
  email: string;
  role: 'ADMIN' | 'USER';
}

export interface Team {
  code: string;
  name: string;
  abbreviatedName: string | null;
  editorialName: string | null;
  tvCode: string | null;
  countryCode: string | null;
  countryName: string | null;
  city: string | null;
  venueCode: string | null;
  address: string | null;
  website: string | null;
  ticketsUrl: string | null;
  twitterAccount: string | null;
  president: string | null;
  phone: string | null;
  crestUrl: string | null;
  locked: boolean;
  updatedAt: string;
}

export interface Player {
  code: string;
  name: string;
  alias: string | null;
  passportName: string | null;
  passportSurname: string | null;
  jerseyName: string | null;
  abbreviatedName: string | null;
  countryCode: string | null;
  countryName: string | null;
  height: number | null;
  weight: number | null;
  birthDate: string | null;
  birthCountryCode: string | null;
  birthCountryName: string | null;
  locked: boolean;
  updatedAt: string;
}

export interface PlayerListItem extends Player {
  rosters: { teamCode: string; dorsal: string | null; positionName: string | null; type: 'J' | 'E'; active: boolean; seasonCode: string }[];
}

export interface Roster {
  externalId: number;
  seasonCode: string;
  teamCode: string;
  playerCode: string;
  type: 'J' | 'E';
  typeName: string | null;
  active: boolean;
  startDate: string | null;
  endDate: string | null;
  dorsal: string | null;
  position: number | null;
  positionName: string | null;
  lastTeam: string | null;
  headshotUrl: string | null;
  locked: boolean;
  player?: { name: string };
  team?: { name: string };
}

export interface Game {
  gameCode: string;
  seasonCode: string;
  game: number;
  gameday: number;
  round: string;
  groupName: string;
  date: string;
  startTime: string | null;
  endTime: string | null;
  arenaCode: string | null;
  arenaName: string | null;
  arenaCapacity: number | null;
  homeTeam: string;
  homeCode: string;
  homeTv: string | null;
  awayTeam: string;
  awayCode: string;
  awayTv: string | null;
  confirmedDate: boolean;
  confirmedTime: boolean;
  played: boolean;
  /** Tip-off (UTC instant) from the v2 games list. */
  tipOffAt: string | null;
  /** The venue's UTC offset in hours. */
  localTimeZone: number | null;
  /** Stored score from the v2 games list (null until played). */
  homeScore: number | null;
  awayScore: number | null;
  overtimes: number;
  /** Points scored in overtime (part of the scores; standings leave them out). */
  homeOtPoints: number;
  awayOtPoints: number;
  gameStatus: string | null;
  statsSyncedAt: string | null;
  locked: boolean;
  /** Sum of the stored players' points. */
  score: { home: number | null; away: number | null } | null;
}

export interface StatLine {
  gameCode: string;
  playerCode: string;
  teamCode: string;
  isHome: boolean;
  dorsal: number | null;
  startFive: boolean;
  startFive2: boolean;
  timePlayed: number;
  valuation: number;
  points: number;
  fieldGoalsMade2: number;
  fieldGoalsAttempted2: number;
  fieldGoalsMade3: number;
  fieldGoalsAttempted3: number;
  freeThrowsMade: number;
  freeThrowsAttempted: number;
  fieldGoalsMadeTotal: number;
  fieldGoalsAttemptedTotal: number;
  accuracyMade: number;
  accuracyAttempted: number;
  totalRebounds: number;
  defensiveRebounds: number;
  offensiveRebounds: number;
  assistances: number;
  steals: number;
  turnovers: number;
  blocksFavour: number;
  blocksAgainst: number;
  foulsCommited: number;
  foulsReceived: number;
  plusMinus: number;
  locked: boolean;
  player?: { name: string };
  game?: { gameCode?: string; date: string; homeCode: string; awayCode: string; seasonCode: string };
}

export interface GameDetail extends Game {
  home: { name: string };
  away: { name: string };
  stats: StatLine[];
  /** Set during a season simulation: the game as it stood then, view-only. */
  simulation?: SimPoint | null;
}

export interface PlayerDetail extends Player {
  rosters: Roster[];
  gameLog: StatLine[];
  summary: { games: number; points: number | null; valuation: number | null };
  /** Set during a season simulation: clubs, games and averages as they stood then. */
  simulation?: SimPoint | null;
}

export interface User {
  id: number;
  name: string;
  email: string;
  role: 'ADMIN' | 'USER';
  status: 'ACTIVE' | 'INACTIVE';
  emailVerifiedAt: string | null;
  createdAt: string;
  /** Linked sign-in providers ('google'). */
  oauthAccounts: Array<{ provider: string }>;
}

export interface Dashboard {
  season: string;
  /** Where a season simulation in progress stands (the numbers stop there); null without one. */
  simulation: SimPoint | null;
  game: {
    configured: boolean;
    seasonCode: string | null;
    status: GameStatus | null;
    statusChangedAt: string | null;
    nextLock: { id: number; number: number; lockAt: string; round: { number: number; name: string } } | null;
  };
  newMessages: number;
  userteams: { total: number; complete: number };
  scoreCheck: {
    count: number;
    games: { gameCode: string; homeScore: number; awayScore: number; summedHome: number; summedAway: number }[];
  };
  games: { played: number; remaining: number; total: number; next: { gameday: number; date: string } | null };
  lastSyncAt: string | null;
  locked: { teams: number; players: number; rosters: number; games: number; statLines: number; total: number };
  topPlayers: { code: string; name: string; team: string; games: number; points: number; valuation: number }[];
  topMinGames: number;
  recentGames: {
    gameCode: string;
    date: string;
    gameday: number;
    round: string;
    homeCode: string;
    awayCode: string;
    homeScore: number | null;
    awayScore: number | null;
  }[];
}

// ---------------------------------------------------------------------------
// Game (derived tables)
// ---------------------------------------------------------------------------

export type GameStatus = 'TRADES_OPEN' | 'GAME_LOCKED' | 'CHECK_LIVE_SCORES' | 'SUBS_OPEN';
export type GameOutcome = 'PLAYED' | 'POSTPONED' | 'CANCELLED';
export type AvailabilityStatus = 'READY' | 'EXPECTED' | 'GAME_TIME' | 'QUESTIONABLE' | 'UNCERTAIN' | 'DOUBTFUL' | 'OUT';
export type GamePosition = 'G' | 'F' | 'C' | 'HC';
export type AvailabilitySource = 'SCRAPER' | 'ADMIN';
export type RoundStatus = 'UPCOMING' | 'IN_PROGRESS' | 'COMPLETED';
export type TurnStatus = 'UPCOMING' | 'LOCKED' | 'COMPLETED';
export type JobStatus = 'QUEUED' | 'RUNNING' | 'SUCCEEDED' | 'FAILED';

export interface GameSettings {
  id: number | null;
  /** false until the first save (the values shown are the defaults). */
  exists: boolean;
  competition: string;
  seasonCode: string;
  currentRoundId: number | null;
  currentTurnId: number | null;
  currentRound: { id: number; number: number; name: string } | null;
  currentTurn: { id: number; number: number; lockAt: string | null; roundId: number } | null;
  status: GameStatus;
  statusChangedAt: string | null;
  tradesPerRound: number;
  maxPerClub: number;
  budget: number;
  lateJoinPerRound: number;
  sponsorText: string | null;
  sponsorUrl: string | null;
  injuryScraperEnabled: boolean;
  injuryScraperMinutes: number;
  /** Phase 7: the last injury run (good or not), its error, and the report's own update time at the last good run. */
  injuryLastRunAt?: string | null;
  injuryError?: string | null;
  injurySourceUpdatedAt?: string | null;
  /** EuroLeague news by itself (News page): the switch, the interval, the last run (good or not) and its error. */
  newsFetchEnabled?: boolean;
  newsFetchMinutes?: number;
  newsLastRunAt?: string | null;
  newsError?: string | null;
  /** Phase 6: live scores of the current Turn's games. */
  liveEnabled: boolean;
  livePollMinutes: number;
  liveGraceMinutes: number;
  lastLivePollAt: string | null;
  liveError: string | null;
  updatedAt: string | null;
  /** Set during a season simulation: season, Round, Turn and status can't be changed by hand. */
  simulation?: SimPoint | null;
}

export interface TurnGameRow {
  gameCode: string;
  /** Moved by the admin: the Build job keeps it here. */
  locked: boolean;
  outcome: GameOutcome;
  game: { homeCode: string; awayCode: string; tipOffAt: string | null; played: boolean; date: string; confirmedTime: boolean };
}

export interface Turn {
  id: number;
  roundId: number;
  number: number;
  gameDate: string;
  lockAt: string | null;
  status: TurnStatus;
  completedAt: string | null;
  locked: boolean;
  games: TurnGameRow[];
}

export interface Round {
  id: number;
  seasonCode: string;
  number: number;
  name: string;
  phase: 'RS' | 'PI' | 'PO' | 'FF';
  unlimitedTrades: boolean;
  status: RoundStatus;
  completedAt: string | null;
  locked: boolean;
  turns: Turn[];
}

/** Where a season simulation in progress stands. */
export interface SimPoint {
  round: string | null;
  turn: number | null;
}

export interface RoundsResponse {
  season: string;
  items: Round[];
  unassigned: { gameCode: string; gameday: number; homeCode: string; awayCode: string; tipOffAt: string | null; date: string }[];
  /** Set during a season simulation: the page is view-only and shows the real times. */
  simulation?: SimPoint | null;
}

export interface GamePlayer {
  id: number;
  seasonCode: string;
  playerCode: string;
  teamCode: string;
  name: string;
  teamName: string;
  position: GamePosition;
  initialValue: number | null;
  price: number | null;
  active: boolean;
  availabilityStatus: AvailabilityStatus;
  availabilityUpdatedAt: string | null;
  /** SCRAPER: the injury run sets it; ADMIN: set in the panel, kept until handed back on the Injuries page. */
  availabilitySource: AvailabilitySource;
  availability: { value: number; label: string };
  locked: boolean;
  /** The Round during which the build added him (null: the season's first build). */
  addedRoundId: number | null;
  addedRound: { number: number } | null;
}

export interface Job {
  id: number;
  type: string;
  status: JobStatus;
  progress: number;
  message: string | null;
  result: Record<string, unknown> | null;
  error: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  createdAt: string;
  creator?: { id: number; name: string } | null;
}

export interface JobsPage extends Page<Job> {
  labels: Record<string, string>;
}

export interface ImportRowProblem {
  line: number;
  text: string;
  reason: string;
}

export interface ImportPreview {
  format: 'code' | 'name';
  matched: {
    line: number;
    playerId: number;
    playerCode: string;
    name: string;
    teamCode: string;
    current: number | null;
    next: number;
    changed: boolean;
  }[];
  unmatched: ImportRowProblem[];
  changes: number;
  saved: number;
}

export interface News {
  id: number;
  title: string;
  slug: string;
  summary: string | null;
  body: string;
  imageUrl: string | null;
  publishedAt: string | null;
  author: { id: number; name: string } | null;
  createdAt: string;
  updatedAt: string;
}

export interface Prize {
  id: number;
  title: string;
  description: string | null;
  rankFrom: number;
  rankTo: number;
  imageUrl: string | null;
  sortOrder: number;
  seasonCode: string;
}

// ---------------------------------------------------------------------------
// Player app content (Phase 4)
// ---------------------------------------------------------------------------

export type ContactTopic = 'RULES' | 'ACCOUNT' | 'SCORE_OR_PRICE' | 'PRIZES' | 'OTHER';
export type ContactStatus = 'NEW' | 'HANDLED';

export interface ContactMessage {
  id: number;
  userId: number | null;
  name: string;
  email: string;
  topic: ContactTopic;
  message: string;
  status: ContactStatus;
  handledAt: string | null;
  handledBy: number | null;
  createdAt: string;
  user: { id: number; name: string; email: string } | null;
  handler: { id: number; name: string } | null;
}

export interface ContentSection {
  id: number;
  page: 'rules';
  anchor: string;
  heading: string;
  body: string;
  sortOrder: number;
  updatedBy: number | null;
  createdAt: string;
  updatedAt: string;
  editor?: { id: number; name: string } | null;
}

/** /api/admin-userteams: a player's fantasy team (read-only in the panel). */
export interface UserteamRow {
  id: number;
  name: string;
  teamNumber: number;
  user: { id: number; name: string; email: string };
  complete: boolean;
  joinedRound: number | null;
  bank: number;
  value: number;
  seasonScore: number;
  globalRank: number | null;
  roundScore: number | null;
  roundRank: number | null;
  createdAt: string;
}

/** /api/admin-leagues: a private or public league of the current season. The join code is never sent. */
export interface LeagueRow {
  id: number;
  name: string;
  visibility: 'PRIVATE' | 'PUBLIC';
  owner: { id: number; name: string; email: string } | null;
  firstRound: number | null;
  teams: number;
  maxTeams: number | null;
  state: 'OPEN' | 'STARTED' | 'HIDDEN';
  createdAt: string;
}

export interface UserteamDetail {
  id: number;
  name: string;
  teamNumber: number;
  seasonCode: string;
  user: { id: number; name: string; email: string };
  favouriteTeam: string | null;
  complete: boolean;
  firstSavedAt: string | null;
  joinedRound: number | null;
  budget: number;
  bank: number;
  value: number;
  formation: string;
  captainPlayerId: number | null;
  version: number;
  slots: {
    slot: number;
    role: 'STARTER' | 'SIXTH' | 'BENCH' | 'COACH';
    price: number;
    player: { id: number; code: string; surname: string; firstName: string; position: string; teamCode: string; teamName: string; price: number | null; active: boolean };
  }[];
  currentRound: { number: number; tradesUsed: number } | null;
}

// ---------------------------------------------------------------------------
// Turn engine (Phase 6)
// ---------------------------------------------------------------------------

export interface EngineGame {
  gameCode: string;
  outcome: GameOutcome;
  assignmentLocked: boolean;
  /** When the game first reported final; the grace period runs from here. */
  finalAt: string | null;
  /** When its final stats were written. */
  statsFinalAt: string | null;
  lastPolledAt: string | null;
  /** Stat lines whose PIR differs from the API's valuation. */
  pirMismatches: number;
  game: number;
  tipOffAt: string | null;
  homeScore: number | null;
  awayScore: number | null;
  overtimes: number;
  gameStatus: string | null;
  played: boolean;
  statsSyncedAt: string | null;
  locked: boolean;
  home: { code: string; name: string };
  away: { code: string; name: string };
}

/** GET /api/engine/turn. */
export interface EngineTurn {
  settings: {
    seasonCode: string;
    status: GameStatus;
    statusChangedAt: string | null;
    liveEnabled: boolean;
    livePollMinutes: number;
    liveGraceMinutes: number;
    lastLivePollAt: string | null;
    liveError: string | null;
    currentRound: { id: number; number: number; name: string } | null;
    currentTurn: { id: number; number: number; lockAt: string | null; status: TurnStatus; roundId: number } | null;
  } | null;
  /** The status as users see it (Live games from the lock second). */
  status: GameStatus;
  turn: { id: number; number: number; lockAt: string | null; status: TurnStatus; roundId: number } | null;
  games: EngineGame[];
  blockers: string[];
  /** Problems that stop the engine moving on by itself (e.g. a played game with no tip-off time). */
  warnings: string[];
  canComplete: boolean;
  /** Completing this Turn also completes the Round. */
  lastRound: boolean;
  lastJob: Job | null;
  /** TESTING ONLY: the "Reset the game to Round 1" card is allowed here (never in Production). */
  resetAllowed: boolean;
  /** Set during a season simulation: the Turn as it stood then, with the real times. */
  simulation?: SimPoint | null;
}

export type SyncPart = 'teams' | 'rosters' | 'games' | 'stats';

/** GET /api/euroleague-sync/runs. */
export interface SyncRuns {
  parts: SyncPart[];
  labels: Record<string, string>;
  runs: Record<string, Job | null>;
  /** Set during a season simulation: nothing can be fetched. */
  simulation?: SimPoint | null;
}

/** Phase 7: the admin Injuries page (GET /api/injuries). */
export interface InjuryPlayer {
  id: number;
  code: string;
  name: string;
  teamCode: string;
  position: GamePosition;
  availabilityStatus: AvailabilityStatus;
  availability: string;
  source: AvailabilitySource;
}

export interface InjuryRow {
  id: number;
  teamName: string;
  /** Our club code for the heading (null: an unknown heading). */
  teamCode: string | null;
  positionText: string | null;
  playerName: string;
  status: AvailabilityStatus;
  statusText: string;
  roundText: string | null;
  comments: string | null;
  scrapedAt: string;
  player: InjuryPlayer | null;
}

export interface InjuriesResponse {
  settings: {
    seasonCode: string;
    injuryScraperEnabled: boolean;
    injuryScraperMinutes: number;
    injuryLastRunAt: string | null;
    injuryError: string | null;
    injurySourceUpdatedAt: string | null;
  } | null;
  rows: InjuryRow[];
  /** Players whose status was set in the panel (the scraper leaves them alone). */
  manual: InjuryPlayer[];
}

/** One Round of a season simulation run (src/sim/run.ts). */
export interface SimRoundReport {
  round: number;
  turns: number;
  teamsSaved: number;
  trades: number;
  swaps: number;
  refusedMoves: number;
  refusedSaves: number;
  overClubLimit: number;
  checks: string;
  leader: string | null;
}

/** The saves of a step to Live games, in bursts of `atOnce` at the same moment; times in milliseconds (src/sim/run.ts). */
export interface SimSaves {
  atOnce: number;
  count: number;
  /** All bursts together, without the second tries. */
  total: number;
  /** The middle and the longest wait for one save. */
  typical: number;
  slowest: number;
  /** Failed in their burst, and again on the second try. */
  failed: number;
  failedAgain: number;
}

/** How long the simulated managers waited for one kind of request, in milliseconds (src/sim/period.ts). */
export interface SimWaits {
  count: number;
  typical: number;
  slowest: number;
  failed: number;
}

/** A time for teams: every simulated team opened, changed and saved at a time of its own (src/sim/period.ts). */
export interface SimPeriod {
  minutes: number;
  opens: SimWaits;
  /** Changes kept as the team's unsaved draft. */
  changes: SimWaits;
  saves: SimWaits;
  /** Saves that failed again on the second try. */
  failedAgain: number;
  /** The most saves answered within one second. */
  busiest: number;
  /** Milliseconds past the end until the last team was done; 0: in time. */
  over: number;
}

/** One step of a run with pauses and how long it took, in milliseconds (src/sim/run.ts). */
export interface SimStep {
  /** To Live games, to Check results, evaluated, opened (after a step that died), or users added. */
  kind: 'LIVE' | 'CHECK' | 'EVALUATE' | 'OPEN' | 'USERS';
  round: number;
  turn: number;
  teams: number;
  total: number;
  moves?: number;
  /** The part of `moves` spent deciding (missing in steps from before the saves were timed on their own). */
  decisions?: number;
  saves?: SimSaves;
  period?: SimPeriod;
  /** Commands the server sent to Redis meanwhile (missing without Redis, and in older steps). */
  redis?: { commands: number; timedOut: number; failed: number };
  /** Simulated teams that decided in it. */
  movedTeams?: number;
  lock?: number;
  evaluation?: number;
  checks?: number;
  /** USERS: how many were added, and their teams. */
  users?: number;
  newTeams?: number;
}

/** A finished season simulation run: the "season-sim" job's result. */
export interface SimReport {
  rounds: SimRoundReport[];
  endedAt: { round: number; turn: number; status: string };
  /** It waits in a game mode (missing in reports from before 2026-12-23). */
  paused?: boolean;
  unpriced: string[];
  departedAdded: string[];
  warnings: string[];
  users: string[];
  passwordFile: string;
  /** Users added during the run, the file with their passwords, and the step times (missing in reports from before 2026-12-27). */
  loadUsers?: number;
  loadUsersFile?: string;
  steps?: SimStep[];
  seed: number;
  /** Teams left to their owner (missing in reports from before 2026-12-23). */
  manual?: string[];
}

/** GET /api/simulation */
export interface SimulationState {
  state: { round: number | null; turn: number | null; status: GameStatus | null; teams: number };
  /** The signed-in admin's own teams. */
  myTeams: { id: number; name: string }[];
  /**
   * The run waiting for the admin, with the game mode it waits in and the teams left to their owner. No mode when the
   * last step didn't finish or the Turn was completed on Turn control: Continue then picks it up.
   */
  paused: {
    round: number;
    turn: number;
    status: GameStatus | null;
    manual: string[];
    /** Trades are open and nobody has moved yet. */
    canAddUsers: boolean;
    /** The time for teams used last, 3 at first. */
    minutes: number;
    steps: SimStep[];
  } | null;
  lastJob: Job | null;
}

/** One player named by the "Check for new players" job. */
export interface ChangedPlayer {
  playerCode: string;
  name: string;
  teamCode: string;
  fromTeamCode?: string;
  /** From a comparison of two Rounds, of a player who joined: his id, initial value and price (null = none yet). */
  id?: number;
  initialValue?: number | null;
  price?: number | null;
  /** From a comparison of two Rounds: the day he joined this club, or left it. */
  since?: string | null;
}

/** The `changes` of that job's result (src/game/builders.ts, PlayerChanges). */
export interface PlayerChanges {
  added: ChangedPlayer[];
  moved: ChangedPlayer[];
  left: ChangedPlayer[];
  returned: ChangedPlayer[];
  coaches: ChangedPlayer[];
  positions: ChangedPlayer[];
  missingPosition: ChangedPlayer[];
  lockedMoved: ChangedPlayer[];
  lockedLeft: ChangedPlayer[];
  failedClubs: string[];
}

/** GET /api/game-players/squad-changes: one Round's squads compared with the Round before. */
export interface SquadChanges {
  /** Null (like `latest`) before the season's first Round. */
  round: number | null;
  /** The newest Round that can be shown. */
  latest: number | null;
  /** Null when one of the two Rounds has no lock time yet. */
  changes: PlayerChanges | null;
}
