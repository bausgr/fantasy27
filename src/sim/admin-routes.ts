// /api/simulation: the admin panel's Season simulation page (testing only, Chris 2026-12-18). requireAuth +
// requireAdmin. Hidden (404) unless ALLOW_GAME_RESET=true (as the Turn control Reset) and the database is local
// (src/sim/guard.ts), so it never runs in production or on Vercel.
//   GET  /allowed  { allowed }  (the nav shows the Testing link only when true)
//   GET  /         where the game stands, the admin's own teams and the last run (its result is the SimReport)
//   POST /run      { manualTeamIds? } (own teams the admin plays): 202 with the "season-sim" job (409 while one runs);
//                  syncs first, seed 27
import { Router } from 'express';
import { z } from 'zod';
import { requireAdmin, requireAuth } from '../auth/middleware.js';
import { prisma } from '../db.js';
import { engineApi } from '../engine/ticker.js';
import { DEFAULT_COMPETITION } from '../game/rules.js';
import { startJob } from '../jobs/runner.js';
import { NotFound, parseOrThrow, Validation } from '../lib/errors.js';
import { MAX_TEAMS } from '../shared/userteams.js';
import { simulationAllowedHere } from './guard.js';
import { clearDeadSimulation } from './liveness.js';
import { DEFAULT_SEED, simulationJob } from './run.js';

export function simulationPanelAllowed(env: NodeJS.ProcessEnv = process.env): boolean {
  return env['ALLOW_GAME_RESET'] === 'true' && simulationAllowedHere(env).ok;
}

const runSchema = z.object({ manualTeamIds: z.array(z.number().int().positive()).max(MAX_TEAMS).default([]) });

/** The admin's own teams this season. */
async function ownTeams(userId: number, seasonCode: string): Promise<{ id: number; name: string }[]> {
  return prisma.userteam.findMany({
    where: { userId, competition: DEFAULT_COMPETITION, seasonCode },
    orderBy: { teamNumber: 'asc' },
    select: { id: true, name: true },
  });
}

const NOT_HERE = 'The season simulation is not available here.';

export const simulationRouter = Router();
simulationRouter.use(requireAuth, requireAdmin);

simulationRouter.get('/allowed', (_req, res) => {
  res.json({ allowed: simulationPanelAllowed() });
});

simulationRouter.get('/', async (req, res) => {
  if (!simulationPanelAllowed()) throw new NotFound(NOT_HERE);
  await clearDeadSimulation(prisma); // a run that died (server restart) shows as failed, not as running for an hour
  const settings = await prisma.gameSettings.findUnique({
    where: { competition: DEFAULT_COMPETITION },
    select: { seasonCode: true, status: true, currentRound: { select: { number: true } }, currentTurn: { select: { number: true } } },
  });
  const [teams, myTeams, lastJob] = await Promise.all([
    settings ? prisma.userteam.count({ where: { competition: DEFAULT_COMPETITION, seasonCode: settings.seasonCode } }) : 0,
    settings ? ownTeams(req.user!.id, settings.seasonCode) : [],
    prisma.job.findFirst({ where: { type: 'season-sim' }, orderBy: { createdAt: 'desc' } }),
  ]);
  res.json({
    state: {
      round: settings?.currentRound?.number ?? null,
      turn: settings?.currentTurn?.number ?? null,
      status: settings?.status ?? null,
      teams,
    },
    myTeams,
    lastJob,
  });
});

simulationRouter.post('/run', async (req, res) => {
  if (!simulationPanelAllowed()) throw new NotFound(NOT_HERE);
  const { manualTeamIds } = parseOrThrow(runSchema, req.body ?? {}, 'Pick the teams you play yourself.');
  if (manualTeamIds.length > 0) {
    const settings = await prisma.gameSettings.findUnique({ where: { competition: DEFAULT_COMPETITION }, select: { seasonCode: true } });
    const mine = settings ? await ownTeams(req.user!.id, settings.seasonCode) : [];
    if (manualTeamIds.some((id) => !mine.some((t) => t.id === id))) throw new Validation({ manualTeamIds: ['Pick only your own teams.'] }, 'Pick only your own teams.');
  }
  await clearDeadSimulation(prisma);
  const job = await startJob(prisma, 'season-sim', req.user?.id, simulationJob(prisma, engineApi(), { seed: DEFAULT_SEED, sync: true, manual: manualTeamIds }));
  res.status(202).json(job);
});
