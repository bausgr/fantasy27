import { Router } from 'express';
import { z } from 'zod';
import type { Prisma } from '../generated/prisma/client.js';
import { prisma } from '../db.js';
import { requireAdmin, requireAuth } from '../auth/middleware.js';
import { loadAdminSim, notDuringSimulation, notHidden } from '../game/sim-view.js';
import {
  formError,
  isForeignKeyError,
  isNotFound,
  isUniqueError,
  listQuery,
  optionalInt,
  requiredInt,
  pageInfo,
  queryBool,
  seasonCode,
} from '../lib/http.js';

/** player_game_stats rows, keyed by (game_code, player_code). */
export const statLinesRouter = Router();
// During a season simulation: only the lines of the games it has reached, and view-only.
statLinesRouter.use(requireAuth, requireAdmin, notDuringSimulation('Stat lines can be changed'));

const keyParams = z.object({
  gameCode: z.string().trim().min(1).max(30),
  playerCode: z.string().trim().min(1).max(20),
});

const count = (max = 200) => requiredInt(0, max);
/** Editable numbers. Field-goal totals and accuracy are derived from them (see derived()), never sent. */
const statFields = z.object({
  dorsal: optionalInt(0, 99),
  startFive: z.boolean(),
  startFive2: z.boolean(),
  /** Seconds. */
  timePlayed: count(4 * 60 * 60),
  valuation: requiredInt(-200, 200),
  points: count(),
  fieldGoalsMade2: count(),
  fieldGoalsAttempted2: count(),
  fieldGoalsMade3: count(),
  fieldGoalsAttempted3: count(),
  freeThrowsMade: count(),
  freeThrowsAttempted: count(),
  totalRebounds: count(),
  defensiveRebounds: count(),
  offensiveRebounds: count(),
  assistances: count(),
  steals: count(),
  turnovers: count(),
  blocksFavour: count(),
  blocksAgainst: count(),
  foulsCommited: count(),
  foulsReceived: count(),
  plusMinus: requiredInt(-200, 200),
});

const SHOT_PAIRS = [
  ['fieldGoalsMade2', 'fieldGoalsAttempted2'],
  ['fieldGoalsMade3', 'fieldGoalsAttempted3'],
  ['freeThrowsMade', 'freeThrowsAttempted'],
] as const;
type Shots = Record<(typeof SHOT_PAIRS)[number][number], number>;

/** Field errors for shot pairs where made exceeds attempted (on the full, merged line). */
export function shotErrors(line: Shots): Record<string, string[]> | null {
  const fields: Record<string, string[]> = {};
  for (const [made, attempted] of SHOT_PAIRS) {
    if (line[made] > line[attempted]) fields[made] = ['Made is more than attempted.'];
  }
  return Object.keys(fields).length > 0 ? fields : null;
}

/** Field-goal totals = 2FG + 3FG; accuracy = field goals + free throws (as the API stores them). */
export function derived(line: Shots) {
  const fieldGoalsMadeTotal = line.fieldGoalsMade2 + line.fieldGoalsMade3;
  const fieldGoalsAttemptedTotal = line.fieldGoalsAttempted2 + line.fieldGoalsAttempted3;
  return {
    fieldGoalsMadeTotal,
    fieldGoalsAttemptedTotal,
    accuracyMade: fieldGoalsMadeTotal + line.freeThrowsMade,
    accuracyAttempted: fieldGoalsAttemptedTotal + line.freeThrowsAttempted,
  };
}

const createSchema = statFields.extend({
  gameCode: z.string().trim().min(1, 'Choose a game.').max(30),
  playerCode: z.string().trim().min(1, 'Enter the person code.').max(20),
  isHome: z.boolean(),
});
const updateSchema = statFields.partial();
const shotSelect = {
  fieldGoalsMade2: true,
  fieldGoalsAttempted2: true,
  fieldGoalsMade3: true,
  fieldGoalsAttempted3: true,
  freeThrowsMade: true,
  freeThrowsAttempted: true,
} satisfies Prisma.ElgPlayerGameStatSelect;

const include = {
  player: { select: { name: true } },
  game: { select: { date: true, homeCode: true, awayCode: true, seasonCode: true } },
} satisfies Prisma.ElgPlayerGameStatInclude;

const lineQuery = listQuery.extend({
  season: seasonCode.optional(),
  game: z.string().trim().max(30).optional(),
  team: z.string().trim().max(10).optional(),
  locked: queryBool,
});

statLinesRouter.get('/', async (req, res) => {
  const q = lineQuery.safeParse(req.query);
  if (!q.success) {
    res.status(400).json({ error: 'Invalid filters.' });
    return;
  }
  const { search, season, game, team, locked, page, pageSize } = q.data;
  const sim = await loadAdminSim(season);
  const where: Prisma.ElgPlayerGameStatWhereInput = {
    AND: [notHidden(sim)],
    gameCode: game,
    teamCode: team,
    locked,
    ...(season && { game: { seasonCode: season } }),
    ...(search && {
      OR: [
        { playerCode: { contains: search, mode: 'insensitive' } },
        { player: { name: { contains: search, mode: 'insensitive' } } },
      ],
    }),
  };
  const [total, items] = await prisma.$transaction([
    prisma.elgPlayerGameStat.count({ where }),
    prisma.elgPlayerGameStat.findMany({
      where,
      include,
      orderBy: [{ game: { date: 'desc' } }, { gameCode: 'desc' }, { valuation: 'desc' }],
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
  ]);
  res.json({ items, ...pageInfo(total, page, pageSize), simulation: sim.point });
});

statLinesRouter.get('/:gameCode/:playerCode', async (req, res) => {
  const key = keyParams.safeParse(req.params);
  const line = key.success
    ? await prisma.elgPlayerGameStat.findUnique({ where: { gameCode_playerCode: key.data }, include })
    : null;
  if (!line || (await loadAdminSim()).hidden.includes(line.gameCode)) {
    res.status(404).json({ error: 'Stat line not found.' });
    return;
  }
  res.json(line);
});

statLinesRouter.post('/', async (req, res) => {
  const body = createSchema.safeParse(req.body);
  if (!body.success) {
    res.status(400).json(formError(body.error));
    return;
  }
  const badShots = shotErrors(body.data);
  if (badShots) {
    res.status(400).json({ error: 'Please check the form.', fields: badShots });
    return;
  }
  const game = await prisma.elgGame.findUnique({
    where: { gameCode: body.data.gameCode },
    select: { homeCode: true, awayCode: true },
  });
  if (!game) {
    res.status(400).json({ error: 'Unknown game.', fields: { gameCode: ['Unknown game code.'] } });
    return;
  }
  const teamCode = body.data.isHome ? game.homeCode : game.awayCode;
  try {
    res.status(201).json(await prisma.elgPlayerGameStat.create({ data: { ...body.data, ...derived(body.data), teamCode, locked: true }, include }));
  } catch (err) {
    if (isUniqueError(err)) {
      res.status(409).json({ error: 'This player already has a line in this game.', fields: { playerCode: ['Already in this game.'] } });
      return;
    }
    if (isForeignKeyError(err)) {
      res.status(400).json({ error: 'Unknown person code.', fields: { playerCode: ['Unknown person code.'] } });
      return;
    }
    throw err;
  }
});

statLinesRouter.patch('/:gameCode/:playerCode', async (req, res) => {
  const key = keyParams.safeParse(req.params);
  const body = updateSchema.safeParse(req.body);
  if (!key.success || !body.success) {
    res.status(400).json(body.success ? { error: 'Invalid stat line.' } : formError(body.error));
    return;
  }
  const stored = await prisma.elgPlayerGameStat.findUnique({ where: { gameCode_playerCode: key.data }, select: shotSelect });
  if (!stored) {
    res.status(404).json({ error: 'Stat line not found.' });
    return;
  }
  // Check and derive from the line as it will be saved, not only from the fields in this request.
  const merged = { ...stored, ...body.data };
  const badShots = shotErrors(merged);
  if (badShots) {
    res.status(400).json({ error: 'Please check the form.', fields: badShots });
    return;
  }
  try {
    const line = await prisma.elgPlayerGameStat.update({
      where: { gameCode_playerCode: key.data },
      data: { ...body.data, ...derived(merged), locked: true },
      include,
    });
    res.json(line);
  } catch (err) {
    if (isNotFound(err)) {
      res.status(404).json({ error: 'Stat line not found.' });
      return;
    }
    throw err;
  }
});

statLinesRouter.post('/:gameCode/:playerCode/unlock', async (req, res) => {
  const key = keyParams.safeParse(req.params);
  const { count: updated } = key.success
    ? await prisma.elgPlayerGameStat.updateMany({ where: key.data, data: { locked: false } })
    : { count: 0 };
  if (!key.success || updated === 0) {
    res.status(404).json({ error: 'Stat line not found.' });
    return;
  }
  res.json(await prisma.elgPlayerGameStat.findUnique({ where: { gameCode_playerCode: key.data }, include }));
});

statLinesRouter.delete('/:gameCode/:playerCode', async (req, res) => {
  const key = keyParams.safeParse(req.params);
  if (!key.success) {
    res.status(404).json({ error: 'Stat line not found.' });
    return;
  }
  try {
    await prisma.elgPlayerGameStat.delete({ where: { gameCode_playerCode: key.data } });
    res.status(204).end();
  } catch (err) {
    if (isNotFound(err)) {
      res.status(404).json({ error: 'Stat line not found.' });
      return;
    }
    throw err;
  }
});
