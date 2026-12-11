// A player's own userteams (/api/userteams). requireAuth only: every query is keyed by req.user.id plus the
// team id, and another player's team answers 404. Bodies are parsed with Zod; the rules live in
// src/shared/team-rules.ts and are re-checked here on every draft and save (the page's numbers are never trusted).
import { Router } from 'express';
import { prisma } from '../db.js';
import { Prisma } from '../generated/prisma/client.js';
import { requireAuth } from '../auth/middleware.js';
import { isSeasonTeam } from '../auth/season.js';
import { deleteDraft, draftsEnabled, draftTtl, getDraft, setDraft, windowKey } from '../game/drafts.js';
import { DEFAULT_COMPETITION } from '../game/rules.js';
import { loadGameSettings } from '../game/settings-routes.js';
import { AppError, Conflict, NotFound, Validation, parseOrThrow } from '../lib/errors.js';
import { idParam, isUniqueError } from '../lib/http.js';
import { evaluate, formationOf, type Draft, type Evaluation, type TeamError } from '../shared/team-rules.js';
import { createTeamSchema, draftSchema, MAX_TEAMS, renameTeamSchema, type UserteamList, type UserteamState, type UserteamSummary } from '../shared/userteams.js';
import { buildContext, draftPlayerIds, findOwnTeam, isSaved, lateJoin, teamSetup, type RoundBase, type UserteamRow } from './state.js';

export const userteamsRouter = Router();
userteamsRouter.use(requireAuth);

/** 400 with the rule codes, so the page can show the sentence and mark the slot. */
class RuleError extends AppError {
  constructor(readonly errors: TeamError[]) {
    super(400, errors[0]?.message ?? 'This team breaks a rule.');
  }
  override body() {
    return { error: this.message, rules: this.errors };
  }
}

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
    where: { userId, competition: DEFAULT_COMPETITION, seasonCode: settings.seasonCode },
    include: { slots: { select: { player: { select: { price: true } } } } },
    orderBy: { teamNumber: 'asc' },
  });
  return teams.map((t) => {
    const bank = t.firstSavedAt === null && newBudget !== undefined ? newBudget : Number(t.bank);
    const squad = t.slots.reduce((sum, s) => sum + Number(s.player.price ?? 0), 0);
    return {
      id: t.id,
      teamNumber: t.teamNumber,
      name: t.name,
      favouriteTeamCode: t.favouriteTeamCode,
      bank,
      value: tenth(bank + squad),
      saved: t.firstSavedAt !== null,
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

userteamsRouter.post('/', async (req, res) => {
  const body = parseOrThrow(createTeamSchema, req.body);
  if (!(await isSeasonTeam(body.favouriteTeamCode))) throw new Validation({ favouriteTeamCode: ['Pick your favourite team.'] });
  const settings = await loadGameSettings();
  const mine = await prisma.userteam.findMany({
    where: { userId: req.user!.id, competition: DEFAULT_COMPETITION, seasonCode: settings.seasonCode },
    select: { teamNumber: true },
  });
  const free = [1, 2].find((n) => !mine.some((t) => t.teamNumber === n));
  if (mine.length >= MAX_TEAMS || free === undefined) throw new Conflict(`You already have ${MAX_TEAMS} teams.`);
  const { budget } = await lateJoin(settings);
  const nameKey = body.name.toLowerCase();
  const nameTaken = async () =>
    (await prisma.userteam.findFirst({ where: { competition: DEFAULT_COMPETITION, seasonCode: settings.seasonCode, nameKey }, select: { id: true } })) !== null;
  if (await nameTaken()) throw new Validation({ name: ['This name is taken. Try another one.'] });
  try {
    const team = await prisma.userteam.create({
      data: {
        competition: DEFAULT_COMPETITION,
        seasonCode: settings.seasonCode,
        userId: req.user!.id,
        teamNumber: free,
        name: body.name,
        nameKey,
        favouriteTeamCode: body.favouriteTeamCode,
        budget,
        bank: budget,
      },
    });
    res.status(201).json({ id: team.id });
  } catch (err) {
    // A concurrent create won: the name, or the team number (the error's details vary with the driver adapter).
    if (isUniqueError(err)) {
      if (await nameTaken()) throw new Validation({ name: ['This name is taken. Try another one.'] });
      throw new Conflict(`You already have ${MAX_TEAMS} teams.`);
    }
    throw err;
  }
});

userteamsRouter.patch('/:id', async (req, res) => {
  const team = await findOwnTeam(req.user!.id, teamId(req.params.id));
  const body = parseOrThrow(renameTeamSchema, req.body);
  if (body.favouriteTeamCode !== undefined && !(await isSeasonTeam(body.favouriteTeamCode))) {
    throw new Validation({ favouriteTeamCode: ['Pick your favourite team.'] });
  }
  try {
    await prisma.userteam.update({
      where: { id: team.id },
      data: {
        ...(body.name !== undefined && { name: body.name, nameKey: body.name.toLowerCase() }),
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
  // Conditional, so a save from another device in between keeps the team.
  const { count } = await prisma.userteam.deleteMany({ where: { id: team.id, userId: req.user!.id, firstSavedAt: null } });
  if (count === 0) throw new Conflict('A saved team can\'t be deleted.');
  await deleteDraft(team.id);
  res.status(204).end();
});

// ---------------------------------------------------------------------------
// State, drafts and save
// ---------------------------------------------------------------------------

function closedFor(team: UserteamRow, status: string): string | null {
  if (status === 'GAME_LOCKED' && isSaved(team)) return 'The game is locked: no changes until this Turn\'s scores are verified.';
  if (status !== 'TRADES_OPEN' && !isSaved(team)) return 'You can pick your players when trades open.';
  return null;
}

const baseDraft = (base: RoundBase | null, version: number): Draft | null =>
  base ? { slots: base.slots, captainPlayerId: base.captainPlayerId, baseVersion: version } : null;

userteamsRouter.get('/:id', async (req, res) => {
  const team = await findOwnTeam(req.user!.id, teamId(req.params.id));
  const setup = await teamSetup(team);
  const key = windowKey(setup.settings);
  const stored = await getDraft(team.id);
  let draft = stored && stored.windowKey === key && stored.draft.baseVersion === team.version ? stored.draft : null;
  const { ctx, views } = await buildContext(team, setup, draft);
  let evaluation: Evaluation = evaluate(draft ?? setup.saved, ctx);
  // A stored draft that no longer passes (prices moved, a player deactivated) is dropped.
  if (draft && evaluation.errors.length > 0) {
    draft = null;
    evaluation = evaluate(setup.saved, ctx);
    await deleteDraft(team.id);
  }
  const [summary] = (await summaries(req.user!.id, setup.budget)).filter((s) => s.id === team.id);
  const joined = team.joinedRoundId ? await prisma.round.findUnique({ where: { id: team.joinedRoundId }, select: { number: true } }) : null;
  const turn = setup.settings.currentTurn;
  const state: UserteamState = {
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
    draft,
    evaluation,
    players: views,
    draftsKept: draftsEnabled(),
  };
  res.json(state);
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

/** Saves a complete, valid team: checked again here, then written in one transaction. */
userteamsRouter.post('/:id/save', async (req, res) => {
  const team = await findOwnTeam(req.user!.id, teamId(req.params.id));
  const draft = parseOrThrow(draftSchema, req.body) as Draft;
  const setup = await teamSetup(team);
  const closed = closedFor(team, setup.status);
  if (closed) throw new Conflict(closed);
  if (!setup.round) throw new Conflict('Team building opens soon.');
  if (draft.baseVersion !== team.version) throw new Conflict('Your team changed on another device.');
  const { ctx } = await buildContext(team, setup, draft);
  const evaluation = evaluate(draft, ctx);
  if (evaluation.errors.length > 0) throw new RuleError(evaluation.errors);
  if (!evaluation.complete) {
    throw new RuleError([{ code: 'SHAPE', message: 'Pick 10 players, a head coach and a captain before saving.' }]);
  }

  // The prices the evaluation charged (one read), so the stored bank and slot prices always agree.
  const prices = ctx.players;
  const previousPrice = new Map(team.slots.map((s) => [s.playerId, Number(s.price)]));
  const round = setup.round;
  const firstSave = !isSaved(team);
  const now = new Date();

  await prisma.$transaction(async (tx) => {
    // The status checked above still holds: the row is read FOR SHARE, so a status change waits for this save.
    const [current] = await tx.$queryRaw<{ status: string; current_round_id: number | null; current_turn_id: number | null }[]>`
      SELECT status, current_round_id, current_turn_id FROM game_settings WHERE competition = ${DEFAULT_COMPETITION} FOR SHARE`;
    if (
      !current ||
      current.status !== setup.status ||
      current.current_round_id !== round.id ||
      current.current_turn_id !== (setup.settings.currentTurn?.id ?? null)
    ) {
      throw new Conflict('The game status changed while you were saving. Check your team and save again.');
    }

    // Optimistic lock: a save from another device in between bumps the version first.
    const { count } = await tx.userteam.updateMany({
      where: { id: team.id, version: team.version },
      data: {
        version: { increment: 1 },
        bank: new Prisma.Decimal(evaluation.bank.toFixed(1)),
        formation: formationOf(draft.slots),
        captainPlayerId: draft.captainPlayerId,
        ...(firstSave && { firstSavedAt: now, joinedRoundId: round.id, budget: new Prisma.Decimal(setup.budget.toFixed(1)) }),
      },
    });
    if (count === 0) throw new Conflict('Your team changed on another device.');

    // The Round base is the team before the Round's first saved change (for a new team, its first save).
    const base: RoundBase = firstSave
      ? { slots: draft.slots, captainPlayerId: draft.captainPlayerId, bank: evaluation.bank }
      : setup.roundBase!;
    await tx.userteamRound.upsert({
      where: { userteamId_roundId: { userteamId: team.id, roundId: round.id } },
      create: { userteamId: team.id, roundId: round.id, base: base as unknown as Prisma.InputJsonValue, tradesUsed: evaluation.tradesUsed },
      update: { tradesUsed: evaluation.tradesUsed },
    });

    await tx.userteamSlot.deleteMany({ where: { userteamId: team.id } });
    await tx.userteamSlot.createMany({
      data: draft.slots.map((s) => {
        const price = prices.get(s.playerId!)?.price ?? previousPrice.get(s.playerId!) ?? 0;
        return { userteamId: team.id, slot: s.slot, position: s.position, role: s.role, playerId: s.playerId!, price: new Prisma.Decimal(price.toFixed(1)) };
      }),
    });
  });
  await deleteDraft(team.id);
  res.json({ version: team.version + 1, evaluation });
});
