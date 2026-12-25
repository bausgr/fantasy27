import { Router } from 'express';
import { z } from 'zod';
import type { Prisma } from '../generated/prisma/client.js';
import { prisma } from '../db.js';
import { requireAdmin, requireAuth } from '../auth/middleware.js';
import { loadAdminSim, notHidden, shownStints, stintsBegun } from '../game/sim-view.js';
import {
  formError,
  isForeignKeyError,
  isNotFound,
  isUniqueError,
  listQuery,
  optionalDateTime,
  optionalInt,
  optionalText,
  pageInfo,
  queryBool,
  seasonCode,
} from '../lib/http.js';

export const playersRouter = Router();
// During a season simulation: the clubs of the simulated Round, and only the games it has reached. Personal details stay
// editable (they don't depend on the date).
playersRouter.use(requireAuth, requireAdmin);

const codeParam = z.string().trim().min(1).max(20);

const playerFields = z.object({
  name: z.string().trim().min(1, 'Enter a name.').max(200),
  alias: optionalText(),
  passportName: optionalText(),
  passportSurname: optionalText(),
  jerseyName: optionalText(),
  abbreviatedName: optionalText(),
  countryCode: optionalText(10),
  countryName: optionalText(),
  height: optionalInt(0, 260),
  weight: optionalInt(0, 200),
  birthDate: optionalDateTime,
  birthCountryCode: optionalText(10),
  birthCountryName: optionalText(),
});
const createSchema = playerFields.extend({
  code: z.string().trim().min(1, 'Enter the person code.').max(20).regex(/^[A-Za-z0-9_-]+$/, 'Letters, digits, - and _ only.'),
});
const updateSchema = playerFields.partial();

const playerQuery = listQuery.extend({
  season: seasonCode.optional(),
  team: z.string().trim().max(10).optional(),
  position: z.enum(['Guard', 'Forward', 'Center']).optional(),
  role: z.enum(['J', 'E']).optional(),
  locked: queryBool,
  sort: z.enum(['name', 'code']).default('name'),
});

playersRouter.get('/', async (req, res) => {
  const q = playerQuery.safeParse(req.query);
  if (!q.success) {
    res.status(400).json({ error: 'Invalid filters.' });
    return;
  }
  const { search, season, team, position, role, locked, sort, page, pageSize } = q.data;
  const rosterFilter: Prisma.ElgSeasonRosterWhereInput = {
    seasonCode: season,
    teamCode: team,
    positionName: position,
    type: role,
  };
  const hasRosterFilter = Object.values(rosterFilter).some((v) => v !== undefined);
  const sim = await loadAdminSim(season);
  const begun = stintsBegun(sim);
  const where: Prisma.ElgPlayerWhereInput = {
    locked,
    ...(hasRosterFilter && { rosters: { some: { ...rosterFilter, AND: [begun] } } }),
    ...(search && {
      OR: [
        { name: { contains: search, mode: 'insensitive' } },
        { code: { contains: search, mode: 'insensitive' } },
      ],
    }),
  };
  const [total, rows] = await prisma.$transaction([
    prisma.elgPlayer.count({ where }),
    prisma.elgPlayer.findMany({
      where,
      orderBy: { [sort]: 'asc' },
      skip: (page - 1) * pageSize,
      take: pageSize,
      include: {
        rosters: {
          where: { seasonCode: season, AND: [begun] },
          orderBy: [{ active: 'desc' }, { startDate: 'desc' }],
          // A simulation picks the stint after setting "active" as of its Round, so it needs them all.
          ...(!sim.active && { take: 1 }),
          select: { teamCode: true, dorsal: true, positionName: true, type: true, active: true, seasonCode: true, startDate: true, endDate: true },
        },
      },
    }),
  ]);
  const items = rows.map((player) => ({
    ...player,
    // The sort is stable: among equals the newest stint stays first.
    rosters: shownStints(player.rosters, sim).sort((a, b) => Number(b.active) - Number(a.active)).slice(0, 1),
  }));
  res.json({ items, ...pageInfo(total, page, pageSize), simulation: sim.point });
});

const detailQuery = z.object({ season: seasonCode.optional() });

playersRouter.get('/:code', async (req, res) => {
  const code = codeParam.safeParse(req.params.code);
  const q = detailQuery.safeParse(req.query);
  const player = code.success
    ? await prisma.elgPlayer.findUnique({
        where: { code: code.data },
        include: {
          rosters: {
            orderBy: [{ seasonCode: 'desc' }, { startDate: 'desc' }],
            include: { team: { select: { name: true } } },
          },
        },
      })
    : null;
  if (!player || !q.success) {
    res.status(404).json({ error: 'Player not found.' });
    return;
  }
  const season = q.data.season;
  // The stints of every season are listed, so the simulated one's are always as of the simulated Round.
  const sim = await loadAdminSim();
  const gameLog = await prisma.elgPlayerGameStat.findMany({
    where: { playerCode: player.code, ...notHidden(sim), ...(season && { game: { seasonCode: season } }) },
    orderBy: { game: { date: 'desc' } },
    include: {
      game: { select: { gameCode: true, date: true, homeCode: true, awayCode: true, seasonCode: true } },
    },
  });
  const played = gameLog.filter((line) => line.timePlayed > 0);
  const avg = (pick: (line: (typeof played)[number]) => number) =>
    played.length ? Math.round((played.reduce((sum, line) => sum + pick(line), 0) / played.length) * 10) / 10 : null;
  res.json({
    ...player,
    rosters: shownStints(player.rosters, sim),
    gameLog,
    summary: { games: played.length, points: avg((l) => l.points), valuation: avg((l) => l.valuation) },
    simulation: season === undefined || season === sim.season ? sim.point : null,
  });
});

playersRouter.post('/', async (req, res) => {
  const body = createSchema.safeParse(req.body);
  if (!body.success) {
    res.status(400).json(formError(body.error));
    return;
  }
  try {
    res.status(201).json(await prisma.elgPlayer.create({ data: { ...body.data, locked: true } }));
  } catch (err) {
    if (isUniqueError(err)) {
      res.status(409).json({ error: 'A person with this code already exists.', fields: { code: ['Already in use.'] } });
      return;
    }
    throw err;
  }
});

playersRouter.patch('/:code', async (req, res) => {
  const code = codeParam.safeParse(req.params.code);
  const body = updateSchema.safeParse(req.body);
  if (!code.success || !body.success) {
    res.status(400).json(body.success ? { error: 'Invalid player code.' } : formError(body.error));
    return;
  }
  try {
    res.json(await prisma.elgPlayer.update({ where: { code: code.data }, data: { ...body.data, locked: true } }));
  } catch (err) {
    if (isNotFound(err)) {
      res.status(404).json({ error: 'Player not found.' });
      return;
    }
    throw err;
  }
});

playersRouter.post('/:code/unlock', async (req, res) => {
  const code = codeParam.safeParse(req.params.code);
  const { count } = code.success
    ? await prisma.elgPlayer.updateMany({ where: { code: code.data }, data: { locked: false } })
    : { count: 0 };
  if (!code.success || count === 0) {
    res.status(404).json({ error: 'Player not found.' });
    return;
  }
  res.json(await prisma.elgPlayer.findUnique({ where: { code: code.data } }));
});

playersRouter.delete('/:code', async (req, res) => {
  const code = codeParam.safeParse(req.params.code);
  if (!code.success) {
    res.status(404).json({ error: 'Player not found.' });
    return;
  }
  try {
    await prisma.elgPlayer.delete({ where: { code: code.data } });
    res.status(204).end();
  } catch (err) {
    if (isNotFound(err)) {
      res.status(404).json({ error: 'Player not found.' });
      return;
    }
    if (isForeignKeyError(err)) {
      res.status(409).json({ error: 'This player still has roster stints or game stats. Remove those first.' });
      return;
    }
    throw err;
  }
});
