import { Router } from 'express';
import { z } from 'zod';
import type { Prisma } from '../generated/prisma/client.js';
import { prisma } from '../db.js';
import { requireAdmin, requireAuth } from '../auth/middleware.js';
import { loadAdminSim, notDuringSimulation, shownStints, stintsActive, stintsBegun } from '../game/sim-view.js';
import {
  formError,
  isForeignKeyError,
  isNotFound,
  isUniqueError,
  listQuery,
  MAX_INT4,
  optionalDateTime,
  optionalInt,
  optionalText,
  pageInfo,
  queryBool,
  seasonCode,
} from '../lib/http.js';

export const rostersRouter = Router();
// During a season simulation: the stints as they stood in the simulated Round, view-only.
rostersRouter.use(requireAuth, requireAdmin, notDuringSimulation('Rosters can be changed'));

/** Roster rows are keyed by the API's externalId; rows created in the panel get negative ids. */
const idParam = z.coerce.number().int().min(-MAX_INT4).max(MAX_INT4);

const POSITION_NAMES: Record<number, string> = { 1: 'Guard', 2: 'Forward', 3: 'Center' };
const TYPE_NAMES: Record<string, string> = { J: 'Player', E: 'Coach' };

const rosterFields = z.object({
  type: z.enum(['J', 'E']),
  active: z.boolean(),
  startDate: optionalDateTime,
  endDate: optionalDateTime,
  dorsal: optionalText(5),
  position: optionalInt(1, 3),
  lastTeam: optionalText(),
});
const createSchema = rosterFields.extend({
  seasonCode,
  teamCode: z.string().trim().min(1, 'Choose a team.').max(10),
  playerCode: z.string().trim().min(1, 'Enter the person code.').max(20),
});
const updateSchema = rosterFields.partial();

/** Keep type_name / position_name in step with the codes the panel edits. */
function derivedNames(data: { type?: string; position?: number | null }) {
  return {
    ...(data.type !== undefined && { typeName: TYPE_NAMES[data.type] ?? null }),
    ...(data.position !== undefined && { positionName: data.position ? (POSITION_NAMES[data.position] ?? null) : null }),
  };
}

const include = {
  player: { select: { name: true } },
  team: { select: { name: true } },
} satisfies Prisma.ElgSeasonRosterInclude;

const rosterQuery = listQuery.extend({
  season: seasonCode.optional(),
  team: z.string().trim().max(10).optional(),
  type: z.enum(['J', 'E']).optional(),
  active: queryBool,
  locked: queryBool,
});

rostersRouter.get('/', async (req, res) => {
  const q = rosterQuery.safeParse(req.query);
  if (!q.success) {
    res.status(400).json({ error: 'Invalid filters.' });
    return;
  }
  const { search, season, team, type, active, locked, page, pageSize } = q.data;
  const sim = await loadAdminSim(season);
  const where: Prisma.ElgSeasonRosterWhereInput = {
    seasonCode: season,
    teamCode: team,
    type,
    AND: [stintsBegun(sim), stintsActive(active, sim)],
    locked,
    ...(search && {
      OR: [
        { playerCode: { contains: search, mode: 'insensitive' } },
        { player: { name: { contains: search, mode: 'insensitive' } } },
      ],
    }),
  };
  const [total, items] = await prisma.$transaction([
    prisma.elgSeasonRoster.count({ where }),
    prisma.elgSeasonRoster.findMany({
      where,
      include,
      orderBy: [{ teamCode: 'asc' }, { type: 'desc' }, { player: { name: 'asc' } }],
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
  ]);
  res.json({ items: shownStints(items, sim), ...pageInfo(total, page, pageSize), simulation: sim.point });
});

rostersRouter.get('/:id', async (req, res) => {
  const id = idParam.safeParse(req.params.id);
  const row = id.success ? await prisma.elgSeasonRoster.findUnique({ where: { externalId: id.data }, include }) : null;
  const [shown] = row ? shownStints([row], await loadAdminSim()) : [];
  if (!shown) {
    res.status(404).json({ error: 'Roster stint not found.' });
    return;
  }
  res.json(shown);
});

rostersRouter.post('/', async (req, res) => {
  const body = createSchema.safeParse(req.body);
  if (!body.success) {
    res.status(400).json(formError(body.error));
    return;
  }
  try {
    // Two admins creating at the same moment read the same lowest id, and the second insert hits the unique key:
    // read the lowest id again (three tries; after that the admin is asked to try again).
    for (let attempt = 1; ; attempt++) {
      try {
        const row = await prisma.$transaction(async (tx) => {
          const lowest = await tx.elgSeasonRoster.aggregate({ _min: { externalId: true } });
          const externalId = Math.min(lowest._min.externalId ?? 0, 0) - 1;
          return tx.elgSeasonRoster.create({
            data: { ...body.data, ...derivedNames(body.data), externalId, locked: true },
            include,
          });
        });
        res.status(201).json(row);
        return;
      } catch (err) {
        if (!isUniqueError(err) || attempt >= 3) throw err;
      }
    }
  } catch (err) {
    if (isUniqueError(err)) {
      res.status(409).json({ error: 'Another admin added a roster row at the same moment. Try again.' });
      return;
    }
    if (isForeignKeyError(err)) {
      res.status(400).json({ error: 'Unknown team or person code.', fields: { playerCode: ['Check the team and person code.'] } });
      return;
    }
    throw err;
  }
});

rostersRouter.patch('/:id', async (req, res) => {
  const id = idParam.safeParse(req.params.id);
  const body = updateSchema.safeParse(req.body);
  if (!id.success || !body.success) {
    res.status(400).json(body.success ? { error: 'Invalid roster id.' } : formError(body.error));
    return;
  }
  try {
    const row = await prisma.elgSeasonRoster.update({
      where: { externalId: id.data },
      data: { ...body.data, ...derivedNames(body.data), locked: true },
      include,
    });
    res.json(row);
  } catch (err) {
    if (isNotFound(err)) {
      res.status(404).json({ error: 'Roster stint not found.' });
      return;
    }
    throw err;
  }
});

rostersRouter.post('/:id/unlock', async (req, res) => {
  const id = idParam.safeParse(req.params.id);
  const { count } = id.success
    ? await prisma.elgSeasonRoster.updateMany({ where: { externalId: id.data }, data: { locked: false } })
    : { count: 0 };
  if (!id.success || count === 0) {
    res.status(404).json({ error: 'Roster stint not found.' });
    return;
  }
  res.json(await prisma.elgSeasonRoster.findUnique({ where: { externalId: id.data }, include }));
});

rostersRouter.delete('/:id', async (req, res) => {
  const id = idParam.safeParse(req.params.id);
  if (!id.success) {
    res.status(404).json({ error: 'Roster stint not found.' });
    return;
  }
  try {
    await prisma.elgSeasonRoster.delete({ where: { externalId: id.data } });
    res.status(204).end();
  } catch (err) {
    if (isNotFound(err)) {
      res.status(404).json({ error: 'Roster stint not found.' });
      return;
    }
    throw err;
  }
});
