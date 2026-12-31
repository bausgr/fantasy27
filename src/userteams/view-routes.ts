// /api/userteam-views/:id: another player's team, read-only (signed-in players, any team: one that has never been locked shows no lineup). Only the lineup
// at the latest lock is ever shown (the userteam_turns snapshot), never the team's current slots: changes made
// for the next Turn stay hidden until it locks (Chris, 2026-12-12). No email or other account data: the team
// name, the owner's full name (public in the rankings too) and the favourite club's crest.
import { Router } from 'express';
import { requireAuth } from '../auth/middleware.js';
import { prisma } from '../db.js';
import { LINEUP_SELECT, lineupFrom } from '../game/lineup.js';
import { ACTIVE_TEAM } from '../game/rules.js';
import { earlierTurnPoints, lineupScores, roundPointsOf, turnScores } from '../engine/live-scores.js';
import { NotFound } from '../lib/errors.js';
import { idParam } from '../lib/http.js';
import { isAllowedImageUrl } from '../shared/images.js';
import { teamTag, type TeamView } from '../shared/userteams.js';
import { seasonWithLive } from './overview.js';
import { loadPlayers } from './state.js';

export const teamViewRouter = Router();
teamViewRouter.use(requireAuth);

export const ownerName = (u: { firstName: string | null; lastName: string | null; name: string }) =>
  [u.firstName, u.lastName].filter(Boolean).join(' ').trim() || u.name;

const num = (v: { toString(): string } | null) => (v === null ? null : Number(v));

teamViewRouter.get('/:id', async (req, res) => {
  const id = idParam.safeParse(req.params.id);
  if (!id.success) throw new NotFound('Team not found.');
  const team = await prisma.userteam.findFirst({
    where: { id: id.data, ...ACTIVE_TEAM },
    select: {
      id: true,
      name: true,
      seasonCode: true,
      seasonScore: true,
      globalRank: true,
      user: { select: { firstName: true, lastName: true, name: true } },
      favouriteTeam: { select: { code: true, tvCode: true, crestUrl: true } },
    },
  });
  if (!team) throw new NotFound('Team not found.');

  const snapshot = await prisma.userteamTurn.findFirst({
    where: { userteamId: team.id, turn: { status: { in: ['LOCKED', 'COMPLETED'] } } },
    orderBy: [{ turn: { round: { number: 'desc' } } }, { turn: { number: 'desc' } }],
    select: {
      ...LINEUP_SELECT,
      score: true,
      turn: { select: { id: true, number: true, status: true, round: { select: { id: true, number: true, name: true } } } },
    },
  });

  const base = {
    id: team.id,
    name: team.name,
    ownerName: ownerName(team.user),
    favouriteTeamTag: team.favouriteTeam ? teamTag(team.favouriteTeam) : null,
    crestUrl: isAllowedImageUrl(team.favouriteTeam?.crestUrl ?? null) ? team.favouriteTeam!.crestUrl : null,
    seasonScore: Number(team.seasonScore),
    globalRank: team.globalRank,
  };
  if (!snapshot) {
    const empty: TeamView = { team: base, turn: null, slots: [], captainPlayerId: null, formation: null, turnScore: null, roundScore: null, roundRank: null, final: false };
    res.json(empty);
    return;
  }

  const lineup = lineupFrom(snapshot);
  const [scores, { views }, roundRow, earlier] = await Promise.all([
    turnScores(snapshot.turn.id),
    loadPlayers(team.seasonCode, lineup.slots.map((s) => s.playerId)),
    prisma.userteamRound.findUnique({
      where: { userteamId_roundId: { userteamId: team.id, roundId: snapshot.turn.round.id } },
      select: { score: true, rank: true, final: true },
    }),
    earlierTurnPoints(team.id, snapshot.turn.round.id, snapshot.turn.number, lineup),
  ]);
  const byId = new Map(views.map((v) => [v.id, v]));
  const scored = lineupScores(lineup, scores);
  const completed = snapshot.turn.status === 'COMPLETED';
  const view: TeamView = {
    team: completed ? base : { ...base, seasonScore: seasonWithLive(base.seasonScore, scored.total) },
    turn: { roundNumber: snapshot.turn.round.number, roundName: snapshot.turn.round.name, number: snapshot.turn.number, live: !completed },
    slots: scored.slots.map((s) => {
      const before = earlier.get(s.playerId);
      return { slot: s.slot, position: s.position, role: s.role, player: byId.get(s.playerId) ?? null, base: s.base, points: s.points, dnp: s.dnp, playing: s.playing, earlier: before ?? null, ...roundPointsOf(s, before) };
    }),
    captainPlayerId: lineup.captainPlayerId,
    formation: lineup.formation ?? null,
    turnScore: completed ? num(snapshot.score) : scored.total,
    // Completed Turns are stored; a live Turn adds its live points, as on the own team page.
    roundScore: completed || scored.total === null ? num(roundRow?.score ?? null) : Math.round(((num(roundRow?.score ?? null) ?? 0) + scored.total) * 10) / 10,
    roundRank: roundRow?.rank ?? null,
    final: roundRow?.final ?? false,
  };
  res.json(view);
});
