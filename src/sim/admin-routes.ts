// /api/simulation: the admin panel's Season simulation page (testing only, Chris 2026-12-18). requireAuth +
// requireAdmin. Hidden (404) unless ALLOW_GAME_RESET=true (as the Turn control Reset) and the database is local
// (src/sim/guard.ts), so it never runs in production or on Vercel.
//   GET  /allowed  { allowed }  (the nav shows the Testing link only when true)
//   GET  /         where the game stands and the last run (its result is the SimReport)
//   POST /run      202 with the "season-sim" job (409 while one runs); syncs first, seed 27
import { Router } from 'express';
import { requireAdmin, requireAuth } from '../auth/middleware.js';
import { prisma } from '../db.js';
import { engineApi } from '../engine/ticker.js';
import { DEFAULT_COMPETITION } from '../game/rules.js';
import { startJob } from '../jobs/runner.js';
import { NotFound } from '../lib/errors.js';
import { simulationAllowedHere } from './guard.js';
import { clearDeadSimulation } from './liveness.js';
import { DEFAULT_SEED, simulationJob } from './run.js';

export function simulationPanelAllowed(env: NodeJS.ProcessEnv = process.env): boolean {
  return env['ALLOW_GAME_RESET'] === 'true' && simulationAllowedHere(env).ok;
}

const NOT_HERE = 'The season simulation is not available here.';

export const simulationRouter = Router();
simulationRouter.use(requireAuth, requireAdmin);

simulationRouter.get('/allowed', (_req, res) => {
  res.json({ allowed: simulationPanelAllowed() });
});

simulationRouter.get('/', async (_req, res) => {
  if (!simulationPanelAllowed()) throw new NotFound(NOT_HERE);
  await clearDeadSimulation(prisma); // a run that died (server restart) shows as failed, not as running for an hour
  const settings = await prisma.gameSettings.findUnique({
    where: { competition: DEFAULT_COMPETITION },
    select: { seasonCode: true, status: true, currentRound: { select: { number: true } }, currentTurn: { select: { number: true } } },
  });
  const [teams, lastJob] = await Promise.all([
    settings ? prisma.userteam.count({ where: { competition: DEFAULT_COMPETITION, seasonCode: settings.seasonCode } }) : 0,
    prisma.job.findFirst({ where: { type: 'season-sim' }, orderBy: { createdAt: 'desc' } }),
  ]);
  res.json({
    state: {
      round: settings?.currentRound?.number ?? null,
      turn: settings?.currentTurn?.number ?? null,
      status: settings?.status ?? null,
      teams,
    },
    lastJob,
  });
});

simulationRouter.post('/run', async (req, res) => {
  if (!simulationPanelAllowed()) throw new NotFound(NOT_HERE);
  await clearDeadSimulation(prisma);
  const job = await startJob(prisma, 'season-sim', req.user?.id, simulationJob(prisma, engineApi(), { seed: DEFAULT_SEED, sync: true }));
  res.status(202).json(job);
});
