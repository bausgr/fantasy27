// /api/admin-leagues: the admin panel's list of private and public leagues; rename, hide (public only) and delete.
// Never shows a join code.
import { Router } from 'express';
import { z } from 'zod';
import { requireAdmin, requireAuth } from '../auth/middleware.js';
import { prisma } from '../db.js';
import type { Prisma } from '../generated/prisma/client.js';
import { DEFAULT_COMPETITION } from '../game/rules.js';
import { notDuringSimulation } from '../game/sim-view.js';
import { parseOrThrow } from '../lib/errors.js';
import { idParam, listQuery, pageInfo } from '../lib/http.js';
import { leagueNameField } from '../shared/leagues.js';
import { adminDeleteLeague, adminUpdateLeague } from './manage.js';
import { LeagueNotFound } from './members.js';
import { currentSeason, hasStarted, seasonRounds } from './rounds.js';

export const adminLeaguesRouter = Router();
adminLeaguesRouter.use(requireAuth, requireAdmin, notDuringSimulation('Leagues can be changed'));

const listParams = listQuery.extend({ visibility: z.enum(['PRIVATE', 'PUBLIC']).optional(), sort: z.enum(['newest', 'teams']).default('newest') });
const updateSchema = z
  .object({ name: leagueNameField.optional(), hidden: z.boolean().optional() })
  .refine((v) => v.name !== undefined || v.hidden !== undefined, 'Nothing to change.');

function leagueId(value: unknown): number {
  const id = idParam.safeParse(value);
  if (!id.success) throw new LeagueNotFound();
  return id.data;
}

adminLeaguesRouter.get('/', async (req, res) => {
  const q = parseOrThrow(listParams, req.query, 'Invalid filters.');
  const { seasonCode, currentNumber } = await currentSeason(prisma);
  const where: Prisma.LeagueWhereInput = {
    competition: DEFAULT_COMPETITION,
    seasonCode,
    deletedAt: null,
    ...(q.visibility && { visibility: q.visibility }),
    ...(q.search && {
      OR: [
        { name: { contains: q.search, mode: 'insensitive' } },
        { owner: { email: { contains: q.search, mode: 'insensitive' } } },
        { owner: { name: { contains: q.search, mode: 'insensitive' } } },
      ],
    }),
  };
  const [total, leagues, rounds] = await Promise.all([
    prisma.league.count({ where }),
    prisma.league.findMany({
      where,
      include: { owner: { select: { id: true, name: true, email: true } } },
      orderBy: q.sort === 'teams' ? [{ memberCount: 'desc' }, { id: 'asc' }] : [{ createdAt: 'desc' }, { id: 'desc' }],
      skip: (q.page - 1) * q.pageSize,
      take: q.pageSize,
    }),
    seasonRounds(prisma, seasonCode),
  ]);
  const byId = new Map(rounds.map((r) => [r.id, r]));
  res.json({
    items: leagues.map((l) => {
      const first = byId.get(l.firstRoundId);
      return {
        id: l.id,
        name: l.name,
        visibility: l.visibility,
        owner: l.owner,
        firstRound: first?.number ?? null,
        teams: l.memberCount,
        maxTeams: l.maxTeams,
        state: l.hiddenAt !== null ? 'HIDDEN' : first && hasStarted(first, currentNumber) ? 'STARTED' : 'OPEN',
        createdAt: l.createdAt,
      };
    }),
    ...pageInfo(total, q.page, q.pageSize),
  });
});

adminLeaguesRouter.patch('/:id', async (req, res) => {
  await adminUpdateLeague(leagueId(req.params.id), parseOrThrow(updateSchema, req.body ?? {}));
  res.status(204).end();
});

adminLeaguesRouter.delete('/:id', async (req, res) => {
  await adminDeleteLeague(leagueId(req.params.id));
  res.status(204).end();
});
