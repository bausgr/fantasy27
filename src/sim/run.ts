// The season simulation (Chris, 2026-12-18; design in docs/superpowers/specs/2026-12-18-season-simulation-design.md):
// resets the season with every team emptied, then plays each Turn in order with the real box scores, through the
// app's own code: Create team and Save for the managers' moves, the engine's lock and completion, as the ticker and
// Turn control do. It stops at the first Turn whose played games have no final stats (where the real game stands),
// after that Turn's open phase, and puts every real time, club and coach back. Local databases only (guard.ts).
import type { Db } from '../db.js';
import { clearEngineCaches, completeTurn, lockTurn } from '../engine/sql.js';
import { resetSeason } from '../engine/reset.js';
import { seasonClubs } from '../engine/sync-routes.js';
import type { EuroleagueApi } from '../euroleague/client.js';
import { DEFAULT_COMPETITION } from '../game/rules.js';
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
import { heartbeat, markRunStarted, startHeartbeat } from './liveness.js';
import { ensureManagers, passwordFilePath, type Managers } from './managers.js';
import { addDepartedPlayers, applyRoundSquads, openTurn, restoreOriginalState, saveOriginalState } from './world.js';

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

export interface SimOptions {
  seed: number;
  /** Sync the season's games, results, rosters and box scores first. */
  sync: boolean;
  /** Teams (ids) their owner plays: the reset empties them, then the simulation leaves them alone. */
  manual?: number[];
  report: JobReport;
  /** Aborted (Ctrl+C): the run stops at the next step, puts everything back and fails. */
  signal?: AbortSignal;
  /** False once the run's job was marked failed: the run stops and leaves the originals alone (another run may own them). */
  stillOurs?: () => Promise<boolean>;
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

/**
 * The simulation as a job body (the "season-sim" job of the CLI and the panel): the report is the job's result.
 * `onProgress` also sees each step (the CLI prints it); `onReport` gets the finished report.
 */
export function simulationJob(
  db: Db,
  api: EuroleagueApi,
  options: {
    seed: number;
    sync: boolean;
    manual?: number[];
    signal?: AbortSignal;
    onProgress?: (progress: number, message?: string) => void;
    onReport?: (report: SimReport) => void;
  },
): JobRun {
  return async (jobReport) => {
    // The job this run reports to (the newest RUNNING season-sim at its first step); once it is no longer RUNNING
    // (marked failed as dead), the run stops.
    let jobId: number | null | undefined;
    const report = await runSimulation(db, api, {
      seed: options.seed,
      sync: options.sync,
      manual: options.manual,
      signal: options.signal,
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
        options.onProgress?.(progress, message);
      },
    });
    options.onReport?.(report);
    return report as unknown as Prisma.InputJsonValue;
  };
}

export async function runSimulation(db: Db, api: EuroleagueApi, options: SimOptions): Promise<SimReport> {
  const guard = simulationAllowedHere();
  if (!guard.ok) throw new Error(guard.reason);
  const settings = await db.gameSettings.findUnique({ where: { competition: DEFAULT_COMPETITION }, select: { seasonCode: true, maxPerClub: true } });
  if (!settings) throw new Error('There are no game settings yet.');
  const season = settings.seasonCode;
  // Checked before anything is written.
  const manualIds = [...new Set(options.manual ?? [])];
  const manual = await db.userteam.findMany({
    where: { id: { in: manualIds }, competition: DEFAULT_COMPETITION, seasonCode: season },
    orderBy: { id: 'asc' },
    select: { id: true, name: true },
  });
  const unknown = manualIds.filter((id) => !manual.some((t) => t.id === id));
  if (unknown.length > 0) throw new Error(`There is no team ${unknown.join(', ')} in this season.`);
  const rand = createRandom(options.seed);
  const warnings: string[] = [];
  // Every step reports: a heartbeat for liveness.ts, and the place where a stop (Ctrl+C) takes effect.
  const step: JobReport = async (progress, message) => {
    if (options.signal?.aborted) throw new Error('Stopped by the user (Ctrl+C).');
    if (options.stillOurs && !(await options.stillOurs())) {
      throw new RunTakenOver('Stopped: this run was marked failed while it went on, so it left the original times, clubs and coaches alone.');
    }
    await heartbeat(db);
    await options.report(progress, message);
  };
  const syncProgress = (from: number, to: number, what: string) => (done: number, total: number) =>
    step(from + ((to - from) * done) / Math.max(total, 1), `Syncing ${what}: ${done}/${total}`);
  const warn = (message: string) => {
    if (warnings.length < MAX_WARNINGS) warnings.push(message);
  };

  // A run that stopped halfway left its scratch table: its originals come back first.
  if (await restoreOriginalState(db, season)) warn('A previous run had stopped halfway: its original times, clubs and coaches were restored first.');
  await markRunStarted(db);
  const stopHeartbeat = startHeartbeat(db);

  try {
    if (options.sync) {
      await step(1, 'Syncing the schedule and results…');
      await syncGames(db, api, season);
      await syncGameResults(db, api, season);
      await step(3, 'Syncing the rosters…');
      const rosters = await syncRosters(db, api, season, await seasonClubs(season), syncProgress(3, 5, 'rosters'));
      if (rosters.failed.length > 0) warn(`Rosters not synced for: ${rosters.failed.join(', ')}.`);
      await step(5, 'Syncing the box scores…');
      const stats = await syncStats(db, api, season, syncProgress(5, 9, 'box scores'));
      if (stats.failed.length > 0) warn(`Box scores not synced for ${stats.failed.length} game(s): ${stats.failed.map((f) => f.item).join(', ')}.`);
    }

    await step(10, 'Resetting the season (teams emptied)…');
    await resetSeason(db, { teams: 'empty' });
    const departed = await addDepartedPlayers(db, season);
    if (departed.noPosition.length > 0) warn(`Departed players left out (no position on their roster): ${departed.noPosition.join(', ')}.`);
    await saveOriginalState(db, season);

    const turns: TurnRow[] = (
      await db.turn.findMany({
        where: { round: { competition: DEFAULT_COMPETITION, seasonCode: season } },
        orderBy: [{ round: { number: 'asc' } }, { number: 'asc' }],
        select: { id: true, number: true, lockAt: true, round: { select: { id: true, number: true } } },
      })
    ).map((t) => ({ id: t.id, number: t.number, roundId: t.round.id, roundNumber: t.round.number, lockAt: t.lockAt }));

    // The Turns it will play: up to the first with a played game still without final stats.
    const unfinished = await db.turnGame.findMany({
      where: { turnId: { in: turns.map((t) => t.id) }, outcome: 'PLAYED', game: { statsSyncedAt: null } },
      select: { turnId: true },
    });
    const stopAt = turns.findIndex((t) => unfinished.some((u) => u.turnId === t.id));
    const playable = Math.max(stopAt === -1 ? turns.length : stopAt, 1);

    const rounds: SimRoundReport[] = [];
    let managers: Managers | null = null;
    let roundReport: SimRoundReport | null = null;

    for (const [index, turn] of turns.entries()) {
      const firstOfRound = index === 0 || turns[index - 1]!.roundId !== turn.roundId;
      const lastOfRound = index === turns.length - 1 || turns[index + 1]!.roundId !== turn.roundId;
      if (firstOfRound) {
        roundReport = { round: turn.roundNumber, turns: 0, teamsSaved: 0, trades: 0, swaps: 0, refusedMoves: 0, refusedSaves: 0, overClubLimit: 0, checks: 'OK', leader: null };
        rounds.push(roundReport);
        const squads = await applyRoundSquads(db, season, turn.roundNumber);
        if (squads.coachesKept.length > 0) warn(`Round ${turn.roundNumber}: today's coach kept for ${squads.coachesKept.join(', ')} (the Round's coach is on another row).`);
      }
      const rr = roundReport!;
      const label = `Round ${turn.roundNumber} Turn ${turn.number}`;
      if (options.signal?.aborted) throw new Error('Stopped by the user (Ctrl+C).');

      await openTurn(db, turn.id);
      await clearEngineCaches();
      const current = await db.gameSettings.findUnique({ where: { competition: DEFAULT_COMPETITION }, select: { currentTurnId: true, status: true } });
      if (current?.currentTurnId !== turn.id) throw new Error(`${label} should be the current Turn, but the game is elsewhere.`);
      const status = current.status as TeamStatus;
      managers ??= await ensureManagers(db, season, rand);

      // Open phase: every manager's team decides and saves, as a player would.
      await openPhase(db, season, status, turn, managers, manualIds, rand, rr, warn);
      if (firstOfRound) rr.overClubLimit = await teamsOverClubLimit(db, season, settings.maxPerClub);

      // Where the real game stands: a played game without final stats.
      const missing = await db.turnGame.count({ where: { turnId: turn.id, outcome: 'PLAYED', game: { statsSyncedAt: null } } });
      if (missing > 0) {
        if (turn.lockAt && turn.lockAt.getTime() <= Date.now()) {
          warn(`${label}: its lock time has passed but ${missing} game(s) have no final stats yet (run the sync, then the simulation again).`);
        }
        break;
      }

      await lockTurn(db, turn.id);
      await db.gameSettings.updateMany({
        where: { competition: DEFAULT_COMPETITION, status: 'GAME_LOCKED', currentTurnId: turn.id },
        data: { status: 'CHECK_LIVE_SCORES', statusChangedAt: new Date() },
      });
      const pricesBefore = lastOfRound ? await priceSnapshot(db, season) : null;
      const outcome = await completeTurn(db, turn.id);
      rr.turns += 1;

      const turnCheck = await checkTurn(db, turn.id);
      if (turnCheck.mismatches > 0) rr.checks = addIssue(rr.checks, `Turn ${turn.number}: ${turnCheck.mismatches} team score(s) differ`);
      if (pricesBefore) {
        const prices = await checkRoundPrices(db, turn.roundId, pricesBefore);
        if (prices.bad > 0) rr.checks = addIssue(rr.checks, `${prices.bad} price(s) differ`);
        if (prices.belowFloor > 0) rr.checks = addIssue(rr.checks, `${prices.belowFloor} price(s) below 4.0`);
        rr.leader = await topThree(db, turn.roundId);
      }
      await step(10 + Math.floor((88 * Math.min(index + 1, playable)) / playable), `${label} completed.`);
      if (outcome === 'SEASON_OVER') break;
    }

    await restoreOriginalState(db, season);
    await clearEngineCaches();

    const end = await db.gameSettings.findUnique({
      where: { competition: DEFAULT_COMPETITION },
      select: { status: true, currentRound: { select: { number: true } }, currentTurn: { select: { number: true } } },
    });
    const unpriced = await db.player.findMany({
      where: { competition: DEFAULT_COMPETITION, seasonCode: season, price: null },
      orderBy: { playerCode: 'asc' },
      select: { playerCode: true, elgPlayer: { select: { name: true } } },
    });
    await options.report(100, 'Done.');
    return {
      rounds,
      endedAt: { round: end?.currentRound?.number ?? 0, turn: end?.currentTurn?.number ?? 0, status: end?.status ?? 'UNKNOWN' },
      unpriced: unpriced.map((p) => `${p.playerCode} ${p.elgPlayer.name}`),
      departedAdded: departed.added,
      warnings,
      users: managers?.emails ?? [],
      passwordFile: managers?.passwordFile ?? passwordFilePath(),
      seed: options.seed,
      manual: manual.map((t) => t.name),
    };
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

const addIssue = (checks: string, issue: string) => (checks === 'OK' ? issue : `${checks}; ${issue}`);

/** Every manager's team, except the ones their owner plays: decide with the shared rules, then save through the app's save code. */
async function openPhase(
  db: Db,
  season: string,
  status: TeamStatus,
  turn: TurnRow,
  managers: Managers,
  manualIds: number[],
  rand: Random,
  rr: SimRoundReport,
  warn: (message: string) => void,
): Promise<void> {
  const rows = await db.player.findMany({
    where: { competition: DEFAULT_COMPETITION, seasonCode: season },
    select: { id: true, position: true, teamCode: true, price: true, active: true },
  });
  const market: TeamPlayer[] = rows.map((p) => ({ id: p.id, position: p.position, teamCode: p.teamCode, price: p.price === null ? null : Number(p.price), active: p.active }));
  const byId = new Map(market.map((p) => [p.id, p]));
  const form = await loadForm(db, season, market);
  const teams = await db.userteam.findMany({
    where: { competition: DEFAULT_COMPETITION, seasonCode: season, userId: { in: managers.users }, id: { notIn: manualIds } },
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
    else decision = swapTeam(savedDraft(team), full, form, rand);
    rr.refusedMoves += decision.refused;
    if (isSaved(team) && decision.moves === 0) continue; // nothing changed: no save, as a player would
    try {
      const saved = await saveTeam(userId, team.id, { ...decision.draft, baseVersion: team.version });
      rr.teamsSaved += 1;
      rr.swaps += decision.swaps;
      if (status === 'TRADES_OPEN' && isSaved(team)) rr.trades += saved.evaluation.tradesUsed;
    } catch (err) {
      rr.refusedSaves += 1;
      warn(`Round ${turn.roundNumber} Turn ${turn.number}, ${name}: save refused (${err instanceof Error ? err.message : String(err)}).`);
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

/** Teams with more court players of one club than the limit allows. */
async function teamsOverClubLimit(db: Db, season: string, maxPerClub: number): Promise<number> {
  const [row] = await db.$queryRaw<{ n: number }[]>`
    SELECT count(DISTINCT x.userteam_id)::int AS n FROM (
      SELECT us.userteam_id
        FROM userteam_slots us JOIN players p ON p.id = us.player_id JOIN userteams u ON u.id = us.userteam_id
       WHERE p.position <> 'HC' AND u.competition = ${DEFAULT_COMPETITION} AND u.season_code = ${season}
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
