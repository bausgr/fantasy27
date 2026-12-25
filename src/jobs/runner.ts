import { waitUntil } from '@vercel/functions';
import type { Db, DbClient } from '../db.js';
import type { Job, Prisma } from '../generated/prisma/client.js';
import { Conflict } from '../lib/errors.js';
import { isUniqueError } from '../lib/http.js';

/** A RUNNING job with no finish after this long is marked FAILED when it is next read. */
export const STALE_AFTER_MS = 10 * 60_000;
export const STALE_MESSAGE = 'Stopped: no result after 10 minutes (the server may have restarted). Run it again.';
/** The season simulation plays a whole season, so it gets longer before it counts as stuck. */
const SIM_STALE_AFTER_MS = 60 * 60_000;
const SIM_STALE_MESSAGE = 'Stopped: no result after 60 minutes (the server may have restarted). Run it again.';

export function staleAfterMs(type: string): number {
  return type === 'season-sim' ? SIM_STALE_AFTER_MS : STALE_AFTER_MS;
}
function staleMessage(type: string): string {
  return type === 'season-sim' ? SIM_STALE_MESSAGE : STALE_MESSAGE;
}

/** Updates the job's progress (0–100) and message. */
export type JobReport = (progress: number, message?: string) => Promise<void>;
/** The work. Its return value is stored as the job's `result` (plain JSON). */
export type JobRun = (report: JobReport) => Promise<Prisma.InputJsonValue | undefined>;

/** Job types the admin can start. */
export const JOB_TYPES = [
  'build-rounds',
  'build-game-players',
  'check-new-players',
  // Phase 6: the Turn engine and the EuroLeague API page.
  'complete-turn',
  'live-fetch',
  'refetch-final',
  'sync-teams',
  'sync-rosters',
  'sync-games',
  'sync-stats',
  // Phase 7: the injury report (src/injuries/run.ts).
  'injury-run',
  // The panel's Get EuroLeague news (src/news/run.ts).
  'news-fetch',
  // Testing only (src/engine/reset.ts, src/sim/).
  'reset-season',
  'season-sim',
] as const;
export type JobType = (typeof JOB_TYPES)[number];

export const JOB_LABELS: Record<JobType, string> = {
  'build-rounds': 'Build Rounds and Turns',
  'build-game-players': 'Build game players',
  'check-new-players': 'Check for new players',
  'complete-turn': 'Complete Turn',
  'live-fetch': 'Fetch live scores',
  'refetch-final': 'Re-fetch final stats',
  'sync-teams': 'Teams, players and coaches',
  'sync-rosters': 'Rosters',
  'sync-games': 'Schedule and games',
  'sync-stats': 'Stats of played games',
  'injury-run': 'Update injuries',
  'news-fetch': 'Get EuroLeague news',
  'reset-season': 'Reset the game to Round 1 (testing)',
  'season-sim': 'Season simulation (testing)',
};

function clamp(progress: number): number {
  return Math.max(0, Math.min(100, Math.round(progress)));
}

/** Short, safe text for the job row (no stack traces). */
function errorText(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err);
  return message.split('\n')[0]!.slice(0, 500) || 'Unknown error';
}

/** Marks RUNNING jobs older than their stale window (staleAfterMs) as FAILED. Returns how many were marked. */
export async function failStaleJobs(db: Db, now = new Date()): Promise<number> {
  const [others, sims] = await Promise.all([
    db.job.updateMany({
      where: { status: 'RUNNING', type: { not: 'season-sim' }, startedAt: { lt: new Date(now.getTime() - STALE_AFTER_MS) } },
      data: { status: 'FAILED', error: STALE_MESSAGE, finishedAt: now },
    }),
    db.job.updateMany({
      where: { status: 'RUNNING', type: 'season-sim', startedAt: { lt: new Date(now.getTime() - SIM_STALE_AFTER_MS) } },
      data: { status: 'FAILED', error: SIM_STALE_MESSAGE, finishedAt: now },
    }),
  ]);
  return others.count + sims.count;
}

/** Whether a season simulation is running (started within its stale window): the tick pauses meanwhile. */
export async function simulationRunning(db: DbClient, now = new Date()): Promise<boolean> {
  const job = await db.job.findFirst({
    where: { type: 'season-sim', status: 'RUNNING', startedAt: { gte: new Date(now.getTime() - SIM_STALE_AFTER_MS) } },
    select: { id: true },
  });
  return job !== null && job !== undefined;
}

/** Runs the job body and records the outcome. Never rejects. */
export async function executeJob(db: Db, jobId: number, run: JobRun): Promise<void> {
  const report: JobReport = async (progress, message) => {
    await db.job.update({ where: { id: jobId }, data: { progress: clamp(progress), ...(message !== undefined && { message }) } });
  };
  try {
    const result = await run(report);
    await db.job.update({
      where: { id: jobId },
      data: { status: 'SUCCEEDED', progress: 100, finishedAt: new Date(), ...(result !== undefined && { result }) },
    });
  } catch (err) {
    console.error(`Job ${jobId} failed:`, err);
    try {
      await db.job.update({ where: { id: jobId }, data: { status: 'FAILED', error: errorText(err), finishedAt: new Date() } });
    } catch (updateErr) {
      console.error(`Job ${jobId}: could not record the failure:`, updateErr);
    }
  }
}

/** On Vercel, keeps the function alive until the job ends (within the function's time limit); locally a plain promise. */
function keepAlive(task: Promise<void>): void {
  if (process.env.VERCEL) waitUntil(task);
  else void task;
}

/**
 * Inserts a RUNNING job row and runs `run` after the response. The partial unique index
 * (one RUNNING job per type) makes a second start fail with 409 instead of running twice.
 */
export async function startJob(
  db: Db,
  type: JobType,
  createdBy: number | undefined,
  run: JobRun,
  options: { background?: (task: Promise<void>) => void } = {},
): Promise<Job> {
  await failStaleJobs(db);
  let job: Job;
  try {
    job = await db.job.create({
      data: { type, status: 'RUNNING', progress: 0, message: 'Starting…', startedAt: new Date(), createdBy: createdBy ?? null },
    });
  } catch (err) {
    if (isUniqueError(err)) throw new Conflict(`${JOB_LABELS[type]} is already running. Wait for it to finish.`);
    throw err;
  }
  (options.background ?? keepAlive)(executeJob(db, job.id, run));
  return job;
}

/** Reads a job, first marking it FAILED if it went stale. */
export async function readJob(db: Db, id: number, now = new Date()): Promise<Job | null> {
  const job = await db.job.findUnique({ where: { id } });
  if (job?.status === 'RUNNING' && job.startedAt && now.getTime() - job.startedAt.getTime() > staleAfterMs(job.type)) {
    return db.job.update({ where: { id }, data: { status: 'FAILED', error: staleMessage(job.type), finishedAt: now } });
  }
  return job;
}
