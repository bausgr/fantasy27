import { Router } from 'express';
import { z } from 'zod';
import { requireAdmin, requireAuth } from '../auth/middleware.js';
import { prisma } from '../db.js';
import type { GameSettings, Round, Turn } from '../generated/prisma/client.js';
import { cached, invalidate } from '../lib/cache.js';
import { parseOrThrow, Validation } from '../lib/errors.js';
import { isForeignKeyError, optionalHttpUrl, optionalText, requiredInt, seasonCode } from '../lib/http.js';
import { decimal41, defaultSeason, gameStatus, num, optionalId } from './fields.js';
import { DEFAULT_COMPETITION } from './rules.js';
import { assertNoSimulation, loadAdminSim } from './sim-view.js';

/** /api/game-settings: one row per competition (EuroLeague for now). */
export const gameSettingsRouter = Router();
gameSettingsRouter.use(requireAuth, requireAdmin);

const CACHE_KEY = `settings:${DEFAULT_COMPETITION}`;
const CACHE_TTL_SECONDS = 60;

/** The values a new row starts with (also shown before the first save). */
const DEFAULTS = {
  status: 'TRADES_OPEN',
  statusChangedAt: null,
  tradesPerRound: 4,
  maxPerClub: 4,
  budget: 100,
  lateJoinPerRound: 0.3,
  sponsorText: null,
  sponsorUrl: null,
  injuryScraperEnabled: false,
  injuryScraperMinutes: 60,
  newsFetchEnabled: false,
  newsFetchMinutes: 240,
  newsLastRunAt: null,
  newsError: null,
  liveEnabled: true,
  livePollMinutes: 5,
  liveGraceMinutes: 30,
  lastLivePollAt: null,
  liveError: null,
  currentRoundId: null,
  currentTurnId: null,
} as const;

type SettingsRow = GameSettings & {
  currentRound: Pick<Round, 'id' | 'number' | 'name'> | null;
  currentTurn: Pick<Turn, 'id' | 'number' | 'lockAt' | 'roundId'> | null;
};

function toDto(row: SettingsRow) {
  return { ...row, budget: num(row.budget), lateJoinPerRound: num(row.lateJoinPerRound), exists: true };
}

const include = {
  currentRound: { select: { id: true, number: true, name: true } },
  currentTurn: { select: { id: true, number: true, lockAt: true, roundId: true } },
} as const;

/** The current settings as JSON-safe data (cached; invalidated on save). */
export async function loadGameSettings() {
  return cached(CACHE_KEY, CACHE_TTL_SECONDS, async () => {
    const row = await prisma.gameSettings.findUnique({ where: { competition: DEFAULT_COMPETITION }, include });
    if (row) return toDto(row);
    return {
      ...DEFAULTS,
      id: null,
      competition: DEFAULT_COMPETITION,
      seasonCode: defaultSeason(),
      currentRound: null,
      currentTurn: null,
      updatedBy: null,
      updatedAt: null,
      exists: false,
    };
  });
}

// No defaults here: in Zod 4, .partial() keeps defaults, which would overwrite fields on PATCH.
const settingsFields = z
  .object({
    seasonCode,
    currentRoundId: optionalId,
    currentTurnId: optionalId,
    status: gameStatus,
    tradesPerRound: requiredInt(0, 50),
    maxPerClub: requiredInt(1, 10),
    budget: decimal41(1, 999.9),
    lateJoinPerRound: decimal41(0, 99.9),
    sponsorText: optionalText(200),
    sponsorUrl: optionalHttpUrl(),
    injuryScraperEnabled: z.boolean(),
    injuryScraperMinutes: requiredInt(5, 1440),
    newsFetchEnabled: z.boolean(),
    newsFetchMinutes: requiredInt(5, 1440),
    // Live scores (Phase 6): the poller's switch, how often it fetches and how long a finished game keeps being
    // fetched before its final stats are written.
    liveEnabled: z.boolean(),
    livePollMinutes: requiredInt(1, 60),
    liveGraceMinutes: requiredInt(0, 240),
  })
  .partial();

gameSettingsRouter.get('/', async (_req, res) => {
  res.json(await settingsPage());
});

/** The settings and, during a season simulation, where it stands. */
const settingsPage = async () => ({ ...(await loadGameSettings()), simulation: (await loadAdminSim()).point });

/** What a season simulation moves on by itself: set by hand meanwhile, it would lose its place. */
const SIMULATED_FIELDS = ['seasonCode', 'currentRoundId', 'currentTurnId', 'status'] as const;

gameSettingsRouter.patch('/', async (req, res) => {
  const body = parseOrThrow(settingsFields, req.body);
  if (SIMULATED_FIELDS.some((field) => body[field] !== undefined)) {
    await assertNoSimulation('The season, Round, Turn and game status can be changed');
  }
  const stored = await prisma.gameSettings.findUnique({ where: { competition: DEFAULT_COMPETITION } });

  // The current Round and Turn must be in the game's season, and the Turn must belong to the Round.
  const season = body.seasonCode ?? stored?.seasonCode ?? defaultSeason();
  const roundId = body.currentRoundId !== undefined ? body.currentRoundId : (stored?.currentRoundId ?? null);
  const turnId = body.currentTurnId !== undefined ? body.currentTurnId : (stored?.currentTurnId ?? null);
  if (roundId !== null) {
    const round = await prisma.round.findUnique({ where: { id: roundId }, select: { seasonCode: true, status: true } });
    if (!round) throw new Validation({ currentRoundId: ['This Round does not exist.'] });
    if (round.seasonCode !== season) throw new Validation({ currentRoundId: [`Choose a Round of season ${season}.`] });
    // As for the Turn below: a completed Round may stay the current one, never become it again.
    if (roundId !== (stored?.currentRoundId ?? null) && round.status === 'COMPLETED') {
      throw new Validation({ currentRoundId: ['This Round is completed. Choose another one.'] });
    }
  }
  if (turnId !== null) {
    const turn = await prisma.turn.findUnique({ where: { id: turnId }, select: { roundId: true, status: true, round: { select: { seasonCode: true } } } });
    if (!turn) throw new Validation({ currentTurnId: ['This Turn does not exist.'] });
    if (turn.round.seasonCode !== season) throw new Validation({ currentTurnId: [`Choose a Turn of season ${season}.`] });
    if (roundId !== null && turn.roundId !== roundId) throw new Validation({ currentTurnId: ['Choose a Turn of the current Round.'] });
    // Going back to a completed Turn would lock and score it again (after the season's last Turn it stays the current one).
    if (turnId !== (stored?.currentTurnId ?? null) && turn.status === 'COMPLETED') {
      throw new Validation({ currentTurnId: ['This Turn is completed. Choose another one.'] });
    }
  }

  const statusChanged = body.status !== undefined && body.status !== (stored?.status ?? DEFAULTS.status);
  const data = {
    ...body,
    ...(statusChanged && { statusChangedAt: new Date() }),
    updatedBy: req.user!.id,
  };
  try {
    await prisma.gameSettings.upsert({
      where: { competition: DEFAULT_COMPETITION },
      create: { competition: DEFAULT_COMPETITION, ...data, seasonCode: season },
      update: data,
    });
  } catch (err) {
    if (isForeignKeyError(err)) throw new Validation({ currentRoundId: ['Choose an existing Round.'] });
    throw err;
  } finally {
    await invalidate('settings:');
    await invalidate('public:');
    await invalidate('market:');
    await invalidate('rank:');
    await invalidate('live:');
  }
  res.json(await settingsPage());
});
