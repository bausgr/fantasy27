// /api/injuries: the admin Injuries page. requireAuth + requireAdmin; bodies parsed with Zod.
//   GET  /                         scraper state, the latest report (with its match) and the players set by hand
//   POST /run                      run the scraper now (a job)
//   POST /rows/:id/match           { playerId } → remember the row's name for that player (alias) and match the row
//   POST /players/:id/hand-back    an ADMIN player goes back to the scraper (status from the latest report, else Ready)
// The switch and the interval are game settings (PATCH /api/game-settings).
import { Router } from 'express';
import { z } from 'zod';
import { requireAdmin, requireAuth } from '../auth/middleware.js';
import { prisma } from '../db.js';
import type { AvailabilityStatus } from '../generated/prisma/client.js';
import { DEFAULT_COMPETITION, AVAILABILITY_LABEL } from '../game/rules.js';
import { startJob } from '../jobs/runner.js';
import { invalidate } from '../lib/cache.js';
import { NotFound, parseOrThrow, Validation } from '../lib/errors.js';
import { idParam } from '../lib/http.js';
import { aliasKey, runInjuries, worseStatus } from './run.js';

export const injuriesAdminRouter = Router();
injuriesAdminRouter.use(requireAuth, requireAdmin);

const playerBrief = { select: { id: true, playerCode: true, teamCode: true, position: true, availabilityStatus: true, availabilitySource: true, elgPlayer: { select: { name: true } } } } as const;
type PlayerBriefRow = {
  id: number;
  playerCode: string;
  teamCode: string;
  position: string;
  availabilityStatus: keyof typeof AVAILABILITY_LABEL;
  availabilitySource: string;
  elgPlayer: { name: string };
};
const brief = (p: PlayerBriefRow) => ({
  id: p.id,
  code: p.playerCode,
  name: p.elgPlayer.name,
  teamCode: p.teamCode,
  position: p.position,
  availabilityStatus: p.availabilityStatus,
  availability: AVAILABILITY_LABEL[p.availabilityStatus],
  source: p.availabilitySource,
});

injuriesAdminRouter.get('/', async (_req, res) => {
  const settings = await prisma.gameSettings.findUnique({
    where: { competition: DEFAULT_COMPETITION },
    select: { seasonCode: true, injuryScraperEnabled: true, injuryScraperMinutes: true, injuryLastRunAt: true, injuryError: true, injurySourceUpdatedAt: true },
  });
  if (!settings) {
    res.json({ settings: null, rows: [], manual: [] });
    return;
  }
  const [rows, manual] = await Promise.all([
    prisma.injuryReport.findMany({
      where: { competition: DEFAULT_COMPETITION, seasonCode: settings.seasonCode },
      orderBy: [{ teamName: 'asc' }, { id: 'asc' }],
      include: { player: playerBrief },
    }),
    prisma.player.findMany({
      where: { competition: DEFAULT_COMPETITION, seasonCode: settings.seasonCode, availabilitySource: 'ADMIN' },
      orderBy: [{ teamCode: 'asc' }, { elgPlayer: { name: 'asc' } }],
      ...playerBrief,
    }),
  ]);
  res.json({
    settings,
    rows: rows.map(({ player, ...row }) => ({ ...row, player: player ? brief(player) : null })),
    manual: manual.map(brief),
  });
});

injuriesAdminRouter.post('/run', async (req, res) => {
  const job = await startJob(prisma, 'injury-run', req.user?.id, async (report) => {
    await report(10, 'Fetching the injury report…');
    const result = await runInjuries(prisma);
    return { ...result };
  });
  res.status(202).json(job);
});

const matchBody = z.object({ playerId: idParam });

injuriesAdminRouter.post('/rows/:id/match', async (req, res) => {
  const id = idParam.safeParse(req.params.id);
  const row = id.success ? await prisma.injuryReport.findUnique({ where: { id: id.data } }) : null;
  if (!row) throw new NotFound('Report row not found.');
  const { playerId } = parseOrThrow(matchBody, req.body);
  const player = await prisma.player.findFirst({
    where: { id: playerId, competition: row.competition, seasonCode: row.seasonCode },
    select: { id: true, teamCode: true, availabilitySource: true, availabilityStatus: true },
  });
  if (!player) throw new Validation({ playerId: ['Choose a game player of this season.'] });
  // The alias is kept under the row's club (or the player's club for an unknown heading).
  const teamCode = row.teamCode ?? player.teamCode;
  const nameKey = aliasKey(row.playerName);
  // The status a run would give him: the worst of this row and the other rows already matched to him.
  const others = await prisma.injuryReport.findMany({
    where: { competition: row.competition, seasonCode: row.seasonCode, playerId, id: { not: row.id } },
    select: { status: true },
  });
  const status = others.reduce((worst, other) => worseStatus(worst, other.status), row.status);
  const now = new Date();
  await prisma.$transaction([
    prisma.injuryAlias.upsert({
      where: { competition_teamCode_nameKey: { competition: row.competition, teamCode, nameKey } },
      create: { competition: row.competition, teamCode, nameKey, playerId },
      update: { playerId },
    }),
    prisma.injuryReport.update({ where: { id: row.id }, data: { playerId } }),
    // That status applies at once to a scraper-run player (the next run would do the same).
    ...(player.availabilitySource === 'SCRAPER' && player.availabilityStatus !== status
      ? [prisma.player.update({ where: { id: playerId }, data: { availabilityStatus: status, availabilityUpdatedAt: now } })]
      : []),
  ]);
  await invalidate('market:');
  const updated = await prisma.injuryReport.findUnique({ where: { id: row.id }, include: { player: playerBrief } });
  const { player: matched, ...rest } = updated!;
  res.json({ ...rest, player: matched ? brief(matched) : null });
});

injuriesAdminRouter.post('/players/:id/hand-back', async (req, res) => {
  const id = idParam.safeParse(req.params.id);
  const player = id.success
    ? await prisma.player.findUnique({ where: { id: id.data }, select: { id: true, seasonCode: true, competition: true, availabilityStatus: true } })
    : null;
  if (!player) throw new NotFound('Game player not found.');
  // His status from the latest report (the worst if listed twice), else Ready.
  const listed = await prisma.injuryReport.findMany({
    where: { competition: player.competition, seasonCode: player.seasonCode, playerId: player.id },
    select: { status: true },
  });
  const status = listed.reduce((worst, r) => worseStatus(worst, r.status), 'READY' as AvailabilityStatus);
  const updated = await prisma.player.update({
    where: { id: player.id },
    data: {
      availabilitySource: 'SCRAPER',
      availabilityStatus: status,
      ...(status !== player.availabilityStatus && { availabilityUpdatedAt: new Date() }),
    },
    ...playerBrief,
  });
  await invalidate('market:');
  res.json(brief(updated));
});
