// /api/simulation: the admin panel's Season simulation page (testing only, Chris 2026-12-18). requireAuth +
// requireAdmin. Hidden (404) unless ALLOW_GAME_RESET=true (as the Turn control Reset) and the database is local
// (src/sim/guard.ts), so it never runs in production or on Vercel.
//   GET  /allowed  { allowed }  (the nav shows the Testing link only when true)
//   GET  /         where the game stands, the admin's own teams, the paused run and the last job (result: SimReport)
//   POST /run      { manualTeamIds?, pauses?, restart? } (own teams the admin plays; stop at every game mode; start over
//                  a paused run): 202 with the "season-sim" job (409 while one runs or waits); syncs first, seed 27
//   POST /continue the paused run's next step, to the next game mode: 202 with its job (409 when none is paused)
//   POST /end      ends the paused run where it is: 202 with its job (409 when none is paused)
import { Router } from 'express';
import { z } from 'zod';
import { requireAdmin, requireAuth } from '../auth/middleware.js';
import { prisma } from '../db.js';
import { engineApi } from '../engine/ticker.js';
import { ACTIVE_TEAM, DEFAULT_COMPETITION } from '../game/rules.js';
import { startJob } from '../jobs/runner.js';
import { Conflict, NotFound, parseOrThrow, Validation } from '../lib/errors.js';
import { MAX_TEAMS } from '../shared/userteams.js';
import { simulationAllowedHere } from './guard.js';
import { clearDeadSimulation, readProgress } from './liveness.js';
import { continueJob, DEFAULT_SEED, endJob, pausedMessage, simulationJob } from './run.js';

export function simulationPanelAllowed(env: NodeJS.ProcessEnv = process.env): boolean {
  return env['ALLOW_GAME_RESET'] === 'true' && simulationAllowedHere(env).ok;
}

const runSchema = z.object({
  manualTeamIds: z.array(z.number().int().positive()).max(MAX_TEAMS).default([]),
  pauses: z.boolean().default(false),
  restart: z.boolean().default(false),
});

/** The admin's own teams this season. */
async function ownTeams(userId: number, seasonCode: string): Promise<{ id: number; name: string }[]> {
  return prisma.userteam.findMany({
    where: { ...ACTIVE_TEAM, userId, competition: DEFAULT_COMPETITION, seasonCode },
    orderBy: { teamNumber: 'asc' },
    select: { id: true, name: true },
  });
}

const NOT_HERE = 'The season simulation is not available here.';
const NOT_PAUSED = 'No simulation is paused.';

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
    select: { seasonCode: true, status: true, currentTurnId: true, currentRound: { select: { number: true } }, currentTurn: { select: { number: true } } },
  });
  const [teams, myTeams, lastJob, progress] = await Promise.all([
    settings ? prisma.userteam.count({ where: { ...ACTIVE_TEAM, competition: DEFAULT_COMPETITION, seasonCode: settings.seasonCode } }) : 0,
    settings ? ownTeams(req.user!.id, settings.seasonCode) : [],
    prisma.job.findFirst({ where: { type: 'season-sim' }, orderBy: { createdAt: 'desc' } }),
    readProgress(prisma),
  ]);
  res.json({
    state: {
      round: settings?.currentRound?.number ?? null,
      turn: settings?.currentTurn?.number ?? null,
      status: settings?.status ?? null,
      teams,
    },
    myTeams,
    paused: progress && {
      round: progress.round,
      turn: progress.turn,
      // null: its Turn isn't the current one (completed on Turn control), or the simulated teams still have to move.
      status: progress.phase === 'OPEN' && settings?.currentTurnId === progress.turnId ? settings.status : null,
      manual: progress.manual.map((t) => t.name),
    },
    lastJob,
  });
});

simulationRouter.post('/run', async (req, res) => {
  if (!simulationPanelAllowed()) throw new NotFound(NOT_HERE);
  const { manualTeamIds, pauses, restart } = parseOrThrow(runSchema, req.body ?? {}, 'Pick the teams you play yourself.');
  if (manualTeamIds.length > 0) {
    const settings = await prisma.gameSettings.findUnique({ where: { competition: DEFAULT_COMPETITION }, select: { seasonCode: true } });
    const mine = settings ? await ownTeams(req.user!.id, settings.seasonCode) : [];
    if (manualTeamIds.some((id) => !mine.some((t) => t.id === id))) throw new Validation({ manualTeamIds: ['Pick only your own teams.'] }, 'Pick only your own teams.');
  }
  await clearDeadSimulation(prisma);
  const paused = restart ? null : await readProgress(prisma);
  if (paused) throw new Conflict(pausedMessage(paused));
  const run = simulationJob(prisma, engineApi(), { seed: DEFAULT_SEED, sync: true, manual: manualTeamIds, pauses, restart });
  res.status(202).json(await startJob(prisma, 'season-sim', req.user?.id, run));
});

for (const [path, job] of [
  ['/continue', continueJob],
  ['/end', endJob],
] as const) {
  simulationRouter.post(path, async (req, res) => {
    if (!simulationPanelAllowed()) throw new NotFound(NOT_HERE);
    await clearDeadSimulation(prisma);
    if (!(await readProgress(prisma))) throw new Conflict(NOT_PAUSED);
    res.status(202).json(await startJob(prisma, 'season-sim', req.user?.id, job(prisma)));
  });
}
