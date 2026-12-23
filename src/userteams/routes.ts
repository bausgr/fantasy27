// A player's own userteams (/api/userteams). requireAuth only: every query is keyed by req.user.id plus the
// team id, and another player's team answers 404. Bodies are parsed with Zod; the rules live in
// src/shared/team-rules.ts and are re-checked here on every draft and save (the page's numbers are never trusted).
import { Router } from 'express';
import { prisma } from '../db.js';
import { requireAuth } from '../auth/middleware.js';
import { isSeasonTeam } from '../auth/season.js';
import { deleteDraft, draftsEnabled, draftTtl, getDraft, setDraft, windowKey } from '../game/drafts.js';
import { DEFAULT_COMPETITION } from '../game/rules.js';
import { loadGameSettings } from '../game/settings-routes.js';
import { Conflict, NotFound, Validation, parseOrThrow } from '../lib/errors.js';
import { idParam, isUniqueError } from '../lib/http.js';
import { effectiveStatus } from '../engine/status.js';
import { evaluate, isLockedStatus, type Draft, type Evaluation } from '../shared/team-rules.js';
import { createTeamSchema, draftSchema, MAX_TEAMS, renameTeamSchema, teamNameKey, type SaveResult, type TeamScores, type UserteamList, type UserteamState, type UserteamSummary } from '../shared/userteams.js';
import { earlierTurnPoints, lineupScores, roundPointsOf, turnScores, type Lineup } from '../engine/live-scores.js';
import { buildContext, draftPlayerIds, findOwnTeam, isSaved, lateJoin, loadPlayers, teamSetup, type RoundBase, type UserteamRow } from './state.js';
import { closedFor, createTeam, LOCKED, RuleError, saveTeam } from './save.js';

export const userteamsRouter = Router();
userteamsRouter.use(requireAuth);

const tenth = (n: number) => Math.round(n * 10) / 10;
const roundWithLive = (stored: number | null, live: number | undefined) => (live === undefined ? stored : tenth((stored ?? 0) + live));

function teamId(raw: unknown): number {
  const id = idParam.safeParse(raw);
  if (!id.success) throw new NotFound('Team not found.');
  return id.data;
}

/**
 * The live points of the current Turn per team, while it is locked and not yet completed (its stored score comes
 * only at completion). Empty otherwise. Uses the same 60 s live cache as the team page.
 */
async function liveTurnTotals(teamIds: number[], turnId: number | null): Promise<Map<number, number>> {
  const totals = new Map<number, number>();
  if (turnId === null || teamIds.length === 0) return totals;
  const turn = await prisma.turn.findUnique({ where: { id: turnId }, select: { status: true } });
  if (turn?.status !== 'LOCKED') return totals;
  const [scores, snapshots] = await Promise.all([
    turnScores(turnId),
    prisma.userteamTurn.findMany({ where: { turnId, userteamId: { in: teamIds } }, select: { userteamId: true, lineup: true } }),
  ]);
  for (const snap of snapshots ?? []) {
    const { total } = lineupScores(snap.lineup as unknown as Lineup, scores);
    if (total !== null) totals.set(snap.userteamId, total);
  }
  return totals;
}

/** A team never saved shows today's late-join budget (`newBudget`), the one it would join with. */
async function summaries(userId: number, newBudget?: number): Promise<UserteamSummary[]> {
  const settings = await loadGameSettings();
  const teams = await prisma.userteam.findMany({
    where: { userId, competition: DEFAULT_COMPETITION, seasonCode: settings.seasonCode },
    include: {
      slots: { select: { player: { select: { price: true } } } },
      // The current Round's points and (provisional) rank, once a Turn of it is completed.
      rounds: settings.currentRoundId ? { where: { roundId: settings.currentRoundId }, select: { score: true, rank: true } } : false,
    },
    orderBy: { teamNumber: 'asc' },
  });
  const live = await liveTurnTotals(
    teams.filter((t) => t.firstSavedAt !== null).map((t) => t.id),
    settings.currentTurnId ?? null,
  );
  return teams.map((t) => {
    const bank = t.firstSavedAt === null && newBudget !== undefined ? newBudget : Number(t.bank);
    const squad = t.slots.reduce((sum, s) => sum + Number(s.player.price ?? 0), 0);
    const round = t.rounds?.[0];
    return {
      id: t.id,
      teamNumber: t.teamNumber,
      name: t.name,
      favouriteTeamCode: t.favouriteTeamCode,
      bank,
      value: tenth(bank + squad),
      saved: t.firstSavedAt !== null,
      seasonScore: Number(t.seasonScore),
      globalRank: t.globalRank,
      // The stored Round score covers completed Turns; a live Turn adds its live points (as on the team page).
      roundScore: roundWithLive(round?.score === null || round?.score === undefined ? null : Number(round.score), live.get(t.id)),
      roundRank: round?.rank ?? null,
    };
  });
}

/** My teams, plus what a new team would start with (budget incl. late join, the Round it would join). */
userteamsRouter.get('/', async (req, res) => {
  const settings = await loadGameSettings();
  const { budget: newTeamBudget, roundsPlayed } = await lateJoin(settings);
  const items = await summaries(req.user!.id, newTeamBudget);
  const round = settings.currentRound ? { number: settings.currentRound.number, name: settings.currentRound.name } : null;
  const list: UserteamList = {
    items,
    maxTeams: MAX_TEAMS,
    newTeamBudget,
    roundsPlayed,
    joiningRound: round,
    budget: Number(settings.budget),
    lateJoinPerRound: Number(settings.lateJoinPerRound),
    maxPerClub: settings.maxPerClub,
  };
  res.json(list);
});

export { CREATE_CLOSED } from './save.js';

async function refuseWhenLocked(): Promise<void> {
  if (isLockedStatus(effectiveStatus(await loadGameSettings()))) throw new Conflict(LOCKED);
}

userteamsRouter.post('/', async (req, res) => {
  const body = parseOrThrow(createTeamSchema, req.body);
  res.status(201).json(await createTeam(req.user!.id, body));
});

userteamsRouter.patch('/:id', async (req, res) => {
  const team = await findOwnTeam(req.user!.id, teamId(req.params.id));
  const body = parseOrThrow(renameTeamSchema, req.body);
  await refuseWhenLocked();
  if (body.favouriteTeamCode !== undefined && !(await isSeasonTeam(body.favouriteTeamCode))) {
    throw new Validation({ favouriteTeamCode: ['Pick your favourite team.'] });
  }
  try {
    await prisma.userteam.update({
      where: { id: team.id },
      data: {
        ...(body.name !== undefined && { name: body.name, nameKey: teamNameKey(body.name) }),
        ...(body.favouriteTeamCode !== undefined && { favouriteTeamCode: body.favouriteTeamCode }),
      },
    });
  } catch (err) {
    if (isUniqueError(err)) throw new Validation({ name: ['This name is taken. Try another one.'] });
    throw err;
  }
  res.json({ items: await summaries(req.user!.id) });
});

/** Only a team that has never been saved can be deleted; saved teams keep their history for the rankings. */
userteamsRouter.delete('/:id', async (req, res) => {
  const team = await findOwnTeam(req.user!.id, teamId(req.params.id));
  if (isSaved(team)) throw new Conflict('A saved team can\'t be deleted.');
  await refuseWhenLocked();
  // Conditional, so a save from another device in between keeps the team.
  const { count } = await prisma.userteam.deleteMany({ where: { id: team.id, userId: req.user!.id, firstSavedAt: null } });
  if (count === 0) throw new Conflict('A saved team can\'t be deleted.');
  await deleteDraft(team.id);
  res.status(204).end();
});

// ---------------------------------------------------------------------------
// State, drafts and save
// ---------------------------------------------------------------------------

const baseDraft = (base: RoundBase | null, version: number): Draft | null =>
  base ? { slots: base.slots, captainPlayerId: base.captainPlayerId, baseVersion: version } : null;

/**
 * The builder's whole state for one of the user's teams (GET /:id, and the Save answer). Reads that don't depend on
 * each other run at the same time: each one may wait on a Redis or database round trip.
 */
async function loadTeamState(userId: number, team: UserteamRow): Promise<UserteamState> {
  const [setup, stored] = await Promise.all([teamSetup(team), getDraft(team.id)]);
  const key = windowKey(setup.settings);
  let draft = stored && stored.windowKey === key && stored.draft.baseVersion === team.version ? stored.draft : null;
  const [{ ctx, views }, list, joined] = await Promise.all([
    buildContext(team, setup, draft),
    summaries(userId, setup.budget),
    team.joinedRoundId ? prisma.round.findUnique({ where: { id: team.joinedRoundId }, select: { number: true } }) : null,
  ]);
  let evaluation: Evaluation = evaluate(draft ?? setup.saved, ctx);
  // A stored draft that no longer passes (prices moved, a player deactivated) is dropped.
  if (draft && evaluation.errors.length > 0) {
    draft = null;
    evaluation = evaluate(setup.saved, ctx);
    await deleteDraft(team.id);
  }
  const summary = list.find((s) => s.id === team.id);
  const turn = setup.settings.currentTurn;
  return {
    team: { ...summary!, budget: setup.budget, version: team.version, joinedRoundNumber: joined?.number ?? null },
    saved: setup.saved,
    roundBase: baseDraft(setup.roundBase, team.version),
    status: setup.status,
    round: setup.round,
    turn: turn ? { number: turn.number, lockAt: turn.lockAt ? new Date(turn.lockAt).toISOString() : null } : null,
    tradesLimit: setup.tradesLimit,
    maxPerClub: ctx.maxPerClub,
    formations: [...ctx.formations],
    playedPlayerIds: [...ctx.played],
    lockedRoles: [...(ctx.lockedRoles ?? [])].map(([playerId, role]) => ({ playerId, role })),
    lockedCaptainId: ctx.lockedCaptainId ?? null,
    draft,
    evaluation,
    players: views,
    draftsKept: draftsEnabled(),
  };
}

userteamsRouter.get('/:id', async (req, res) => {
  const team = await findOwnTeam(req.user!.id, teamId(req.params.id));
  res.json(await loadTeamState(req.user!.id, team));
});

/**
 * GET /:id/scores: the own team's scores in the current Round. Each Turn's points (stored once completed, live
 * from the latest snapshot before), the latest locked Turn's lineup with per-player points, the Round's points and
 * rank (provisional until the Round is completed), the season score and the Global League rank. The page re-reads
 * it every 60 s while games are on; the live part is cached 60 s per Turn.
 */
userteamsRouter.get('/:id/scores', async (req, res) => {
  const team = await findOwnTeam(req.user!.id, teamId(req.params.id));
  const settings = await loadGameSettings();
  const empty: TeamScores = {
    round: null,
    turns: [],
    current: null,
    roundScore: null,
    roundRank: null,
    final: false,
    seasonScore: Number(team.seasonScore),
    globalRank: team.globalRank,
  };
  const roundId = settings.currentRoundId;
  if (!roundId) {
    res.json(empty);
    return;
  }
  const [round, turns, roundRow] = await Promise.all([
    prisma.round.findUnique({ where: { id: roundId }, select: { number: true, name: true } }),
    prisma.turn.findMany({
      where: { roundId },
      orderBy: { number: 'asc' },
      select: { id: true, number: true, status: true, userteamTurns: { where: { userteamId: team.id }, select: { lineup: true, score: true } } },
    }),
    prisma.userteamRound.findUnique({ where: { userteamId_roundId: { userteamId: team.id, roundId } }, select: { score: true, rank: true, final: true } }),
  ]);
  const locked = turns.filter((t) => t.status === 'LOCKED' || t.status === 'COMPLETED');
  const latest = locked.at(-1);
  const snapshot = latest?.userteamTurns[0];
  let current: TeamScores['current'] = null;
  let liveTotal: number | null = null;
  if (latest && snapshot) {
    const lineup = snapshot.lineup as unknown as Lineup;
    const [scores, { views }, earlier] = await Promise.all([
      turnScores(latest.id),
      loadPlayers(team.seasonCode, lineup.slots.map((s) => s.playerId)),
      earlierTurnPoints(team.id, roundId, latest.number, lineup),
    ]);
    const byId = new Map(views.map((v) => [v.id, v]));
    const scored = lineupScores(lineup, scores);
    const live = latest.status !== 'COMPLETED';
    liveTotal = live ? scored.total : null;
    current = {
      turnNumber: latest.number,
      live,
      total: live ? scored.total : snapshot.score === null ? null : Number(snapshot.score),
      captainPlayerId: lineup.captainPlayerId,
      slots: scored.slots.map((s) => {
        const before = earlier.get(s.playerId);
        return { slot: s.slot, position: s.position, role: s.role, player: byId.get(s.playerId) ?? null, base: s.base, points: s.points, dnp: s.dnp, earlier: before ?? null, ...roundPointsOf(s, before) };
      }),
    };
  }
  const stored = roundRow?.score === null || roundRow?.score === undefined ? null : Number(roundRow.score);
  const result: TeamScores = {
    ...empty,
    round: round ? { number: round.number, name: round.name } : null,
    turns: turns.map((t) => {
      const row = t.userteamTurns[0];
      const live = t.status === 'LOCKED' && t.id === latest?.id;
      return { number: t.number, status: t.status, live, score: live ? liveTotal : row?.score === null || row?.score === undefined ? null : Number(row.score) };
    }),
    current,
    // The stored Round score covers completed Turns; a live Turn adds its live points (no live rank).
    roundScore: liveTotal === null ? stored : tenth((stored ?? 0) + liveTotal),
    roundRank: roundRow?.rank ?? null,
    final: roundRow?.final ?? false,
  };
  res.json(result);
});

/** Checks a draft and keeps it until Save (or the end of the status window). Incomplete teams are fine. */
userteamsRouter.put('/:id/draft', async (req, res) => {
  const team = await findOwnTeam(req.user!.id, teamId(req.params.id));
  const draft = parseOrThrow(draftSchema, req.body) as Draft;
  const setup = await teamSetup(team);
  const closed = closedFor(team, setup.status);
  if (closed) throw new Conflict(closed);
  if (draft.baseVersion !== team.version) throw new Conflict('Your team changed on another device.');
  const { ctx, views } = await buildContext(team, setup, draft);
  const evaluation = evaluate(draft, ctx);
  if (evaluation.errors.length > 0) throw new RuleError(evaluation.errors);
  await setDraft(team.id, { windowKey: windowKey(setup.settings), draft }, draftTtl(setup.settings.currentTurn?.lockAt));
  res.json({ evaluation, players: views.filter((v) => draftPlayerIds(draft).includes(v.id)) });
});

/** Discards the draft: "Reset substitutions" and "discard changes". */
userteamsRouter.delete('/:id/draft', async (req, res) => {
  const team = await findOwnTeam(req.user!.id, teamId(req.params.id));
  await deleteDraft(team.id);
  res.status(204).end();
});

/** Saves a complete, valid team (save.ts checks it again and writes it in one transaction). */
userteamsRouter.post('/:id/save', async (req, res) => {
  const id = teamId(req.params.id);
  const draft = parseOrThrow(draftSchema, req.body) as Draft;
  const { version, evaluation } = await saveTeam(req.user!.id, id, draft);
  // The new state comes with the answer, so the page needs no second request. The team is saved by now: if reading
  // the state fails, the answer still says so (state null) and the page loads the team itself.
  let state: UserteamState | null = null;
  try {
    state = await loadTeamState(req.user!.id, await findOwnTeam(req.user!.id, id));
  } catch (err) {
    console.error('Team state after save failed:', (err as Error).message);
  }
  const result: SaveResult = { version, evaluation, state };
  res.json(result);
});
