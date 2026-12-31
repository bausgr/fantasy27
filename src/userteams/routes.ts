// A player's own userteams (/api/userteams). requireAuth only: every query is keyed by req.user.id plus the
// team id, and another player's team answers 404. Bodies are parsed with Zod; the rules live in
// src/shared/team-rules.ts and are re-checked here on every draft and save (the page's numbers are never trusted).
import { Router } from 'express';
import { prisma } from '../db.js';
import { requireAuth } from '../auth/middleware.js';
import { isSeasonTeam } from '../auth/season.js';
import { deleteDraft, draftsEnabled, getDraft, windowKey } from '../game/drafts.js';
import { LINEUP_SELECT, lineupFrom } from '../game/lineup.js';
import { ACTIVE_TEAM, DEFAULT_COMPETITION } from '../game/rules.js';
import { loadGameSettings } from '../game/settings-routes.js';
import { invalidate } from '../lib/cache.js';
import { Conflict, NotFound, Validation, parseOrThrow } from '../lib/errors.js';
import { idParam, isUniqueError } from '../lib/http.js';
import { effectiveStatus } from '../engine/status.js';
import { evaluate, isLockedStatus, type Draft, type Evaluation } from '../shared/team-rules.js';
import { createTeamSchema, deleteTeamSchema, draftSchema, MAX_TEAMS, renameTeamSchema, teamNameKey, teamTag, type SaveResult, type TeamRound, type TeamScores, type UserteamList, type UserteamState, type UserteamSummary } from '../shared/userteams.js';
import { earlierTurnPoints, lineupScores, roundPointsOf, turnScores } from '../engine/live-scores.js';
import { buildContext, creditsChange, findOwnTeam, lateJoin, isSaved, loadPlayers, playedRounds, roundInfo, seasonPlayers, squadPriceChange, teamSetup, type RoundBase, type UserteamRow } from './state.js';
import { leagueTotal } from './leagues.js';
import { globalRankBefore, LATEST_ROUND, latestWithLive, liveTurnTotals, loadOverview, roundWithLive, seasonWithLive } from './overview.js';
import { createTeam, deactivateTeam, LOCKED, saveTeam, storeDraft } from './save.js';

export const userteamsRouter = Router();
userteamsRouter.use(requireAuth);

const tenth = (n: number) => Math.round(n * 10) / 10;

function teamId(raw: unknown): number {
  const id = idParam.safeParse(raw);
  if (!id.success) throw new NotFound('Team not found.');
  return id.data;
}

/** A team never saved shows today's late-join budget (`newBudget`), the one it would join with. */
async function summaries(userId: number, newBudget?: number): Promise<UserteamSummary[]> {
  const settings = await loadGameSettings();
  const teams = await prisma.userteam.findMany({
    where: { ...ACTIVE_TEAM, userId, competition: DEFAULT_COMPETITION, seasonCode: settings.seasonCode },
    include: {
      slots: { select: { playerId: true } },
      rounds: { ...LATEST_ROUND, take: 2 },
      favouriteTeam: { select: { code: true, tvCode: true } },
    },
    orderBy: { teamNumber: 'asc' },
  });
  // Live points exist only between a Turn's lock and its evaluation.
  const [live, players, before] = await Promise.all([
    isLockedStatus(effectiveStatus(settings))
      ? liveTurnTotals(
          teams.filter((t) => t.firstSavedAt !== null).map((t) => t.id),
          settings.currentTurnId ?? null,
        )
      : new Map<number, number>(),
    teams.some((t) => t.slots.length > 0) ? seasonPlayers(settings.seasonCode) : null,
    Promise.all(teams.map((t) => globalRankBefore(t, t.rounds ?? []))),
  ]);
  return teams.map((t, i) => {
    const bank = t.firstSavedAt === null && newBudget !== undefined ? newBudget : Number(t.bank);
    const squad = t.slots.reduce((sum, s) => sum + (players?.rules.get(s.playerId)?.price ?? 0), 0);
    const latest = t.rounds?.[0];
    // The current Round's points and (provisional) rank, once a Turn of it is completed.
    const round = latest && latest.roundId === settings.currentRoundId ? latest : undefined;
    return {
      id: t.id,
      teamNumber: t.teamNumber,
      name: t.name,
      favouriteTeamCode: t.favouriteTeamCode,
      favouriteTeamTag: t.favouriteTeam ? teamTag(t.favouriteTeam) : null,
      bank,
      value: tenth(bank + squad),
      saved: t.firstSavedAt !== null,
      seasonScore: seasonWithLive(Number(t.seasonScore), live.get(t.id)),
      globalRank: t.globalRank,
      globalRankBefore: before[i],
      // The stored Round score covers completed Turns; a live Turn adds its live points (as on the team page).
      roundScore: roundWithLive(round?.score === null || round?.score === undefined ? null : Number(round.score), live.get(t.id)),
      roundRank: round?.rank ?? null,
      latestRound: latestWithLive(t.rounds ?? [], live.get(t.id), settings),
    };
  });
}

/** My teams, plus what a new team would start with (budget incl. late join, the Round it would join). */
userteamsRouter.get('/', async (req, res) => {
  const settings = await loadGameSettings();
  const { budget: newTeamBudget, roundsPlayed } = await lateJoin(settings);
  const [items, totalTeams] = await Promise.all([summaries(req.user!.id, newTeamBudget), leagueTotal(settings.seasonCode, null)]);
  const round = settings.currentRound ? { number: settings.currentRound.number, name: settings.currentRound.name } : null;
  const list: UserteamList = {
    items,
    totalTeams,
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
  await invalidate('rank:'); // the rankings show the name and the club
  res.json({ items: await summaries(req.user!.id) });
});

/** "Delete team": deactivates it (save.ts), with the team's name typed to confirm. */
userteamsRouter.delete('/:id', async (req, res) => {
  const id = teamId(req.params.id);
  const { confirm } = parseOrThrow(deleteTeamSchema, req.body ?? {});
  await deactivateTeam(req.user!.id, id, confirm);
  res.status(204).end();
});

/** The overview page: the latest Round's points and rank, the season's points, the ranks in the main leagues. */
userteamsRouter.get('/:id/overview', async (req, res) => {
  const team = await findOwnTeam(req.user!.id, teamId(req.params.id));
  res.json(await loadOverview(req.user!.id, team));
});

// ---------------------------------------------------------------------------
// State, drafts and save
// ---------------------------------------------------------------------------

const baseDraft = (base: RoundBase | null, version: number): Draft | null =>
  base ? { slots: base.slots, captainPlayerId: base.captainPlayerId, baseVersion: version } : null;

/**
 * The builder's whole state for one of the user's teams (GET /:id, and the Save answer). Reads that don't depend on
 * each other run at the same time: each one may wait on a Redis or database round trip. Also opened by the season
 * simulation's managers (src/sim/), so an open there costs what it costs in the app.
 */
export async function loadTeamState(userId: number, team: UserteamRow): Promise<UserteamState> {
  const [setup, stored] = await Promise.all([teamSetup(team), getDraft(team.id)]);
  const key = windowKey(setup.settings);
  let draft = stored && stored.windowKey === key && stored.draft.baseVersion === team.version ? stored.draft : null;
  const [{ ctx, views }, list, joined, change, rounds] = await Promise.all([
    buildContext(team, setup, draft),
    summaries(userId, setup.budget),
    team.joinedRoundId ? roundInfo(team.joinedRoundId) : null,
    // A team never saved has played no Round.
    isSaved(team) ? creditsChange(team.id, setup) : null,
    isSaved(team) ? playedRounds(team.id, team.seasonCode) : [],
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
    creditsChange: change,
    playedRounds: rounds,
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
      select: { id: true, number: true, status: true, userteamTurns: { where: { userteamId: team.id }, select: { ...LINEUP_SELECT, score: true } } },
    }),
    prisma.userteamRound.findUnique({ where: { userteamId_roundId: { userteamId: team.id, roundId } }, select: { score: true, rank: true, final: true } }),
  ]);
  const locked = turns.filter((t) => t.status === 'LOCKED' || t.status === 'COMPLETED');
  const latest = locked.at(-1);
  const snapshot = latest?.userteamTurns[0];
  let current: TeamScores['current'] = null;
  let liveTotal: number | null = null;
  if (latest && snapshot) {
    const lineup = lineupFrom(snapshot);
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
        return { slot: s.slot, position: s.position, role: s.role, player: byId.get(s.playerId) ?? null, base: s.base, points: s.points, dnp: s.dnp, playing: s.playing, earlier: before ?? null, ...roundPointsOf(s, before) };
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
    seasonScore: seasonWithLive(empty.seasonScore, liveTotal),
    roundRank: roundRow?.rank ?? null,
    final: roundRow?.final ?? false,
  };
  res.json(result);
});

/**
 * GET /:id/rounds/:number: the own team in one completed Round: points, rank, the trades, the credits
 * change, and the lineup at the Round's last lock with every player's points.
 */
userteamsRouter.get('/:id/rounds/:number', async (req, res) => {
  const team = await findOwnTeam(req.user!.id, teamId(req.params.id));
  const number = idParam.safeParse(req.params.number);
  const played = number.success
    ? await prisma.userteamRound.findFirst({
        where: { userteamId: team.id, final: true, score: { not: null }, round: { seasonCode: team.seasonCode, number: number.data } },
        select: { roundId: true, score: true, rank: true, tradesUsed: true, round: { select: { number: true, name: true } } },
      })
    : null;
  if (!played) throw new NotFound('This team has no completed Round with that number.');
  const [settings, turns, rounds] = await Promise.all([
    loadGameSettings(),
    prisma.turn.findMany({
      where: { roundId: played.roundId, status: 'COMPLETED' },
      orderBy: { number: 'asc' },
      select: { id: true, number: true, userteamTurns: { where: { userteamId: team.id }, select: LINEUP_SELECT } },
    }),
    playedRounds(team.id, team.seasonCode),
  ]);
  const last = turns.filter((t) => t.userteamTurns.length > 0).at(-1);
  if (!last) throw new NotFound('This team has no lineup in that Round.');
  const lineup = lineupFrom(last.userteamTurns[0]!);
  const playerIds = lineup.slots.map((s) => s.playerId);
  const [scores, { views }, earlier, change] = await Promise.all([
    turnScores(last.id),
    loadPlayers(team.seasonCode, playerIds),
    earlierTurnPoints(team.id, played.roundId, last.number, lineup),
    squadPriceChange(played.roundId, playerIds),
  ]);
  const byId = new Map(views.map((v) => [v.id, v]));
  const result: TeamRound = {
    team: { id: team.id, name: team.name },
    round: played.round,
    currentRound: settings.currentRound?.number ?? null,
    points: Number(played.score),
    rank: played.rank,
    // In the Round the team joined every player and the coach was a buy (as in the builder); stored are only the changes after its first save.
    tradesUsed: team.joinedRoundId === played.roundId ? lineup.slots.length : played.tradesUsed,
    creditsChange: change,
    slots: lineupScores(lineup, scores).slots.map((s) => {
      const before = earlier.get(s.playerId);
      return { slot: s.slot, position: s.position, role: s.role, player: byId.get(s.playerId) ?? null, base: s.base, points: s.points, dnp: s.dnp, playing: s.playing, earlier: before ?? null, ...roundPointsOf(s, before) };
    }),
    captainPlayerId: lineup.captainPlayerId,
    playedRounds: rounds,
  };
  res.json(result);
});

/** Checks a draft and keeps it until Save (or the end of the status window). Incomplete teams are fine. */
userteamsRouter.put('/:id/draft', async (req, res) => {
  const team = await findOwnTeam(req.user!.id, teamId(req.params.id));
  const draft = parseOrThrow(draftSchema, req.body) as Draft;
  res.json(await storeDraft(team, draft));
});

/** Discards the draft: "Reset substitutions" and "discard changes". */
userteamsRouter.delete('/:id/draft', async (req, res) => {
  const team = await findOwnTeam(req.user!.id, teamId(req.params.id));
  await deleteDraft(team.id);
  res.status(204).end();
});

/** Saves a complete, valid team (save.ts checks it again and writes it in one statement). */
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
