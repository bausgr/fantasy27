import { Router } from 'express';
import { z } from 'zod';
import { requireAdmin, requireAuth } from '../auth/middleware.js';
import { prisma } from '../db.js';
import type { Prisma } from '../generated/prisma/client.js';
import { invalidate, invalidateOnWrite } from '../lib/cache.js';
import { Conflict, NotFound, parseOrThrow, Validation } from '../lib/errors.js';
import { dateOnly, idParam, isForeignKeyError, isNotFound, isUniqueError, optionalDateTime, requiredInt, seasonCode } from '../lib/http.js';
import { clearEngineCaches } from '../engine/sql.js';
import { startJob } from '../jobs/runner.js';
import { buildRoundsAndTurns } from './builders.js';
import { buildBody, defaultSeason, requiredId, roundStatus, turnStatus } from './fields.js';
import { DEFAULT_COMPETITION } from './rules.js';
import { loadSimView, notDuringSimulation, shownLock, shownTipOff, type SimPoint, type SimView } from './sim-view.js';

/**
 * View-only during a season simulation (Chris, 2026-12-25): the page shows the real times, but the stored ones are
 * moved. A real lock time saved now would lock its Turn at once, and the end of the simulation puts the originals back.
 */
const viewOnlyInSimulation = notDuringSimulation('Rounds and Turns can be changed');

/** /api/rounds: Rounds (matchdays) with their Turns (game days) and games. */
export const roundsRouter = Router();
roundsRouter.use(requireAuth, requireAdmin, viewOnlyInSimulation, invalidateOnWrite('public:'), invalidateOnWrite('market:'));

/** /api/turns: Turns, and moving a game to another Turn. */
export const turnsRouter = Router();
turnsRouter.use(requireAuth, requireAdmin, viewOnlyInSimulation, invalidateOnWrite('public:'), invalidateOnWrite('market:'));

const roundQuery = z.object({ season: seasonCode.optional() });

// In tip-off order (Postgres sorts games without a tip-off last), then by code.
// Typed separately: `as const` below would make the array readonly, which Prisma's types reject.
const turnGameOrder: Prisma.TurnGameOrderByWithRelationInput[] = [{ game: { tipOffAt: 'asc' } }, { gameCode: 'asc' }];

const turnInclude = {
  games: {
    select: {
      gameCode: true,
      locked: true,
      outcome: true,
      game: { select: { homeCode: true, awayCode: true, tipOffAt: true, played: true, date: true, confirmedTime: true } },
    },
    orderBy: turnGameOrder,
  },
} as const;

const roundInclude = { turns: { include: turnInclude, orderBy: { number: 'asc' } } } as const;

/** Whole season (≈ 40 rounds): no paging. Also lists the season's games that sit in no Turn. */
roundsRouter.get('/', async (req, res) => {
  const { season = defaultSeason() } = parseOrThrow(roundQuery, req.query, 'Invalid filters.');
  res.json(await roundsData(season));
});

/**
 * The season's Rounds. During a season simulation of that season: the real lock times and tip-offs, and a game counts
 * as played only once the simulation has reached it (src/game/sim-view.ts).
 */
export async function roundsData(season: string) {
  const settings = await prisma.gameSettings.findUnique({
    where: { competition: DEFAULT_COMPETITION },
    select: { seasonCode: true, currentRound: { select: { name: true } }, currentTurn: { select: { number: true } } },
  });
  const sim: SimView = settings?.seasonCode === season ? await loadSimView(season) : { active: false, hidden: [] };
  const [items, unassigned] = await Promise.all([
    prisma.round.findMany({
      where: { competition: DEFAULT_COMPETITION, seasonCode: season },
      include: roundInclude,
      orderBy: { number: 'asc' },
    }),
    prisma.elgGame.findMany({
      where: { seasonCode: season, turnGame: null },
      select: { gameCode: true, gameday: true, homeCode: true, awayCode: true, tipOffAt: true, date: true },
      orderBy: [{ gameday: 'asc' }, { game: 'asc' }],
    }),
  ]);
  if (!sim.active) return { season, items, unassigned, simulation: null };

  const hidden = new Set(sim.hidden);
  const simulation: SimPoint = { round: settings?.currentRound?.name ?? null, turn: settings?.currentTurn?.number ?? null };
  return {
    season,
    items: items.map((round) => ({
      ...round,
      turns: round.turns.map((turn) => ({
        ...turn,
        lockAt: shownLock(turn, sim),
        games: turn.games
          .map((row) => ({ ...row, game: { ...row.game, tipOffAt: shownTipOff({ gameCode: row.gameCode, tipOffAt: row.game.tipOffAt }, sim), played: row.game.played && !hidden.has(row.gameCode) } }))
          .sort((a, b) => (a.game.tipOffAt?.getTime() ?? Infinity) - (b.game.tipOffAt?.getTime() ?? Infinity) || a.gameCode.localeCompare(b.gameCode)),
      })),
    })),
    unassigned: unassigned.map((game) => ({ ...game, tipOffAt: shownTipOff(game, sim) })),
    simulation,
  };
}

roundsRouter.get('/:id', async (req, res) => {
  const id = idParam.safeParse(req.params.id);
  const round = id.success ? await prisma.round.findUnique({ where: { id: id.data }, include: roundInclude }) : null;
  if (!round) throw new NotFound('Round not found.');
  res.json(round);
});

// No defaults here: in Zod 4, .partial() keeps defaults, which would overwrite fields on PATCH.
const roundFields = z.object({
  name: z.string().trim().min(1, 'Enter a name.').max(60),
  phase: z.enum(['RS', 'PI', 'PO', 'FF'], { error: 'Choose a phase.' }),
  unlimitedTrades: z.boolean(),
  status: roundStatus,
});
const roundCreate = roundFields.extend({
  seasonCode,
  number: requiredInt(1, 200),
  unlimitedTrades: z.boolean().default(false),
  status: roundStatus.default('UPCOMING'),
});
const roundUpdate = roundFields.partial();

const completedAt = (status: string | undefined) =>
  status === undefined ? {} : { completedAt: status === 'COMPLETED' ? new Date() : null };

roundsRouter.post('/', async (req, res) => {
  const body = parseOrThrow(roundCreate, req.body);
  try {
    const round = await prisma.round.create({
      data: { ...body, competition: DEFAULT_COMPETITION, ...completedAt(body.status), locked: true },
      include: roundInclude,
    });
    res.status(201).json(round);
  } catch (err) {
    if (isUniqueError(err)) throw new Validation({ number: ['This season already has a Round with this number.'] });
    throw err;
  }
});

roundsRouter.patch('/:id', async (req, res) => {
  const id = idParam.safeParse(req.params.id);
  if (!id.success) throw new NotFound('Round not found.');
  const body = parseOrThrow(roundUpdate, req.body);
  try {
    const round = await prisma.round.update({
      where: { id: id.data },
      data: { ...body, ...completedAt(body.status), locked: true },
      include: roundInclude,
    });
    res.json(round);
  } catch (err) {
    if (isNotFound(err)) throw new NotFound('Round not found.');
    throw err;
  }
});

roundsRouter.post('/:id/unlock', async (req, res) => {
  const id = idParam.safeParse(req.params.id);
  const { count } = id.success ? await prisma.round.updateMany({ where: { id: id.data }, data: { locked: false } }) : { count: 0 };
  if (!id.success || count === 0) throw new NotFound('Round not found.');
  res.json(await prisma.round.findUnique({ where: { id: id.data }, include: roundInclude }));
});

/** A Round, Turn or game that has scores (Phase 6) can't be deleted: the rankings and statistics depend on it. */
const SCORED = 'This has scores, rankings or statistics already, so it can\'t be deleted.';

/** Deleting a Round deletes its Turns and their game assignments (the games themselves stay). */
roundsRouter.delete('/:id', async (req, res) => {
  const id = idParam.safeParse(req.params.id);
  if (!id.success) throw new NotFound('Round not found.');
  if ((await prisma.league.count({ where: { firstRoundId: id.data } })) > 0) throw new Conflict('A league starts in this Round, so it can\'t be deleted.');
  try {
    await prisma.round.delete({ where: { id: id.data } });
  } catch (err) {
    if (isNotFound(err)) throw new NotFound('Round not found.');
    if (isForeignKeyError(err)) throw new Conflict(SCORED);
    throw err;
  }
  res.status(204).end();
});

/** Starts the "Build Rounds and Turns" job; answers 202 with the job to poll. */
roundsRouter.post('/build', async (req, res) => {
  const { season } = parseOrThrow(buildBody, req.body);
  const job = await startJob(prisma, 'build-rounds', req.user?.id, async (report) => {
    const result = await buildRoundsAndTurns(prisma, season, report);
    // Lock times and the current Turn may have changed: the settings and game state too, not only the market.
    await clearEngineCaches();
    return { season, ...result };
  });
  res.status(202).json(job);
});

// ---------------------------------------------------------------------------
// Turns
// ---------------------------------------------------------------------------

const turnFields = z.object({
  number: requiredInt(1, 20),
  gameDate: dateOnly,
  lockAt: optionalDateTime,
  status: turnStatus,
});
const turnCreate = turnFields.extend({ roundId: requiredId, status: turnStatus.default('UPCOMING') });
const turnUpdate = turnFields.partial();

turnsRouter.get('/:id', async (req, res) => {
  const id = idParam.safeParse(req.params.id);
  const turn = id.success ? await prisma.turn.findUnique({ where: { id: id.data }, include: turnInclude }) : null;
  if (!turn) throw new NotFound('Turn not found.');
  res.json(turn);
});

turnsRouter.post('/', async (req, res) => {
  const body = parseOrThrow(turnCreate, req.body);
  const round = await prisma.round.findUnique({ where: { id: body.roundId }, select: { competition: true } });
  if (!round) throw new Validation({ roundId: ['This Round does not exist.'] });
  try {
    const turn = await prisma.turn.create({
      data: { ...body, competition: round.competition, ...completedAt(body.status), locked: true },
      include: turnInclude,
    });
    res.status(201).json(turn);
  } catch (err) {
    if (isUniqueError(err)) throw new Validation({ number: ['This Round already has a Turn with this number.'] });
    throw err;
  }
});

turnsRouter.patch('/:id', async (req, res) => {
  const id = idParam.safeParse(req.params.id);
  if (!id.success) throw new NotFound('Turn not found.');
  const body = parseOrThrow(turnUpdate, req.body);
  try {
    const turn = await prisma.turn.update({
      where: { id: id.data },
      data: { ...body, ...completedAt(body.status), locked: true },
      include: turnInclude,
    });
    res.json(turn);
  } catch (err) {
    if (isNotFound(err)) throw new NotFound('Turn not found.');
    if (isUniqueError(err)) throw new Validation({ number: ['This Round already has a Turn with this number.'] });
    throw err;
  }
});

turnsRouter.post('/:id/unlock', async (req, res) => {
  const id = idParam.safeParse(req.params.id);
  const { count } = id.success ? await prisma.turn.updateMany({ where: { id: id.data }, data: { locked: false } }) : { count: 0 };
  if (!id.success || count === 0) throw new NotFound('Turn not found.');
  res.json(await prisma.turn.findUnique({ where: { id: id.data }, include: turnInclude }));
});

/** A Turn that still holds games can't be deleted: move its games first. */
turnsRouter.delete('/:id', async (req, res) => {
  const id = idParam.safeParse(req.params.id);
  if (!id.success) throw new NotFound('Turn not found.');
  const turn = await prisma.turn.findUnique({ where: { id: id.data }, select: { _count: { select: { games: true } } } });
  if (!turn) throw new NotFound('Turn not found.');
  if (turn._count.games > 0) throw new Conflict('This Turn still has games. Move them to another Turn first.');
  try {
    await prisma.turn.delete({ where: { id: id.data } });
  } catch (err) {
    if (isForeignKeyError(err)) throw new Conflict(SCORED);
    throw err;
  }
  res.status(204).end();
});

const gameCodeParam = z.string().trim().min(1).max(30);

/**
 * Moves a game to this Turn (e.g. a postponed game). The assignment is locked, so the Build job keeps it.
 * The game must be in the same season as the Turn's Round. Never into or out of a completed Turn: its scores,
 * statistics and prices were computed from its games.
 */
turnsRouter.put('/:id/games/:gameCode', async (req, res) => {
  const id = idParam.safeParse(req.params.id);
  const gameCode = gameCodeParam.safeParse(req.params.gameCode);
  if (!id.success || !gameCode.success) throw new NotFound('Turn or game not found.');
  const [turn, game, current] = await Promise.all([
    prisma.turn.findUnique({ where: { id: id.data }, select: { id: true, competition: true, status: true, round: { select: { seasonCode: true } } } }),
    prisma.elgGame.findUnique({ where: { gameCode: gameCode.data }, select: { seasonCode: true } }),
    prisma.turnGame.findUnique({ where: { gameCode: gameCode.data }, select: { turn: { select: { status: true } } } }),
  ]);
  if (!turn) throw new NotFound('Turn not found.');
  if (!game) throw new NotFound('Game not found.');
  if (game.seasonCode !== turn.round.seasonCode) throw new Validation({ turnId: ['Choose a Turn of the game’s season.'] });
  if (current?.turn.status === 'COMPLETED') throw new Conflict('This game\'s Turn is completed: the game can\'t move any more.');
  if (turn.status === 'COMPLETED') throw new Conflict('This Turn is completed: no game can be added to it.');
  await prisma.turnGame.upsert({
    where: { gameCode: gameCode.data },
    create: { gameCode: gameCode.data, turnId: turn.id, competition: turn.competition, locked: true },
    update: { turnId: turn.id, locked: true },
  });
  await invalidate('live:');
  res.json(await prisma.turn.findUnique({ where: { id: turn.id }, include: turnInclude }));
});

/** Hands a moved game back to the Build job (it may move it to its date's Turn on the next build). */
turnsRouter.post('/games/:gameCode/unlock', async (req, res) => {
  const gameCode = gameCodeParam.safeParse(req.params.gameCode);
  const { count } = gameCode.success
    ? await prisma.turnGame.updateMany({ where: { gameCode: gameCode.data }, data: { locked: false } })
    : { count: 0 };
  if (count === 0) throw new NotFound('This game is in no Turn.');
  res.json({ gameCode: gameCode.data, locked: false });
});

const outcomeBody = z.object({ outcome: z.enum(['PLAYED', 'POSTPONED', 'CANCELLED']) });

/**
 * How a game counts (Phase 6): Played (default), Postponed or Cancelled. Postponed and cancelled games are skipped
 * by the live poller and the price changes; completion gives both clubs' players and coaches their season average
 * (the captain isn't doubled on a postponed game, keeps the double on a cancelled one). Locks the assignment.
 * Not after the game's Turn is completed: its scores are final.
 */
turnsRouter.patch('/games/:gameCode', async (req, res) => {
  const gameCode = gameCodeParam.safeParse(req.params.gameCode);
  if (!gameCode.success) throw new NotFound('This game is in no Turn.');
  const { outcome } = parseOrThrow(outcomeBody, req.body);
  const row = await prisma.turnGame.findUnique({ where: { gameCode: gameCode.data }, select: { turn: { select: { status: true } } } });
  if (!row) throw new NotFound('This game is in no Turn.');
  if (row.turn.status === 'COMPLETED') throw new Conflict('This game\'s Turn is completed: its outcome can\'t change.');
  const updated = await prisma.turnGame.update({ where: { gameCode: gameCode.data }, data: { outcome, locked: true }, select: { gameCode: true, outcome: true, locked: true } });
  await invalidate('live:');
  res.json(updated);
});
