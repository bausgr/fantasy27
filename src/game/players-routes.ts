import { Router } from 'express';
import { z } from 'zod';
import { requireAdmin, requireAuth } from '../auth/middleware.js';
import { prisma } from '../db.js';
import type { Player, Prisma } from '../generated/prisma/client.js';
import { invalidate, invalidateOnWrite } from '../lib/cache.js';
import { Conflict, NotFound, parseOrThrow, Validation } from '../lib/errors.js';
import { idParam, isForeignKeyError, isNotFound, isUniqueError, listQuery, pageInfo, queryBool, seasonCode } from '../lib/http.js';
import { simulationRunning, startJob } from '../jobs/runner.js';
import { effectiveStatus } from '../engine/status.js';
import { seasonClubs } from '../engine/sync-routes.js';
import { engineApi } from '../engine/ticker.js';
import { scratchExists } from '../sim/liveness.js';
import { savedStateExists } from '../sim/world.js';
import { buildGamePlayers, checkNewPlayers, roundSquadChanges } from './builders.js';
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
import { refreshPopularity } from './popularity.js';
import { AVAILABILITY_LABEL, AVAILABILITY_VALUE, DEFAULT_COMPETITION } from './rules.js';
import { loadGameSettings } from './settings-routes.js';
import { assertNoSimulation, inSimulation, loadAdminSim } from './sim-view.js';

/** /api/game-players: the game's players (price, position, availability) per season. */
export const gamePlayersRouter = Router();
gamePlayersRouter.use(requireAuth, requireAdmin, invalidateOnWrite('market:'));

const include = {
  elgPlayer: { select: { name: true } },
  team: { select: { name: true } },
  addedRound: { select: { number: true } },
} as const;

type PlayerRow = Player & { elgPlayer: { name: string }; team: { name: string }; addedRound: { number: number } | null };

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
  const season = q.season ?? defaultSeason();
  const sim = await loadAdminSim(season);
  const where: Prisma.PlayerWhereInput = {
    competition: DEFAULT_COMPETITION,
    seasonCode: season,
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
  res.json({ items: rows.map(toDto), ...pageInfo(total, q.page, q.pageSize), simulation: sim.point });
});

/** When the players' popularity was last counted (every hour and after each lock); null: never. */
gamePlayersRouter.get('/popularity', async (_req, res) => {
  const settings = await prisma.gameSettings.findUnique({ where: { competition: DEFAULT_COMPETITION }, select: { popularityAt: true } });
  res.json({ updatedAt: settings?.popularityAt?.toISOString() ?? null });
});

/** Refresh now: counts it at once and answers when it's done (under a second). */
gamePlayersRouter.post('/popularity', async (_req, res) => {
  const done = await refreshPopularity(prisma, { force: true });
  if (!done) throw new Conflict('The popularity is being counted right now. Try again in a moment.');
  res.json({ updatedAt: done.at.toISOString(), changed: done.changed });
});

/** The Round the simulation stands at (the Missing prices page follows it); null when there is no simulation. */
gamePlayersRouter.get('/simulated-round', async (_req, res) => {
  const round = (await inSimulation()) ? ((await loadGameSettings()).currentRound?.number ?? null) : null;
  res.json({ round });
});

/**
 * "Check for new players" during a simulation: who joined, left or changed club since the Round before, from the stored
 * roster dates. Reads only: the EuroLeague has today's rosters, and the simulation has already put the squads in place.
 */
gamePlayersRouter.get('/simulated-round/changes', async (_req, res) => {
  if (!(await inSimulation())) throw new Conflict('The season simulation has ended. Reload the page to check with the EuroLeague.');
  if (await simulationRunning(prisma)) throw new Conflict('The season simulation is making a move. Check again when it has finished.');
  const { status, currentTurn, currentRound, seasonCode: season } = await loadGameSettings();
  if (!currentRound || effectiveStatus({ status, currentTurn }) !== 'TRADES_OPEN') {
    throw new Conflict('You can check for new players only during Trades open, between Rounds.');
  }
  const changes = await roundSquadChanges(prisma, season, currentRound.number, true);
  if (!changes) throw new Conflict("This Round or the one before has no lock time, so their squads can't be compared.");
  res.json({ round: currentRound.number, changes });
});

const squadChangesQuery = z.object({ season: seasonCode.optional(), round: z.coerce.number().int().min(1).max(99).optional() });

/**
 * One Round's squad changes (Missing prices, "EuroLeague team changes"): who joined, left or changed club since the Round before.
 * `latest` is the newest Round on offer: the current one (the simulated one during a simulation), or another season's
 * last started Round. `changes` is null when one of the two Rounds has no lock time.
 */
gamePlayersRouter.get('/squad-changes', async (req, res) => {
  const q = parseOrThrow(squadChangesQuery, req.query, 'Invalid Round.');
  const settings = await loadGameSettings();
  const season = q.season ?? settings.seasonCode;
  const gameSeason = season === settings.seasonCode;
  let latest = gameSeason ? (settings.currentRound?.number ?? null) : null;
  if (latest === null) {
    const started = await prisma.round.findFirst({
      where: { competition: DEFAULT_COMPETITION, seasonCode: season, turns: { some: { lockAt: { lte: new Date() } } } },
      orderBy: { number: 'desc' },
      select: { number: true },
    });
    latest = started?.number ?? null;
  }
  if (latest === null) {
    res.json({ round: null, latest, changes: null });
    return;
  }
  const round = q.round ?? latest;
  if (round > latest) throw new NotFound(`The game hasn't reached Round ${round} yet.`);
  const saved = gameSeason && (await inSimulation()) && (await savedStateExists(prisma));
  res.json({ round, latest, changes: await roundSquadChanges(prisma, season, round, saved) });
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
  // As on PATCH: a status picked by hand sticks. Ready is the default, so it stays with the injury scraper.
  const data = {
    ...body,
    ...(body.availabilityStatus !== 'READY' && { availabilitySource: 'ADMIN' as const }),
    competition: DEFAULT_COMPETITION,
    availabilityUpdatedAt: new Date(),
    locked: true,
  };
  try {
    const row = await prisma.player.create({
      data,
      include,
    });
    res.status(201).json(toDto(row));
  } catch (err) {
    if (isUniqueError(err)) throw new Validation({ playerCode: ['This player is already in the game this season.'] });
    linkError(err);
  }
});

/** `?ifNoPrice=true` (the Missing prices page): save only while the player still has no price. */
const patchQuery = z.object({ ifNoPrice: queryBool });

gamePlayersRouter.patch('/:id', async (req, res) => {
  const id = idParam.safeParse(req.params.id);
  if (!id.success) throw new NotFound('Game player not found.');
  const body = parseOrThrow(playerUpdate, req.body);
  const { ifNoPrice } = parseOrThrow(patchQuery, req.query, 'Invalid options.');
  const stored = await prisma.player.findUnique({ where: { id: id.data }, select: { availabilityStatus: true } });
  if (!stored) throw new NotFound('Game player not found.');
  const availabilityChanged = body.availabilityStatus !== undefined && body.availabilityStatus !== stored.availabilityStatus;
  // A status set by hand sticks: the injury scraper leaves ADMIN players alone until they are handed back.
  // A price given during a simulation doesn't lock the row: the player may have left his club since, and a locked,
  // inactive player is kept out of the next simulation (applyRoundSquads).
  const onlyPrice = Object.keys(body).every((key) => key === 'price' || key === 'initialValue');
  const keepUnlocked = ifNoPrice && onlyPrice && (await inSimulation());
  const data = {
    ...body,
    ...(availabilityChanged && { availabilityUpdatedAt: new Date(), availabilitySource: 'ADMIN' as const }),
    ...(!keepUnlocked && { locked: true }),
  };
  try {
    if (ifNoPrice) {
      // One conditional write, so a price set meanwhile (another admin, a stale list, the import) is never overwritten.
      const { count } = await prisma.player.updateMany({ where: { id: id.data, price: null }, data });
      if (count === 0) {
        const exists = await prisma.player.count({ where: { id: id.data } });
        if (!exists) throw new NotFound('Game player not found.');
        throw new Conflict('This player already has a price. Reload the list.');
      }
      res.json(toDto((await prisma.player.findUnique({ where: { id: id.data }, include }))!));
      return;
    }
    const row = await prisma.player.update({ where: { id: id.data }, data, include });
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
  // It would put today's squads over the simulated Round's.
  await assertNoSimulation('Game players can be built');
  const job = await startJob(prisma, 'build-game-players', req.user?.id, async (report) => {
    // Players the build adds while a Round of this season is current are that Round's new players.
    const settings = await loadGameSettings();
    const addedRoundId = settings.seasonCode === season ? (settings.currentRound?.id ?? null) : null;
    const result = await buildGamePlayers(prisma, season, report, DEFAULT_COMPETITION, addedRoundId);
    await invalidate('market:');
    return { season, ...result, missingPosition: result.missingPosition.map((m) => ({ ...m })) };
  });
  res.status(202).json(job);
});

/**
 * Only between Rounds (Trades open): a club change in the middle of a Round could score a player for two clubs. Never
 * during a season simulation, which changes clubs and coaches for its own time. Reads the database, not the cache.
 */
async function assertCanCheckPlayers(): Promise<void> {
  if ((await simulationRunning(prisma)) || (await scratchExists(prisma))) {
    throw new Conflict('A season simulation is running or paused. Check for new players once it has ended.');
  }
  const settings = await prisma.gameSettings.findUnique({
    where: { competition: DEFAULT_COMPETITION },
    select: { status: true, currentTurn: { select: { lockAt: true } } },
  });
  if (settings && effectiveStatus(settings) !== 'TRADES_OPEN') {
    throw new Conflict('You can check for new players only during Trades open, between Rounds.');
  }
}

/** Starts the "Check for new players" job (the game's season); answers 202 with the job to poll. */
gamePlayersRouter.post('/check-new', async (req, res) => {
  await assertCanCheckPlayers();
  const job = await startJob(prisma, 'check-new-players', req.user?.id, async (report) => {
    const { seasonCode: season, currentRound } = await loadGameSettings();
    try {
      const result = await checkNewPlayers(prisma, engineApi(), season, await seasonClubs(season), report, assertCanCheckPlayers, currentRound?.id ?? null);
      return JSON.parse(JSON.stringify({ season, ...result })) as Prisma.InputJsonObject;
    } finally {
      await Promise.all(['public:', 'market:', 'live:'].map((prefix) => invalidate(prefix)));
    }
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
    select: { id: true, playerCode: true, teamCode: true, initialValue: true, price: true, elgPlayer: { select: { name: true } }, team: { select: { tvCode: true } } },
  });
  const preview = matchInitialValues(
    parsed,
    candidates.map((c) => ({ id: c.id, playerCode: c.playerCode, teamCode: c.teamCode, teamTag: c.team.tvCode ?? undefined, name: c.elgPlayer.name, initialValue: num(c.initialValue) })),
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
