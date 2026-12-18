// Background job runner against a fake job table (no database).
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Db } from '../src/db.js';
import { Prisma } from '../src/generated/prisma/client.js';
import { executeJob, failStaleJobs, readJob, STALE_AFTER_MS, STALE_MESSAGE, staleAfterMs, startJob } from '../src/jobs/runner.js';
import { Conflict } from '../src/lib/errors.js';

const fakeDb = () => {
  const job = {
    create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => ({ id: 7, ...data })),
    update: vi.fn(async ({ where, data }: { where: { id: number }; data: Record<string, unknown> }) => ({ id: where.id, ...data })),
    updateMany: vi.fn(async () => ({ count: 0 })),
    findUnique: vi.fn(),
  };
  return { db: { job } as unknown as Db, job };
};
const lastUpdate = (fn: ReturnType<typeof vi.fn>) => (fn.mock.calls.at(-1)![0] as { data: Record<string, unknown> }).data;

afterEach(() => vi.restoreAllMocks());

describe('executeJob', () => {
  it('records progress and the result, then SUCCEEDED', async () => {
    const { db, job } = fakeDb();
    await executeJob(db, 7, async (report) => {
      await report(42.4, 'Halfway');
      await report(150);
      return { rounds: 34 };
    });
    expect(job.update.mock.calls.map((call) => (call[0] as { data: unknown }).data)).toEqual([
      { progress: 42, message: 'Halfway' },
      { progress: 100 },
      expect.objectContaining({ status: 'SUCCEEDED', progress: 100, result: { rounds: 34 } }),
    ]);
  });

  it('records a failure with the first line of the message and never rejects', async () => {
    const { db, job } = fakeDb();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await expect(
      executeJob(db, 7, async () => {
        throw new Error('Database gone\n    at stack line');
      }),
    ).resolves.toBeUndefined();
    expect(lastUpdate(job.update)).toMatchObject({ status: 'FAILED', error: 'Database gone' });
  });
});

describe('startJob', () => {
  it('inserts a RUNNING row and hands the work to the background runner', async () => {
    const { db, job } = fakeDb();
    const background = vi.fn();
    const run = vi.fn(async () => undefined);
    const created = await startJob(db, 'build-rounds', 1, run, { background });
    expect(created).toMatchObject({ id: 7, type: 'build-rounds', status: 'RUNNING', createdBy: 1 });
    expect(job.updateMany).toHaveBeenCalledTimes(2); // stale jobs are cleared first
    expect(background).toHaveBeenCalledOnce();
    await background.mock.calls[0]![0];
    expect(run).toHaveBeenCalledOnce();
  });

  it('answers 409 when the same type is already running (unique index)', async () => {
    const { db, job } = fakeDb();
    job.create.mockRejectedValueOnce(new Prisma.PrismaClientKnownRequestError('unique', { code: 'P2002', clientVersion: 'test' }));
    const err = await startJob(db, 'build-game-players', 1, async () => undefined, { background: vi.fn() }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Conflict);
    expect((err as Conflict).status).toBe(409);
    expect((err as Conflict).message).toMatch(/Build game players is already running/);
  });
});

describe('stale jobs', () => {
  const now = new Date('2026-12-10T12:00:00Z');

  it('marks RUNNING jobs older than 10 minutes as FAILED, a season simulation only after 60', async () => {
    const { db, job } = fakeDb();
    await failStaleJobs(db, now);
    expect(job.updateMany).toHaveBeenCalledWith({
      where: { status: 'RUNNING', type: { not: 'season-sim' }, startedAt: { lt: new Date(now.getTime() - STALE_AFTER_MS) } },
      data: { status: 'FAILED', error: STALE_MESSAGE, finishedAt: now },
    });
    expect(job.updateMany).toHaveBeenCalledWith({
      where: { status: 'RUNNING', type: 'season-sim', startedAt: { lt: new Date(now.getTime() - 60 * 60_000) } },
      data: { status: 'FAILED', error: expect.stringContaining('60 minutes'), finishedAt: now },
    });
    expect(staleAfterMs('season-sim')).toBe(60 * 60_000);
    expect(staleAfterMs('complete-turn')).toBe(STALE_AFTER_MS);
  });

  it('readJob keeps a 30-minute-old season simulation running and fails it after 60 minutes', async () => {
    const { db, job } = fakeDb();
    const running = { id: 5, type: 'season-sim', status: 'RUNNING', startedAt: new Date(now.getTime() - 30 * 60_000) };
    job.findUnique.mockResolvedValueOnce(running);
    expect(await readJob(db, 5, now)).toBe(running);
    job.findUnique.mockResolvedValueOnce({ ...running, startedAt: new Date(now.getTime() - 61 * 60_000) });
    expect(await readJob(db, 5, now)).toMatchObject({ status: 'FAILED', error: expect.stringContaining('60 minutes') });
  });

  it('readJob fails a stale job and leaves a fresh one alone', async () => {
    const { db, job } = fakeDb();
    job.findUnique.mockResolvedValueOnce({ id: 3, status: 'RUNNING', startedAt: new Date(now.getTime() - STALE_AFTER_MS - 1) });
    expect(await readJob(db, 3, now)).toMatchObject({ id: 3, status: 'FAILED', error: STALE_MESSAGE });

    const fresh = { id: 4, status: 'RUNNING', startedAt: new Date(now.getTime() - 60_000) };
    job.findUnique.mockResolvedValueOnce(fresh);
    expect(await readJob(db, 4, now)).toBe(fresh);
    expect(job.update).toHaveBeenCalledOnce();
  });
});
