// Is a season simulation alive? (code review, 2026-12-18.) A run keeps a heartbeat in its scratch schema (f27_sim,
// outside Prisma's migrations), moved every HEARTBEAT_MS by a timer for the whole run (so a slow sync or a long
// Turn completion never looks dead); restoreOriginalState drops the schema. So:
// - the schema exists = a run is going or one stopped halfway (its originals may still be shifted): the tick waits;
// - a RUNNING "season-sim" job whose heartbeat is older than DEAD_AFTER_MS died without a word (killed, or the dev
//   server restarted under a panel run): clearDeadSimulation marks it failed, so a new run, which restores the originals first, can start at once instead of after the 60-minute
//   stale window. With no schema at all (a run just starting or just finishing) nothing is decided here: the
//   60-minute stale window (jobs/runner.ts) covers a run that died then.
// A run with pauses (Chris, 2026-12-23) also keeps its progress there: between two steps no job is RUNNING and nothing
// has to stay alive, so it waits as long as its owner likes, over restarts and sessions, until it is continued or ended.
import type { Db, DbClient } from '../db.js';
import type { Managers } from './managers.js';
import type { SimRoundReport, SimStep } from './run.js';

export const DEAD_AFTER_MS = 5 * 60_000;
export const HEARTBEAT_MS = 30_000;
export const DEAD_MESSAGE =
  'Stopped: no sign of life for 5 minutes (the run was stopped or the server restarted). Its original times, clubs and coaches are put back by the next run, or by npm run sim -- --restore-times.';

/** The scratch schema exists: a run is going, or one stopped halfway. */
export async function scratchExists(db: DbClient): Promise<boolean> {
  const [row] = await db.$queryRaw<{ exists: boolean }[]>`SELECT to_regnamespace('f27_sim') IS NOT NULL AS exists`;
  return row?.exists === true;
}

/** Creates the scratch schema with the run's heartbeat (now). */
export async function markRunStarted(db: DbClient): Promise<void> {
  await db.$executeRaw`CREATE SCHEMA IF NOT EXISTS f27_sim`;
  await db.$executeRaw`CREATE TABLE IF NOT EXISTS f27_sim.run (id int PRIMARY KEY DEFAULT 1 CHECK (id = 1), heartbeat_at timestamptz NOT NULL)`;
  await db.$executeRaw`INSERT INTO f27_sim.run (id, heartbeat_at) VALUES (1, now()) ON CONFLICT (id) DO UPDATE SET heartbeat_at = now()`;
}

/** Moves the heartbeat to now (nothing once the run has put everything back). */
export async function heartbeat(db: DbClient): Promise<void> {
  const [row] = await db.$queryRaw<{ exists: boolean }[]>`SELECT to_regclass('f27_sim.run') IS NOT NULL AS exists`;
  if (row?.exists) await db.$executeRaw`UPDATE f27_sim.run SET heartbeat_at = now()`;
}

/** Moves the heartbeat every `everyMs` until the returned function is called. Errors are ignored (the next beat retries). */
export function startHeartbeat(db: DbClient, everyMs = HEARTBEAT_MS): () => void {
  const timer = setInterval(() => void heartbeat(db).catch(() => undefined), everyMs);
  timer.unref?.();
  return () => clearInterval(timer);
}

/** The heartbeat is stale: there is one, older than DEAD_AFTER_MS. No heartbeat (no schema) is not stale. */
async function heartbeatStale(db: DbClient): Promise<boolean> {
  const [exists] = await db.$queryRaw<{ exists: boolean }[]>`SELECT to_regclass('f27_sim.run') IS NOT NULL AS exists`;
  if (!exists?.exists) return false;
  const ms = DEAD_AFTER_MS;
  const [row] = await db.$queryRaw<{ fresh: boolean }[]>`
    SELECT coalesce(max(heartbeat_at) > now() - make_interval(secs => ${ms / 1000}::float8), false) AS fresh FROM f27_sim.run`;
  return row?.fresh === false;
}

/** Marks a RUNNING season simulation that gave no sign of life for DEAD_AFTER_MS as failed. Returns how many. */
export async function clearDeadSimulation(db: Db, now = new Date()): Promise<number> {
  const job = await db.job.findFirst({ where: { type: 'season-sim', status: 'RUNNING' }, select: { id: true, startedAt: true } });
  if (!job) return 0;
  const young = job.startedAt !== null && now.getTime() - new Date(job.startedAt).getTime() < DEAD_AFTER_MS;
  if (young || !(await heartbeatStale(db))) return 0;
  const { count } = await db.job.updateMany({
    where: { id: job.id, status: 'RUNNING' },
    data: { status: 'FAILED', error: DEAD_MESSAGE, finishedAt: now },
  });
  return count;
}

/** Where a run with pauses stands: all a later step needs. */
export interface SimProgress {
  /** MOVES: this Turn still has to be opened. OPEN: it waits for its owner's go. */
  phase: 'MOVES' | 'OPEN';
  /** The simulated teams have made this Turn's moves, but the lock is still to come (a step that died in between). */
  moved?: boolean;
  /** When the simulated teams started this Turn's moves (ISO): after a step that died, those saved since don't move again. */
  movesStartedAt?: string;
  /** The minutes the teams got on the last Continue with "Time for teams". */
  minutes?: number;
  turnId: number;
  round: number;
  turn: number;
  seed: number;
  manual: { id: number; name: string }[];
  /** The managers without the added users (Managers in managers.ts). */
  managers: Pick<Managers, 'users' | 'emails' | 'passwordFile'>;
  departed: string[];
  rounds: SimRoundReport[];
  warnings: string[];
  /** Every price just before the Round's last Turn is completed (for the price check), by game player id. */
  pricesBefore: [number, number | null][] | null;
  /** How long each step took (missing in a run paused before 2026-12-27). */
  steps?: SimStep[];
}

/** Keeps the progress in the scratch schema (an error when the schema is gone: the run was ended). */
export async function saveProgress(db: DbClient, progress: SimProgress): Promise<void> {
  await db.$executeRaw`CREATE TABLE IF NOT EXISTS f27_sim.progress (id int PRIMARY KEY DEFAULT 1 CHECK (id = 1), state jsonb NOT NULL)`;
  await db.$executeRaw`
    INSERT INTO f27_sim.progress (id, state) VALUES (1, ${JSON.stringify(progress)}::jsonb) ON CONFLICT (id) DO UPDATE SET state = excluded.state`;
}

/** Writes the step times only, and leaves the rest of the progress as it is. */
export async function saveSteps(db: DbClient, steps: SimStep[]): Promise<void> {
  await db.$executeRaw`UPDATE f27_sim.progress SET state = jsonb_set(state, '{steps}', ${JSON.stringify(steps)}::jsonb) WHERE id = 1`;
}

/** The progress of a run with pauses that has not ended; null when there is none. */
export async function readProgress(db: DbClient): Promise<SimProgress | null> {
  const [row] = await db.$queryRaw<{ exists: boolean }[]>`SELECT to_regclass('f27_sim.progress') IS NOT NULL AS exists`;
  if (!row?.exists) return null;
  const [saved] = await db.$queryRaw<{ state: SimProgress }[]>`SELECT state FROM f27_sim.progress WHERE id = 1`;
  return saved?.state ?? null;
}
