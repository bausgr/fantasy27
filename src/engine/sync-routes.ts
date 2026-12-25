// /api/euroleague-sync: the admin's EuroLeague API page. Each part of `npm run sync` as a background job, for the
// game's season. requireAuth + requireAdmin. On Vercel a job shares the function's time limit, so a full stats
// backfill of a season stays a CLI task (npm run sync); here it fetches only games without stats.
//   POST /:part   teams | rosters | games | stats  → 202 with the job
//   GET  /runs    the last run of each part (and of the live fetch and final re-fetch)
import { Router } from 'express';
import { z } from 'zod';
import { requireAdmin, requireAuth } from '../auth/middleware.js';
import { prisma } from '../db.js';
import { loadGameSettings } from '../game/settings-routes.js';
import { loadAdminSim, notDuringSimulation } from '../game/sim-view.js';
import { JOB_LABELS, startJob, type JobType } from '../jobs/runner.js';
import { invalidate } from '../lib/cache.js';
import { NotFound } from '../lib/errors.js';
import { syncGameResults } from '../sync/game-results.js';
import { syncGames } from '../sync/games.js';
import { syncRosters } from '../sync/rosters.js';
import { syncStats } from '../sync/stats.js';
import { syncTeams } from '../sync/teams.js';
import { engineApi } from './ticker.js';

export const syncAdminRouter = Router();
// Refused during a season simulation: it moved the tip-offs, and a sync would write today's over them.
syncAdminRouter.use(requireAuth, requireAdmin, notDuringSimulation('You can fetch EuroLeague data again'));

const PARTS = { teams: 'sync-teams', rosters: 'sync-rosters', games: 'sync-games', stats: 'sync-stats' } as const satisfies Record<string, JobType>;
const partParam = z.enum(Object.keys(PARTS) as [keyof typeof PARTS, ...(keyof typeof PARTS)[]]);
const RUN_TYPES: JobType[] = [...Object.values(PARTS), 'live-fetch', 'refetch-final'];

/** Clubs of the season: the ones in its schedule, or every stored club before the schedule exists. */
export async function seasonClubs(seasonCode: string): Promise<string[]> {
  const games = await prisma.elgGame.findMany({ where: { seasonCode }, select: { homeCode: true, awayCode: true } });
  const codes = new Set(games.flatMap((g) => [g.homeCode, g.awayCode]));
  if (codes.size > 0) return [...codes].sort();
  return (await prisma.elgTeam.findMany({ select: { code: true }, orderBy: { code: 'asc' } })).map((t) => t.code);
}

syncAdminRouter.post('/:part', async (req, res) => {
  const part = partParam.safeParse(req.params.part);
  if (!part.success) throw new NotFound('Unknown sync part.');
  const { seasonCode } = await loadGameSettings();
  const api = engineApi();
  const job = await startJob(prisma, PARTS[part.data], req.user?.id, async (report) => {
    const progress = (done: number, total: number) => report(5 + (done / Math.max(total, 1)) * 90, `${done}/${total}`);
    let result: Record<string, unknown>;
    switch (part.data) {
      case 'teams': {
        await report(10, 'Fetching the clubs…');
        result = { teams: (await syncTeams(prisma, api, seasonCode)).length };
        break;
      }
      case 'rosters': {
        const r = await syncRosters(prisma, api, seasonCode, await seasonClubs(seasonCode), progress);
        result = { rows: r.rows, failed: r.failed };
        break;
      }
      case 'games': {
        await report(10, 'Fetching the schedule…');
        const games = await syncGames(prisma, api, seasonCode);
        await report(60, 'Fetching tip-offs, scores and overtimes…');
        const results = await syncGameResults(prisma, api, seasonCode);
        result = { games: games.total, played: games.played, invalid: games.invalid, resultsUpdated: results.updated, lockedKept: results.locked };
        break;
      }
      case 'stats': {
        const s = await syncStats(prisma, api, seasonCode, progress);
        result = { pending: s.pending, stored: s.stored, rows: s.rows, skipped: s.skipped, failed: s.failed };
        break;
      }
    }
    await Promise.all(['public:', 'market:', 'live:'].map((p) => invalidate(p)));
    return JSON.parse(JSON.stringify({ season: seasonCode, ...result })) as Record<string, string | number | boolean | null>;
  });
  res.status(202).json(job);
});

syncAdminRouter.get('/runs', async (_req, res) => {
  const runs = await Promise.all(RUN_TYPES.map((type) => prisma.job.findFirst({ where: { type }, orderBy: { createdAt: 'desc' } })));
  res.json({
    parts: Object.keys(PARTS),
    labels: Object.fromEntries(RUN_TYPES.map((t) => [t, JOB_LABELS[t]])),
    runs: Object.fromEntries(RUN_TYPES.map((t, i) => [t, runs[i] ?? null])),
    simulation: (await loadAdminSim()).point,
  });
});
