import { Router } from 'express';
import { z } from 'zod';
import type { Prisma } from '../generated/prisma/client.js';
import { prisma } from '../db.js';
import { requireAdmin, requireAuth } from '../auth/middleware.js';
import {
  dateOnly,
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

export const gamesRouter = Router();
gamesRouter.use(requireAuth, requireAdmin);

const codeParam = z.string().trim().min(1).max(30);
const time = z.preprocess(
  (v) => (v === '' || v === null ? null : v),
  z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM.').nullable().optional(),
);

const gameFields = z.object({
  gameday: z.coerce.number().int().min(0).max(100),
  round: z.string().trim().min(1, 'Enter a round.').max(10),
  groupName: z.string().trim().min(1, 'Enter a group.').max(100),
  date: dateOnly,
  startTime: time,
  endTime: time,
  arenaCode: optionalText(20),
  arenaName: optionalText(),
  arenaCapacity: optionalInt(0, 200_000),
  homeTeam: z.string().trim().min(1).max(200),
  awayTeam: z.string().trim().min(1).max(200),
  homeTv: optionalText(10),
  awayTv: optionalText(10),
  confirmedDate: z.boolean(),
  confirmedTime: z.boolean(),
  played: z.boolean(),
  // From the v2 games list; the admin can correct them (the row then stays locked).
  tipOffAt: optionalDateTime,
  homeScore: optionalInt(0, 300),
  awayScore: optionalInt(0, 300),
  overtimes: z.coerce.number().int().min(0, 'Must be 0 or more.').max(10).optional(),
  // Points scored in overtime, included in the scores above. Standings leave them out (as euroleague.net does), and
  // the sync no longer fills them once the row is locked, so the admin must set them with a corrected OT score.
  homeOtPoints: z.coerce.number().int().min(0, 'Must be 0 or more.').max(200).optional(),
  awayOtPoints: z.coerce.number().int().min(0, 'Must be 0 or more.').max(200).optional(),
});
const createSchema = gameFields
  .extend({
    seasonCode,
    game: z.coerce.number().int().min(1).max(10_000),
    homeCode: z.string().trim().min(1, 'Choose the home team.').max(10),
    awayCode: z.string().trim().min(1, 'Choose the away team.').max(10),
  })
  .refine((g) => g.homeCode !== g.awayCode, { message: 'Home and away must differ.', path: ['awayCode'] });
const updateSchema = gameFields.partial();

const gameQuery = listQuery.extend({
  season: seasonCode.optional(),
  round: z.string().trim().max(10).optional(),
  team: z.string().trim().max(10).optional(),
  played: queryBool,
  locked: queryBool,
});

/** Final scores from the stored player lines: { [gameCode]: { home, away } }. */
async function scoresFor(gameCodes: string[]) {
  const sums = await prisma.elgPlayerGameStat.groupBy({
    by: ['gameCode', 'isHome'],
    where: { gameCode: { in: gameCodes } },
    _sum: { points: true },
    orderBy: { gameCode: 'asc' },
  });
  const scores: Record<string, { home: number | null; away: number | null }> = {};
  for (const row of sums) {
    const score = (scores[row.gameCode] ??= { home: null, away: null });
    score[row.isHome ? 'home' : 'away'] = row._sum.points ?? 0;
  }
  return scores;
}

gamesRouter.get('/', async (req, res) => {
  const q = gameQuery.safeParse(req.query);
  if (!q.success) {
    res.status(400).json({ error: 'Invalid filters.' });
    return;
  }
  const { search, season, round, team, played, locked, page, pageSize } = q.data;
  const where: Prisma.ElgGameWhereInput = {
    seasonCode: season,
    round,
    played,
    locked,
    AND: [
      ...(team ? [{ OR: [{ homeCode: team }, { awayCode: team }] }] : []),
      ...(search
        ? [
            {
              OR: [
                { gameCode: { contains: search, mode: 'insensitive' as const } },
                { homeTeam: { contains: search, mode: 'insensitive' as const } },
                { awayTeam: { contains: search, mode: 'insensitive' as const } },
              ],
            },
          ]
        : []),
    ],
  };
  const [total, games] = await prisma.$transaction([
    prisma.elgGame.count({ where }),
    prisma.elgGame.findMany({
      where,
      orderBy: [{ date: 'desc' }, { game: 'desc' }],
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
  ]);
  const scores = await scoresFor(games.map((g) => g.gameCode));
  const items = games.map((g) => ({ ...g, score: scores[g.gameCode] ?? null }));
  res.json({ items, ...pageInfo(total, page, pageSize) });
});

gamesRouter.get('/:code', async (req, res) => {
  const code = codeParam.safeParse(req.params.code);
  const game = code.success
    ? await prisma.elgGame.findUnique({
        where: { gameCode: code.data },
        include: {
          home: { select: { name: true } },
          away: { select: { name: true } },
          stats: {
            include: { player: { select: { name: true } } },
            orderBy: [{ isHome: 'desc' }, { startFive: 'desc' }, { timePlayed: 'desc' }],
          },
        },
      })
    : null;
  if (!game) {
    res.status(404).json({ error: 'Game not found.' });
    return;
  }
  const sum = (home: boolean) => game.stats.filter((s) => s.isHome === home).reduce((t, s) => t + s.points, 0);
  res.json({ ...game, score: game.stats.length ? { home: sum(true), away: sum(false) } : null });
});

gamesRouter.post('/', async (req, res) => {
  const body = createSchema.safeParse(req.body);
  if (!body.success) {
    res.status(400).json(formError(body.error));
    return;
  }
  const gameCode = `${body.data.seasonCode}_${body.data.game}`;
  try {
    res.status(201).json(await prisma.elgGame.create({ data: { ...body.data, gameCode, locked: true } }));
  } catch (err) {
    if (isUniqueError(err)) {
      res.status(409).json({ error: `Game ${gameCode} already exists.`, fields: { game: ['Already in use this season.'] } });
      return;
    }
    if (isForeignKeyError(err)) {
      res.status(400).json({ error: 'Unknown team code.', fields: { homeCode: ['Check the team codes.'] } });
      return;
    }
    throw err;
  }
});

gamesRouter.patch('/:code', async (req, res) => {
  const code = codeParam.safeParse(req.params.code);
  const body = updateSchema.safeParse(req.body);
  if (!code.success || !body.success) {
    res.status(400).json(body.success ? { error: 'Invalid game code.' } : formError(body.error));
    return;
  }
  try {
    res.json(await prisma.elgGame.update({ where: { gameCode: code.data }, data: { ...body.data, locked: true } }));
  } catch (err) {
    if (isNotFound(err)) {
      res.status(404).json({ error: 'Game not found.' });
      return;
    }
    throw err;
  }
});

gamesRouter.post('/:code/unlock', async (req, res) => {
  const code = codeParam.safeParse(req.params.code);
  const { count } = code.success
    ? await prisma.elgGame.updateMany({ where: { gameCode: code.data }, data: { locked: false } })
    : { count: 0 };
  if (!code.success || count === 0) {
    res.status(404).json({ error: 'Game not found.' });
    return;
  }
  res.json(await prisma.elgGame.findUnique({ where: { gameCode: code.data } }));
});

/** Deleting a game also deletes its stat lines (ON DELETE CASCADE). */
gamesRouter.delete('/:code', async (req, res) => {
  const code = codeParam.safeParse(req.params.code);
  if (!code.success) {
    res.status(404).json({ error: 'Game not found.' });
    return;
  }
  try {
    await prisma.elgGame.delete({ where: { gameCode: code.data } });
    res.status(204).end();
  } catch (err) {
    if (isNotFound(err)) {
      res.status(404).json({ error: 'Game not found.' });
      return;
    }
    throw err;
  }
});
