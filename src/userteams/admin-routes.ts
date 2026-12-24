// /api/admin-userteams: the admin panel's read-only view of the players' userteams (no editor in Phase 5). Phase 6
// adds the season score, the Global League rank and the current Round's score and rank.
import { Router } from 'express';
import { z } from 'zod';
import { requireAdmin, requireAuth } from '../auth/middleware.js';
import { prisma } from '../db.js';
import type { Prisma } from '../generated/prisma/client.js';
import { defaultSeason } from '../game/fields.js';
import { ACTIVE_TEAM, DEFAULT_COMPETITION } from '../game/rules.js';
import { loadGameSettings } from '../game/settings-routes.js';
import { NotFound, parseOrThrow } from '../lib/errors.js';
import { idParam, listQuery, pageInfo, queryBool, seasonCode } from '../lib/http.js';
import { playerSelect, toPlayerView } from './state.js';

export const adminUserteamsRouter = Router();
adminUserteamsRouter.use(requireAuth, requireAdmin);

const tenth = (n: number) => Math.round(n * 10) / 10;

const listParams = listQuery.extend({ season: seasonCode.optional(), complete: queryBool, sort: z.enum(['created', 'rank']).default('created') });

adminUserteamsRouter.get('/', async (req, res) => {
  const q = parseOrThrow(listParams, req.query, 'Invalid filters.');
  const settings = await loadGameSettings();
  const roundId = settings.currentRoundId;
  const where: Prisma.UserteamWhereInput = {
    ...ACTIVE_TEAM,
    competition: DEFAULT_COMPETITION,
    seasonCode: q.season ?? defaultSeason(),
    ...(q.complete !== undefined && { firstSavedAt: q.complete ? { not: null } : null }),
    ...(q.search && {
      OR: [
        { name: { contains: q.search, mode: 'insensitive' } },
        { user: { email: { contains: q.search, mode: 'insensitive' } } },
        { user: { name: { contains: q.search, mode: 'insensitive' } } },
      ],
    }),
  };
  const [total, rows] = await prisma.$transaction([
    prisma.userteam.count({ where }),
    prisma.userteam.findMany({
      where,
      include: {
        user: { select: { id: true, name: true, email: true } },
        joinedRound: { select: { number: true } },
        slots: { select: { player: { select: { price: true } } } },
        rounds: roundId ? { where: { roundId }, select: { score: true, rank: true } } : { take: 0, select: { score: true, rank: true } },
      },
      orderBy: q.sort === 'rank' ? [{ globalRank: { sort: 'asc', nulls: 'last' } }, { id: 'asc' }] : [{ createdAt: 'desc' }, { id: 'desc' }],
      skip: (q.page - 1) * q.pageSize,
      take: q.pageSize,
    }),
  ]);
  res.json({
    items: rows.map((t) => ({
      id: t.id,
      name: t.name,
      teamNumber: t.teamNumber,
      user: t.user,
      complete: t.firstSavedAt !== null,
      joinedRound: t.joinedRound?.number ?? null,
      bank: Number(t.bank),
      value: tenth(Number(t.bank) + t.slots.reduce((s, x) => s + Number(x.player.price ?? 0), 0)),
      seasonScore: Number(t.seasonScore),
      globalRank: t.globalRank,
      roundScore: t.rounds[0]?.score == null ? null : Number(t.rounds[0].score),
      roundRank: t.rounds[0]?.rank ?? null,
      createdAt: t.createdAt,
    })),
    ...pageInfo(total, q.page, q.pageSize),
  });
});

adminUserteamsRouter.get('/:id', async (req, res) => {
  const id = idParam.safeParse(req.params.id);
  if (!id.success) throw new NotFound('Userteam not found.');
  const settings = await loadGameSettings();
  const team = await prisma.userteam.findFirst({
    where: { id: id.data, ...ACTIVE_TEAM },
    include: {
      user: { select: { id: true, name: true, email: true } },
      favouriteTeam: { select: { name: true } },
      joinedRound: { select: { number: true } },
      slots: { orderBy: { slot: 'asc' }, include: { player: { select: playerSelect(settings.seasonCode) } } },
      rounds: settings.currentRound ? { where: { roundId: settings.currentRound.id } } : { take: 0 },
    },
  });
  if (!team) throw new NotFound('Userteam not found.');
  const bank = Number(team.bank);
  // A slot's price is the player's current price (userteam_slots.price was dropped in Phase 6).
  const slots = team.slots.map((s) => {
    const player = toPlayerView(s.player);
    return { slot: s.slot, role: s.role, price: player.price ?? 0, player };
  });
  res.json({
    id: team.id,
    name: team.name,
    teamNumber: team.teamNumber,
    seasonCode: team.seasonCode,
    user: team.user,
    favouriteTeam: team.favouriteTeam?.name ?? null,
    complete: team.firstSavedAt !== null,
    firstSavedAt: team.firstSavedAt,
    joinedRound: team.joinedRound?.number ?? null,
    budget: Number(team.budget),
    bank,
    value: tenth(bank + slots.reduce((sum, s) => sum + (s.player.price ?? 0), 0)),
    formation: team.formation,
    captainPlayerId: team.captainPlayerId,
    version: team.version,
    slots,
    currentRound: settings.currentRound ? { number: settings.currentRound.number, tradesUsed: team.rounds[0]?.tradesUsed ?? 0 } : null,
  });
});

