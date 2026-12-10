import { Router } from 'express';
import { z } from 'zod';
import { requireAdmin, requireAuth } from '../auth/middleware.js';
import { prisma } from '../db.js';
import { NotFound, parseOrThrow } from '../lib/errors.js';
import { idParam, listQuery, pageInfo } from '../lib/http.js';
import { failStaleJobs, JOB_LABELS, JOB_TYPES, readJob } from './runner.js';

/** /api/jobs: recent background jobs and their progress (the admin polls GET /:id every 2 s). */
export const jobsRouter = Router();
jobsRouter.use(requireAuth, requireAdmin);

const jobsQuery = listQuery.extend({
  type: z.enum(JOB_TYPES).optional(),
  status: z.enum(['QUEUED', 'RUNNING', 'SUCCEEDED', 'FAILED']).optional(),
});

const creator = { select: { id: true, name: true } } as const;

jobsRouter.get('/', async (req, res) => {
  const { type, status, page, pageSize } = parseOrThrow(jobsQuery, req.query, 'Invalid filters.');
  await failStaleJobs(prisma);
  const where = { type, status };
  const [total, items] = await prisma.$transaction([
    prisma.job.count({ where }),
    prisma.job.findMany({
      where,
      include: { creator },
      orderBy: { createdAt: 'desc' },
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
  ]);
  res.json({ items, ...pageInfo(total, page, pageSize), labels: JOB_LABELS });
});

jobsRouter.get('/:id', async (req, res) => {
  const id = idParam.safeParse(req.params.id);
  const job = id.success ? await readJob(prisma, id.data) : null;
  if (!job) throw new NotFound('Job not found.');
  res.json(job);
});
