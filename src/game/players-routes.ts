import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import { requireAdmin, requireAuth } from '../auth/middleware.js';
import { prisma } from '../db.js';
import type { Player, Prisma } from '../generated/prisma/client.js';
import { invalidate, invalidateOnWrite } from '../lib/cache.js';
import { Conflict, NotFound, parseOrThrow, Validation } from '../lib/errors.js';
import { idParam, isForeignKeyError, isNotFound, isUniqueError, listQuery, pageInfo, queryBool, seasonCode } from '../lib/http.js';
import { startJob } from '../jobs/runner.js';
import { buildGamePlayers } from './builders.js';
import { matchInitialValues, MAX_CSV_LENGTH, parseInitialValues } from './csv.js';
import {
  availabilityStatus,
  buildBody,
  defaultSeason,
  gamePosition,
  num,
  optionalDecimal41,
  playerCode,
  teamCode,
} from './fields.js';
import { AVAILABILITY_LABEL, AVAILABILITY_VALUE, DEFAULT_COMPETITION } from './rules.js';

/** /api/game-players: the game's players (price, position, availability) per season. */
export const gamePlayersRouter = Router();
gamePlayersRouter.use(requireAuth, requireAdmin, invalidateOnWrite('market:'), afterWrite(syncSlotPrices));

/** Runs `task` once a successful write has been answered (errors are logged, never sent). */
function afterWrite(task: () => Promise<unknown>): RequestHandler {
  return (req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.on('finish', () => {
        if (res.statusCode < 400) task().catch((err: unknown) => console.error('Slot price sync failed:', (err as Error).message));
      });
    }
    next();
  };
}

/**
 * Keeps userteam_slots.price equal to the player's current price (Chris, 2026-12-11). One statement with no
 * input, run after any admin write to game players (price edit, CSV import, build).
 */
export async function syncSlotPrices(): Promise<number> {
  return prisma.$executeRaw`
    UPDATE "userteam_slots" AS s SET "price" = p."price"
    FROM "players" AS p
    WHERE s."player_id" = p."id" AND p."price" IS NOT NULL AND s."price" <> p."price"`;
}

const include = {
  elgPlayer: { select: { name: true } },
  team: { select: { name: true } },
} as const;

type PlayerRow = Player & { elgPlayer: { name: string }; team: { name: string } };

/** Money as numbers; the availability bar value and label derived from the status (never stored). */
function toDto(row: PlayerRow) {
  return {
    ...row,
    initialValue: num(row.initialValue),
    price: num(row.price),
    name: row.elgPlayer.name,
    teamName: row.team.name,
    availability: { value: AVAILABILITY_VALUE[row.availabilityStatus], label: AVAILABILITY_LABEL[row.availabilityStatus] },
  };
}

const SORTS = {
  name: [{ elgPlayer: { name: 'asc' } }],
  team: [{ teamCode: 'asc' }, { elgPlayer: { name: 'asc' } }],
  price_desc: [{ price: { sort: 'desc', nulls: 'last' } }, { elgPlayer: { name: 'asc' } }],
  price_asc: [{ price: { sort: 'asc', nulls: 'last' } }, { elgPlayer: { name: 'asc' } }],
  availability: [{ availabilityStatus: 'asc' }, { elgPlayer: { name: 'asc' } }],
} satisfies Record<string, Prisma.PlayerOrderByWithRelationInput[]>;

const playersQuery = listQuery.extend({
  season: seasonCode.optional(),
  team: z.string().trim().toUpperCase().max(5).optional().transform((v) => v || undefined),
  position: gamePosition.optional(),
  availability: availabilityStatus.optional(),
  active: queryBool,
  locked: queryBool,
  noPrice: queryBool,
  sort: z.enum(Object.keys(SORTS) as [keyof typeof SORTS, ...(keyof typeof SORTS)[]]).default('name'),
});

gamePlayersRouter.get('/', async (req, res) => {
  const q = parseOrThrow(playersQuery, req.query, 'Invalid filters.');
  const where: Prisma.PlayerWhereInput = {
    competition: DEFAULT_COMPETITION,
    seasonCode: q.season ?? defaultSeason(),
    teamCode: q.team,
    position: q.position,
    availabilityStatus: q.availability,
    active: q.active,
    locked: q.locked,
    ...(q.noPrice && { price: null }),
    ...(q.search && {
      OR: [
        { playerCode: { contains: q.search, mode: 'insensitive' } },
        { elgPlayer: { name: { contains: q.search, mode: 'insensitive' } } },
      ],
    }),
  };
  const [total, rows] = await prisma.$transaction([
    prisma.player.count({ where }),
    prisma.player.findMany({
      where,
      include,
      orderBy: SORTS[q.sort],
      skip: (q.page - 1) * q.pageSize,
      take: q.pageSize,
    }),
  ]);
  res.json({ items: rows.map(toDto), ...pageInfo(total, q.page, q.pageSize) });
});

gamePlayersRouter.get('/:id', async (req, res) => {
  const id = idParam.safeParse(req.params.id);
  const row = id.success ? await prisma.player.findUnique({ where: { id: id.data }, include }) : null;
  if (!row) throw new NotFound('Game player not found.');
  res.json(toDto(row));
});

// No defaults here: in Zod 4, .partial() keeps defaults, which would overwrite fields on PATCH.
const playerFields = z.object({
  teamCode,
  position: gamePosition,
  initialValue: optionalDecimal41(0.1, 99.9),
  price: optionalDecimal41(0.1, 99.9),
  availabilityStatus,
  active: z.boolean(),
});
const playerCreate = playerFields.extend({
  seasonCode,
  playerCode,
  availabilityStatus: availabilityStatus.default('READY'),
  active: z.boolean().default(true),
});
const playerUpdate = playerFields.partial();

function linkError(err: unknown): never {
  if (isForeignKeyError(err)) throw new Validation({ playerCode: ['Check the player and team codes.'], teamCode: ['Check the team code.'] });
  throw err;
}

gamePlayersRouter.post('/', async (req, res) => {
  const body = parseOrThrow(playerCreate, req.body);
  try {
    const row = await prisma.player.create({
      data: { ...body, competition: DEFAULT_COMPETITION, availabilityUpdatedAt: new Date(), locked: true },
      include,
    });
    res.status(201).json(toDto(row));
  } catch (err) {
    if (isUniqueError(err)) throw new Validation({ playerCode: ['This player is already in the game this season.'] });
    linkError(err);
  }
});

gamePlayersRouter.patch('/:id', async (req, res) => {
  const id = idParam.safeParse(req.params.id);
  if (!id.success) throw new NotFound('Game player not found.');
  const body = parseOrThrow(playerUpdate, req.body);
  const stored = await prisma.player.findUnique({ where: { id: id.data }, select: { availabilityStatus: true } });
  if (!stored) throw new NotFound('Game player not found.');
  const availabilityChanged = body.availabilityStatus !== undefined && body.availabilityStatus !== stored.availabilityStatus;
  try {
    const row = await prisma.player.update({
      where: { id: id.data },
      data: { ...body, ...(availabilityChanged && { availabilityUpdatedAt: new Date() }), locked: true },
      include,
    });
    res.json(toDto(row));
  } catch (err) {
    if (isNotFound(err)) throw new NotFound('Game player not found.');
    linkError(err);
  }
});

gamePlayersRouter.post('/:id/unlock', async (req, res) => {
  const id = idParam.safeParse(req.params.id);
  const { count } = id.success ? await prisma.player.updateMany({ where: { id: id.data }, data: { locked: false } }) : { count: 0 };
  if (!id.success || count === 0) throw new NotFound('Game player not found.');
  res.json(toDto((await prisma.player.findUnique({ where: { id: id.data }, include }))!));
});

gamePlayersRouter.delete('/:id', async (req, res) => {
  const id = idParam.safeParse(req.params.id);
  if (!id.success) throw new NotFound('Game player not found.');
  try {
    await prisma.player.delete({ where: { id: id.data } });
  } catch (err) {
    if (isNotFound(err)) throw new NotFound('Game player not found.');
    if (isForeignKeyError(err)) throw new Conflict('This player is in players\' teams. Set him inactive instead.');
    throw err;
  }
  res.status(204).end();
});

/** Starts the "Build game players" job; answers 202 with the job to poll. */
gamePlayersRouter.post('/build', async (req, res) => {
  const { season } = parseOrThrow(buildBody, req.body);
  const job = await startJob(prisma, 'build-game-players', req.user?.id, async (report) => {
    const result = await buildGamePlayers(prisma, season, report);
    await syncSlotPrices();
    await invalidate('market:');
    return { season, ...result, missingPosition: result.missingPosition.map((m) => ({ ...m })) };
  });
  res.status(202).json(job);
});

const importBody = z.object({
  season: seasonCode,
  csv: z.string().min(1, 'Paste the CSV.').max(MAX_CSV_LENGTH, 'The CSV is too long (max 60,000 characters).'),
  /** false (default) = preview only; true = save the matched values. */
  confirm: z.boolean().default(false),
});

/**
 * Initial values import. Without `confirm` it answers a preview (matched rows with old → new value, unmatched rows);
 * with `confirm: true` it saves the matched values. A player with no price yet also gets the value as price.
 */
gamePlayersRouter.post('/import-values', async (req, res) => {
  const body = parseOrThrow(importBody, req.body);
  let parsed: ReturnType<typeof parseInitialValues>;
  try {
    parsed = parseInitialValues(body.csv);
  } catch (err) {
    throw new Validation({ csv: [(err as Error).message] });
  }
  const candidates = await prisma.player.findMany({
    where: { competition: DEFAULT_COMPETITION, seasonCode: body.season },
    select: { id: true, playerCode: true, teamCode: true, initialValue: true, price: true, elgPlayer: { select: { name: true } } },
  });
  const preview = matchInitialValues(
    parsed,
    candidates.map((c) => ({ id: c.id, playerCode: c.playerCode, teamCode: c.teamCode, name: c.elgPlayer.name, initialValue: num(c.initialValue) })),
  );
  if (!body.confirm) {
    res.json({ ...preview, saved: 0 });
    return;
  }
  const withoutPrice = new Set(candidates.filter((c) => c.price === null).map((c) => c.id));
  const updates = preview.matched
    .filter((m) => m.changed || withoutPrice.has(m.playerId))
    .map((m) =>
      prisma.player.update({
        where: { id: m.playerId },
        data: { initialValue: m.next, ...(withoutPrice.has(m.playerId) && { price: m.next }) },
      }),
    );
  if (updates.length > 0) await prisma.$transaction(updates);
  res.json({ ...preview, saved: updates.length });
});
