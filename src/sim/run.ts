// The season simulation (Chris, 2026-12-18; design in docs/superpowers/specs/2026-12-18-season-simulation-design.md):
// resets the season with every team emptied, then plays each Turn in order with the real box scores, through the
// app's own code: Create team and Save for the managers' moves, the engine's lock and completion, as the ticker and
// Turn control do. It stops at the first Turn whose played games have no final stats (where the real game stands),
// after that Turn's open phase, and puts every real time, club and coach back. Local databases only (guard.ts).
// With `pauses` (Chris, 2026-12-23 and 2026-12-25) it stops at every game mode instead, so a person can play along: each
// step is a short job of its own (runSimulation, then continueSimulation) and the progress waits in the scratch schema.
import type { Db } from '../db.js';
import { clearEngineCaches, completeTurn, lockTurn, type CompletionResult } from '../engine/sql.js';
import { resetSeason } from '../engine/reset.js';
import { seasonClubs } from '../engine/sync-routes.js';
import type { EuroleagueApi } from '../euroleague/client.js';
import { ACTIVE_TEAM, DEFAULT_COMPETITION } from '../game/rules.js';
import type { Prisma } from '../generated/prisma/client.js';
import type { JobReport, JobRun } from '../jobs/runner.js';
import { emptyDraft, type TeamContext, type TeamPlayer, type TeamStatus } from '../shared/team-rules.js';
import { syncGameResults } from '../sync/game-results.js';
import { syncGames } from '../sync/games.js';
import { syncRosters } from '../sync/rosters.js';
import { syncStats } from '../sync/stats.js';
import { saveTeam } from '../userteams/save.js';
import { buildContext, findOwnTeam, isSaved, savedDraft, teamSetup } from '../userteams/state.js';
import { checkRoundPrices, checkTurn } from './checks.js';
import { createRandom, formFrom, initialTeam, swapTeam, tradeTeam, type Decision, type Form, type Random } from './decide.js';
import { simulationAllowedHere } from './guard.js';
import { heartbeat, markRunStarted, readProgress, saveProgress, startHeartbeat, type SimProgress } from './liveness.js';
import { ensureManagers, passwordFilePath, type Managers } from './managers.js';
import {
  addDepartedPlayers,
  applyRoundSquads,
  endLiveGames,
  OPEN_HOURS,
  openTurn,
  PAUSED_OPEN_HOURS,
  restoreOriginalState,
  saveOriginalState,
  showLiveGames,
} from './world.js';

export { simulationAllowedHere } from './guard.js';

export interface SimRoundReport {
  round: number;
  turns: number;
  teamsSaved: number;
  trades: number;
  swaps: number;
  refusedMoves: number;
  /** Saves the save code refused: should be 0 (the client rules and the server would disagree). */
  refusedSaves: number;
  /** Teams above the club limit after the Round's first Turn (a mid-season switch; the rules let them keep it). */
  overClubLimit: number;
  checks: 'OK' | string;
  /** The Round's top 3 teams, when it completed. */
  leader: string | null;
}

export interface SimReport {
  rounds: SimRoundReport[];
  endedAt: { round: number; turn: number; status: string };
  /** It waits in a game mode (a run with pauses): continue it or end it. */
  paused: boolean;
  /** Game players still without a price ("code name"): enter them on the Missing prices page. */
  unpriced: string[];
  departedAdded: string[];
  warnings: string[];
  users: string[];
  passwordFile: string;
  seed: number;
  /** Teams left to their owner: emptied by the reset, never played by the simulation. */
  manual: string[];
}

/** What every step of a run needs from its job. */
interface StepOptions {
  report: JobReport;
  /** Aborted (Ctrl+C): the run stops at its next step and fails. */
  signal?: AbortSignal;
  /** False once the run's job was marked failed: the run stops and leaves the originals alone (another run may own them). */
  stillOurs?: () => Promise<boolean>;
}

export interface SimOptions extends StepOptions {
  seed: number;
  /** Sync the season's games, results, rosters and box scores first. */
  sync: boolean;
  /** Teams (ids) their owner plays: the reset empties them, then the simulation leaves them alone. */
  manual?: number[];
  /** Stop at every game mode and wait for continueSimulation (default: straight through). */
  pauses?: boolean;
  /** Start again from Round 1 although a run with pauses is waiting. */
  restart?: boolean;
}

/** The run's job was marked failed while it went on: another run may have taken over the scratch schema. */
class RunTakenOver extends Error {}

interface TurnRow {
  id: number;
  number: number;
  roundId: number;
  roundNumber: number;
  lockAt: Date | null;
}

/** The CLI's and the panel's default seed, so a run can be repeated. */
export const DEFAULT_SEED = 27;
const MAX_WARNINGS = 40;
const STOPPED = 'Stopped by the user (Ctrl+C).';

/** For whoever starts the job (CLI): `onProgress` also sees each step, `onReport` gets the finished report. */
interface JobHooks {
  signal?: AbortSignal;
  onProgress?: (progress: number, message?: string) => void;
  onReport?: (report: SimReport) => void;
}

/** A step of the simulation as the body of a "season-sim" job: the report is the job's result. */
function asJob(db: Db, hooks: JobHooks, play: (options: StepOptions) => Promise<SimReport>): JobRun {
  return async (jobReport) => {
    // The job this run reports to (the newest RUNNING season-sim at its first step); once it is no longer RUNNING
    // (marked failed as dead), the run stops.
    let jobId: number | null | undefined;
    const report = await play({
      signal: hooks.signal,
      stillOurs: async () => {
        if (jobId === undefined) {
          jobId = (await db.job.findFirst({ where: { type: 'season-sim', status: 'RUNNING' }, orderBy: { id: 'desc' }, select: { id: true } }))?.id ?? null;
          return true;
        }
        if (jobId === null) return true;
        return (await db.job.count({ where: { id: jobId, status: 'RUNNING' } })) > 0;
      },
      report: async (progress, message) => {
        await jobReport(progress, message);
        hooks.onProgress?.(progress, message);
      },
    });
    hooks.onReport?.(report);
    return report as unknown as Prisma.InputJsonValue;
  };
}

/** A run from Round 1 (CLI and panel). */
export const simulationJob = (db: Db, api: EuroleagueApi, options: Omit<SimOptions, keyof StepOptions> & JobHooks): JobRun => {
  const { seed, sync, manual, pauses, restart } = options;
  return asJob(db, options, (step) => runSimulation(db, api, { ...step, seed, sync, manual, pauses, restart }));
};
/** The next step of a paused run. */
export const continueJob = (db: Db, hooks: JobHooks = {}): JobRun => asJob(db, hooks, (step) => continueSimulation(db, step));
/** The end of a paused run. */
export const endJob = (db: Db, hooks: JobHooks = {}): JobRun => asJob(db, hooks, (step) => endSimulation(db, step));

/** Where a run is and what it has collected so far; `rounds` and `warnings` grow while it plays. */
interface Play {
  db: Db;
  season: string;
  maxPerClub: number;
  seed: number;
  turns: TurnRow[];
  /** How many of them it can play: up to the first with a played game still without final stats. */
  playable: number;
  manual: { id: number; name: string }[];
  managers: Pick<Managers, 'users' | 'emails' | 'passwordFile'> | null;
  departed: string[];
  rounds: SimRoundReport[];
  warnings: string[];
}

const warn = (play: Pick<Play, 'warnings'>, message: string) => {
  if (play.warnings.length < MAX_WARNINGS) play.warnings.push(message);
};

/** Every step reports: a heartbeat for liveness.ts, and the place where a stop (Ctrl+C) takes effect. */
function stepper(db: Db, options: StepOptions): JobReport {
  return async (progress, message) => {
    if (options.signal?.aborted) throw new Error(STOPPED);
    if (options.stillOurs && !(await options.stillOurs())) {
      throw new RunTakenOver('Stopped: this run was marked failed while it went on, so it left the original times, clubs and coaches alone.');
    }
    await heartbeat(db);
    await options.report(progress, message);
  };
}

async function loadSettings(db: Db): Promise<{ seasonCode: string; maxPerClub: number }> {
  const guard = simulationAllowedHere();
  if (!guard.ok) throw new Error(guard.reason);
  const settings = await db.gameSettings.findUnique({ where: { competition: DEFAULT_COMPETITION }, select: { seasonCode: true, maxPerClub: true } });
  if (!settings) throw new Error('There are no game settings yet.');
  return settings;
}

/** The season's Turns in order with their real lock times (from the originals, so saveOriginalState comes first). */
async function loadTurns(db: Db, season: string): Promise<{ turns: TurnRow[]; playable: number }> {
  const turns = await db.$queryRaw<TurnRow[]>`
    SELECT t.id, t.number, r.id AS "roundId", r.number AS "roundNumber", s.value::timestamptz AS "lockAt"
      FROM turns t JOIN rounds r ON r.id = t.round_id
      LEFT JOIN f27_sim.saved_state s ON s.kind = 'lock' AND s.key = t.id::text
     WHERE r.competition = ${DEFAULT_COMPETITION} AND r.season_code = ${season}
     ORDER BY r.number, t.number`;
  const unfinished = await db.turnGame.findMany({
    where: { turnId: { in: turns.map((t) => t.id) }, outcome: 'PLAYED', game: { statsSyncedAt: null } },
    select: { turnId: true },
  });
  const stopAt = turns.findIndex((t) => unfinished.some((u) => u.turnId === t.id));
  return { turns, playable: Math.max(stopAt === -1 ? turns.length : stopAt, 1) };
}

/** A paused run is only thrown away on purpose. */
export const pausedMessage = (p: Pick<SimProgress, 'round' | 'turn'>) =>
  `A simulation is paused at Round ${p.round} Turn ${p.turn}. Continue it or end it, or choose to start again from Round 1.`;

export async function runSimulation(db: Db, api: EuroleagueApi, options: SimOptions): Promise<SimReport> {
  const settings = await loadSettings(db);
  const season = settings.seasonCode;
  // Checked before anything is written.
  const paused = await readProgress(db);
  if (paused && !options.restart) throw new Error(pausedMessage(paused));
  const manualIds = [...new Set(options.manual ?? [])];
  const manual = await db.userteam.findMany({
    where: { ...ACTIVE_TEAM, id: { in: manualIds }, competition: DEFAULT_COMPETITION, seasonCode: season },
    orderBy: { id: 'asc' },
    select: { id: true, name: true },
  });
  const unknown = manualIds.filter((id) => !manual.some((t) => t.id === id));
  if (unknown.length > 0) throw new Error(`There is no team ${unknown.join(', ')} in this season.`);
  const rand = createRandom(options.seed);
  const warnings: string[] = [];
  const step = stepper(db, options);
  const syncProgress = (from: number, to: number, what: string) => (done: number, total: number) =>
    step(from + ((to - from) * done) / Math.max(total, 1), `Syncing ${what}: ${done}/${total}`);

  // A run that stopped halfway (or a paused one, started over) left its scratch schema: its originals come back first.
  if ((await restoreOriginalState(db, season)) && !paused) {
    warn({ warnings }, 'A previous run had stopped halfway: its original times, clubs and coaches were restored first.');
  }
  await markRunStarted(db);
  const stopHeartbeat = startHeartbeat(db);

  try {
    if (options.sync) {
      await step(1, 'Syncing the schedule and results…');
      await syncGames(db, api, season);
      await syncGameResults(db, api, season);
      await step(3, 'Syncing the rosters…');
      const rosters = await syncRosters(db, api, season, await seasonClubs(season), syncProgress(3, 5, 'rosters'));
      if (rosters.failed.length > 0) warn({ warnings }, `Rosters not synced for: ${rosters.failed.join(', ')}.`);
      await step(5, 'Syncing the box scores…');
      const stats = await syncStats(db, api, season, syncProgress(5, 9, 'box scores'));
      if (stats.failed.length > 0) warn({ warnings }, `Box scores not synced for ${stats.failed.length} game(s): ${stats.failed.map((f) => f.item).join(', ')}.`);
    }

    await step(10, 'Resetting the season (teams emptied)…');
    await resetSeason(db, { teams: 'empty' });
    const departed = await addDepartedPlayers(db, season);
    if (departed.noPosition.length > 0) warn({ warnings }, `Departed players left out (no position on their roster): ${departed.noPosition.join(', ')}.`);
    await saveOriginalState(db, season);

    const play: Play = {
      db,
      season,
      maxPerClub: settings.maxPerClub,
      seed: options.seed,
      ...(await loadTurns(db, season)),
      manual,
      managers: null,
      departed: departed.added,
      rounds: [],
      warnings,
    };

    if (options.pauses) {
      if (play.turns.length > 0 && (await openForOwner(play, 0, step))) return await reportOf(play, true, options.report);
    } else {
      for (const index of play.turns.keys()) {
        if (options.signal?.aborted) throw new Error(STOPPED);
        await openPhase(play, index, rand, OPEN_HOURS);
        await moveTeams(play, index, rand);
        if (await noFinalStats(play, index)) break; // where the real game stands
        const outcome = await playGames(play, index);
        await step(10 + Math.floor((88 * Math.min(index + 1, play.playable)) / play.playable), `${labelOf(play.turns[index]!)} completed.`);
        if (outcome === 'SEASON_OVER') break;
      }
    }
    return await finish(play, options.report);
  } catch (err) {
    if (err instanceof RunTakenOver) throw err;
    // Never leave shifted times or Round squads behind; if even that fails, say so (the scratch schema stays, the tick
    // keeps waiting, and the next run or --restore-times tries again).
    const restored = await restoreOriginalState(db, season).then(
      () => null,
      (restoreErr: unknown) => (restoreErr instanceof Error ? restoreErr.message : String(restoreErr)).split('\n')[0],
    );
    await clearEngineCaches().catch(() => undefined);
    if (restored === null) throw err;
    const message = err instanceof Error ? err.message : String(err);
    throw new Error(`${message} The original times, clubs and coaches could not be put back (${restored}): run npm run sim -- --restore-times.`);
  } finally {
    stopHeartbeat();
  }
}

// ---------------------------------------------------------------------------
// A run with pauses (Chris, 2026-12-23)
// ---------------------------------------------------------------------------

const NOTHING_PAUSED = 'No simulation is paused: start one first.';

/**
 * The next step of a paused run: one move from the mode the game is in (Chris, 2026-12-25: he stays in each as long as
 * he likes). From an open Turn the simulated teams make their trades and swaps, after the owner has made theirs; then
 * every team is locked and Live games show. Live games go to Check results; Check results are evaluated (scores,
 * rankings, after a Round's last Turn prices) and the next mode opens. Teams never change while the game is locked.
 * Where the real game stands the run ends as a straight one does. A step that failed or died is picked up where the
 * game is: nothing is put back, so the run can still be continued or ended.
 */
export async function continueSimulation(db: Db, options: StepOptions): Promise<SimReport> {
  const settings = await loadSettings(db);
  const season = settings.seasonCode;
  const saved = await readProgress(db);
  if (!saved) throw new Error(NOTHING_PAUSED);
  await markRunStarted(db);
  const stopHeartbeat = startHeartbeat(db);
  try {
    const step = stepper(db, options);
    const { phase, turnId, seed, manual, managers, departed, rounds, warnings, pricesBefore } = saved;
    const play: Play = { db, season, maxPerClub: settings.maxPerClub, seed, ...(await loadTurns(db, season)), manual, managers, departed, rounds, warnings };
    const index = play.turns.findIndex((t) => t.id === turnId);
    const turn = play.turns[index];
    if (!turn) throw new Error('The Rounds and Turns were built again since the simulation paused. End it and start again from Round 1.');

    let next = index;
    if (phase === 'OPEN') {
      const label = labelOf(turn);
      const stored = await db.turn.findUnique({ where: { id: turn.id }, select: { status: true } });
      if (stored?.status === 'COMPLETED') {
        // The step died right after the completion, or the Turn was completed on Turn control.
        await checkCompleted(play, index, pricesBefore ? new Map(pricesBefore) : null);
      } else {
        const now = await currentGame(db);
        if (now?.currentTurnId !== turn.id) {
          throw new Error(`The simulation paused at ${label}, but the game is elsewhere now. End it and start again from Round 1.`);
        }
        if (now.status !== 'CHECK_LIVE_SCORES') {
          if (now.status === 'GAME_LOCKED') await toCheckResults(play, index, step);
          else await toLiveGames(play, index, step, saved.moved === true);
          return await reportOf(play, true, options.report);
        }
        await evaluateTurn(play, index, step);
      }
      if (index === play.turns.length - 1) return await finish(play, options.report);
      next = index + 1;
      await saveProgress(db, progressOf(play, next, 'MOVES'));
      await step(80, `${label} completed.`);
    }
    if (await openForOwner(play, next, step)) return await reportOf(play, true, options.report);
    return await finish(play, options.report);
  } finally {
    stopHeartbeat();
  }
}

/** Ends a paused run where it is: the real times, clubs and coaches come back; teams, scores and prices stay. */
export async function endSimulation(db: Db, options: StepOptions): Promise<SimReport> {
  const settings = await loadSettings(db);
  const saved = await readProgress(db);
  if (!saved) throw new Error(NOTHING_PAUSED);
  await options.report(50, 'Putting the original times, clubs and coaches back…');
  return finish({ ...saved, db, season: settings.seasonCode, maxPerClub: settings.maxPerClub, turns: [], playable: 0 }, options.report);
}

/**
 * Opens a Turn that waits for its owner; the simulated teams move on the next Continue (toLiveGames). False where the
 * real game stands: nothing to wait for, the run is over, so they move right away. Safe to repeat after a step that died.
 */
async function openForOwner(play: Play, index: number, step: JobReport): Promise<boolean> {
  const turn = play.turns[index]!;
  await step(85, `${labelOf(turn)}: opening the next mode…`);
  await openPhase(play, index, turnRandom(play, index), PAUSED_OPEN_HOURS);
  if (await noFinalStats(play, index)) {
    await moveTeams(play, index, turnRandom(play, index));
    return false;
  }
  await step(98); // a run that was marked failed meanwhile must not claim the pause
  await saveProgress(play.db, progressOf(play, index, 'OPEN'));
  await clearEngineCaches();
  return true;
}

/** Each Turn of a paused run has its own random numbers, so it makes the same decisions however often it was continued. */
const turnRandom = (play: Play, index: number) => createRandom(play.seed * 1000 + index);

function progressOf(play: Play, index: number, phase: SimProgress['phase'], pricesBefore: SimProgress['pricesBefore'] = null): SimProgress {
  const turn = play.turns[index]!;
  const { seed, manual, managers, departed, rounds, warnings } = play;
  return { phase, turnId: turn.id, round: turn.roundNumber, turn: turn.number, seed, manual, managers: managers!, departed, rounds, warnings, pricesBefore };
}

// ---------------------------------------------------------------------------
// The parts of a Turn
// ---------------------------------------------------------------------------

const labelOf = (turn: TurnRow) => `Round ${turn.roundNumber} Turn ${turn.number}`;
const isFirstOfRound = (play: Play, index: number) => play.turns[index - 1]?.roundId !== play.turns[index]!.roundId;
const isLastOfRound = (play: Play, index: number) => play.turns[index + 1]?.roundId !== play.turns[index]!.roundId;
const addIssue = (checks: string, issue: string) => (checks === 'OK' ? issue : `${checks}; ${issue}`);

const currentGame = (db: Db) => db.gameSettings.findUnique({ where: { competition: DEFAULT_COMPETITION }, select: { currentTurnId: true, status: true } });

/** The Round's line of the report (added at its first Turn). */
function roundReport(play: Play, round: number): SimRoundReport {
  let rr = play.rounds.find((r) => r.round === round);
  if (!rr) {
    rr = { round, turns: 0, teamsSaved: 0, trades: 0, swaps: 0, refusedMoves: 0, refusedSaves: 0, overClubLimit: 0, checks: 'OK', leader: null };
    play.rounds.push(rr);
  }
  return rr;
}

/** Opens a Turn, with its Round's squads (and the managers and their teams, the first time). */
async function openPhase(play: Play, index: number, rand: Random, openHours: number): Promise<void> {
  const { db, season } = play;
  const turn = play.turns[index]!;
  roundReport(play, turn.roundNumber); // the Round shows in the report from here on
  if (isFirstOfRound(play, index)) {
    const squads = await applyRoundSquads(db, season, turn.roundNumber);
    if (squads.coachesKept.length > 0) warn(play, `Round ${turn.roundNumber}: today's coach kept for ${squads.coachesKept.join(', ')} (the Round's coach is on another row).`);
  }
  await openTurn(db, turn.id, openHours);
  await clearEngineCaches();
  const current = await currentGame(db);
  if (current?.currentTurnId !== turn.id) throw new Error(`${labelOf(turn)} should be the current Turn, but the game is elsewhere.`);
  play.managers ??= await ensureManagers(db, season, rand);
}

/** Every simulated team decides and saves in the open Turn, as a player would. */
async function moveTeams(play: Play, index: number, rand: Random): Promise<void> {
  const { db, season } = play;
  const turn = play.turns[index]!;
  const rr = roundReport(play, turn.roundNumber);
  const current = await currentGame(db);
  if (!current || !play.managers) throw new Error(`${labelOf(turn)} is not open.`);
  await makeMoves(play, current.status as TeamStatus, turn, play.managers, rand, rr);
  if (isFirstOfRound(play, index)) rr.overClubLimit = await teamsOverClubLimit(db, season, play.maxPerClub);
}

/** Where the real game stands: a played game of the Turn has no final stats. */
async function noFinalStats(play: Play, index: number): Promise<boolean> {
  const turn = play.turns[index]!;
  const missing = await play.db.turnGame.count({ where: { turnId: turn.id, outcome: 'PLAYED', game: { statsSyncedAt: null } } });
  if (missing > 0 && turn.lockAt && turn.lockAt.getTime() <= Date.now()) {
    warn(play, `${labelOf(turn)}: its lock time has passed but ${missing} game(s) have no final stats yet (run the sync, then the simulation again).`);
  }
  return missing > 0;
}

/** Locks the open Turn, checks its scores and completes it, as the ticker and Turn control do, then recounts it. */
async function playGames(play: Play, index: number): Promise<CompletionResult> {
  const { db } = play;
  const turn = play.turns[index]!;
  await lockTurn(db, turn.id);
  await openCheckResults(db, turn.id);
  const pricesBefore = await pricesToCheck(play, index);
  const outcome = await completeTurn(db, turn.id);
  await checkCompleted(play, index, pricesBefore);
  return outcome;
}

/**
 * A paused run's move to Live games: the simulated teams' moves (while the Turn is open, or no team could be saved),
 * the box scores as live scores, then the lock. In this order a step that dies in between leaves the Turn open. The
 * next one repeats the last two safely, and skips the moves once they were all made (`moved`).
 */
async function toLiveGames(play: Play, index: number, step: JobReport, moved: boolean): Promise<void> {
  const turn = play.turns[index]!;
  if (!moved) {
    await step(20, `${labelOf(turn)}: the other teams are making their moves…`);
    await moveTeams(play, index, turnRandom(play, index));
    await saveProgress(play.db, { ...progressOf(play, index, 'OPEN'), moved: true });
  }
  await step(70, `${labelOf(turn)}: locking the teams…`);
  await showLiveGames(play.db, turn.id);
  await lockTurn(play.db, turn.id);
  await clearEngineCaches();
}

/** A paused run's move to Check results: the games are over. */
async function toCheckResults(play: Play, index: number, step: JobReport): Promise<void> {
  const turn = play.turns[index]!;
  await step(20, `${labelOf(turn)}: ending the games…`);
  await endLiveGames(play.db, turn.id);
  await openCheckResults(play.db, turn.id);
  await clearEngineCaches();
}

/** A paused run's evaluation of the Turn. The prices before it are kept, for the check if the step dies right after. */
async function evaluateTurn(play: Play, index: number, step: JobReport): Promise<void> {
  const turn = play.turns[index]!;
  await step(20, `${labelOf(turn)}: evaluating players and teams…`);
  const pricesBefore = await pricesToCheck(play, index);
  if (pricesBefore) await saveProgress(play.db, progressOf(play, index, 'OPEN', [...pricesBefore]));
  await completeTurn(play.db, turn.id);
  await checkCompleted(play, index, pricesBefore);
}

async function openCheckResults(db: Db, turnId: number): Promise<void> {
  await db.gameSettings.updateMany({
    where: { competition: DEFAULT_COMPETITION, status: 'GAME_LOCKED', currentTurnId: turnId },
    data: { status: 'CHECK_LIVE_SCORES', statusChangedAt: new Date() },
  });
}

/** Every price before a Round's last Turn is completed; null for its other Turns (prices don't change there). */
const pricesToCheck = async (play: Play, index: number) => (isLastOfRound(play, index) ? priceSnapshot(play.db, play.season) : null);

/** Recounts a completed Turn's scores and, after a Round's last Turn, its prices, into the Round's line. */
async function checkCompleted(play: Play, index: number, pricesBefore: Map<number, number | null> | null): Promise<void> {
  const { db } = play;
  const turn = play.turns[index]!;
  const rr = roundReport(play, turn.roundNumber);
  rr.turns += 1;
  // The Round's earlier Turns too: a player benched after he played counts half there from this Turn's lock on.
  for (const t of play.turns.slice(0, index + 1).filter((x) => x.roundId === turn.roundId)) {
    const turnCheck = await checkTurn(db, t.id);
    if (turnCheck.mismatches > 0) rr.checks = addIssue(rr.checks, `Turn ${t.number}: ${turnCheck.mismatches} team score(s) differ`);
  }
  if (!isLastOfRound(play, index)) return;
  if (pricesBefore) {
    const prices = await checkRoundPrices(db, turn.roundId, pricesBefore);
    if (prices.bad > 0) rr.checks = addIssue(rr.checks, `${prices.bad} price(s) differ`);
    if (prices.belowFloor > 0) rr.checks = addIssue(rr.checks, `${prices.belowFloor} price(s) below 4.0`);
  } else {
    warn(play, `Round ${turn.roundNumber}: completed outside the simulation, so its prices were not checked.`);
  }
  rr.leader = await topThree(db, turn.roundId);
}

/** Puts the originals back and writes the final report. */
async function finish(play: Play, report: JobReport): Promise<SimReport> {
  await restoreOriginalState(play.db, play.season);
  await clearEngineCaches();
  return reportOf(play, false, report);
}

async function reportOf(play: Play, paused: boolean, report: JobReport): Promise<SimReport> {
  const { db, season } = play;
  const end = await db.gameSettings.findUnique({
    where: { competition: DEFAULT_COMPETITION },
    select: { status: true, currentRound: { select: { number: true } }, currentTurn: { select: { number: true } } },
  });
  const unpriced = await db.player.findMany({
    where: { competition: DEFAULT_COMPETITION, seasonCode: season, price: null },
    orderBy: { playerCode: 'asc' },
    select: { playerCode: true, elgPlayer: { select: { name: true } } },
  });
  const endedAt = { round: end?.currentRound?.number ?? 0, turn: end?.currentTurn?.number ?? 0, status: end?.status ?? 'UNKNOWN' };
  await report(100, paused ? `Paused at Round ${endedAt.round} Turn ${endedAt.turn}.` : 'Done.');
  return {
    rounds: play.rounds,
    endedAt,
    paused,
    unpriced: unpriced.map((p) => `${p.playerCode} ${p.elgPlayer.name}`),
    departedAdded: play.departed,
    warnings: play.warnings,
    users: play.managers?.emails ?? [],
    passwordFile: play.managers?.passwordFile ?? passwordFilePath(),
    seed: play.seed,
    manual: play.manual.map((t) => t.name),
  };
}

/** Every manager's team, except the ones their owner plays: decide with the shared rules, then save through the app's save code. */
async function makeMoves(play: Play, status: TeamStatus, turn: TurnRow, managers: Pick<Managers, 'users'>, rand: Random, rr: SimRoundReport): Promise<void> {
  const { db, season } = play;
  const rows = await db.player.findMany({
    where: { competition: DEFAULT_COMPETITION, seasonCode: season },
    select: { id: true, position: true, teamCode: true, price: true, active: true },
  });
  const market: TeamPlayer[] = rows.map((p) => ({ id: p.id, position: p.position, teamCode: p.teamCode, price: p.price === null ? null : Number(p.price), active: p.active }));
  const byId = new Map(market.map((p) => [p.id, p]));
  const form = await loadForm(db, season, market);
  const soFar = status === 'TRADES_OPEN' ? new Map<number, number>() : await loadRoundPoints(db, turn.roundId);
  const teams = await db.userteam.findMany({
    where: { ...ACTIVE_TEAM, competition: DEFAULT_COMPETITION, seasonCode: season, userId: { in: managers.users }, id: { notIn: play.manual.map((t) => t.id) } },
    orderBy: { id: 'asc' },
    select: { id: true, userId: true, name: true },
  });

  for (const { id, userId, name } of teams) {
    const team = await findOwnTeam(userId, id);
    if (status !== 'TRADES_OPEN' && !isSaved(team)) continue; // a never-saved team waits for trades to open
    const setup = await teamSetup(team);
    const { ctx } = await buildContext(team, setup, null);
    const full: TeamContext = { ...ctx, players: byId };
    let decision: Decision;
    if (!isSaved(team)) decision = initialTeam(emptyDraft(team.version), full, rand);
    else if (status === 'TRADES_OPEN') decision = tradeTeam(savedDraft(team), full, form, market, rand);
    else decision = swapTeam(savedDraft(team), full, form, rand, soFar);
    rr.refusedMoves += decision.refused;
    if (isSaved(team) && decision.moves === 0) continue; // nothing changed: no save, as a player would
    try {
      await saveTeam(userId, team.id, { ...decision.draft, baseVersion: team.version });
      rr.teamsSaved += 1;
      rr.swaps += decision.swaps;
      rr.trades += decision.trades;
    } catch (err) {
      rr.refusedSaves += 1;
      warn(play, `${labelOf(turn)}, ${name}: save refused (${err instanceof Error ? err.message : String(err)}).`);
    }
  }
}

/** The form (formOf) from the last completed Round: its scores and the players who did not play in it. */
async function loadForm(db: Db, season: string, market: TeamPlayer[]): Promise<Form> {
  const last = await db.round.findFirst({
    where: { competition: DEFAULT_COMPETITION, seasonCode: season, status: 'COMPLETED' },
    orderBy: { number: 'desc' },
    select: { id: true },
  });
  const stats = last ? await db.playerStatistic.findMany({ where: { roundId: last.id, games: { gt: 0 } }, select: { playerId: true, roundScore: true } }) : [];
  const scored = new Map(stats.map((s) => [s.playerId, Number(s.roundScore)]));
  const dnp = last ? await db.playerPerformance.findMany({ where: { dnp: true, turn: { roundId: last.id } }, select: { playerId: true } }) : [];
  return formFrom(market, scored, new Set(dnp.map((p) => p.playerId)));
}

/** Each player's base points in the Round's completed Turns so far. */
async function loadRoundPoints(db: Db, roundId: number): Promise<Map<number, number>> {
  const rows = await db.playerPerformance.findMany({ where: { turn: { roundId } }, select: { playerId: true, baseScore: true } });
  const points = new Map<number, number>();
  for (const r of rows) points.set(r.playerId, (points.get(r.playerId) ?? 0) + Number(r.baseScore));
  return points;
}

/** Teams with more court players of one club than the limit allows. */
async function teamsOverClubLimit(db: Db, season: string, maxPerClub: number): Promise<number> {
  const [row] = await db.$queryRaw<{ n: number }[]>`
    SELECT count(DISTINCT x.userteam_id)::int AS n FROM (
      SELECT us.userteam_id
        FROM userteam_slots us JOIN players p ON p.id = us.player_id JOIN userteams u ON u.id = us.userteam_id
       WHERE p.position <> 'HC' AND u.competition = ${DEFAULT_COMPETITION} AND u.season_code = ${season} AND u.deactivated_at IS NULL
       GROUP BY us.userteam_id, p.team_code
      HAVING count(*) > ${maxPerClub}) x`;
  return row?.n ?? 0;
}

async function priceSnapshot(db: Db, season: string): Promise<Map<number, number | null>> {
  const rows = await db.player.findMany({ where: { competition: DEFAULT_COMPETITION, seasonCode: season }, select: { id: true, price: true } });
  return new Map(rows.map((r) => [r.id, r.price === null ? null : Number(r.price)]));
}

async function topThree(db: Db, roundId: number): Promise<string | null> {
  const rows = await db.userteamRound.findMany({
    where: { roundId, rank: { not: null } },
    orderBy: [{ rank: 'asc' }, { userteamId: 'asc' }],
    take: 3,
    select: { score: true, userteam: { select: { name: true } } },
  });
  return rows.length === 0 ? null : rows.map((r) => `${r.userteam.name} ${Number(r.score).toFixed(1)}`).join(', ');
}
