// Creating and saving a userteam, shared by the routes (/api/userteams) and the season simulation (src/sim/), so a
// simulated team passes exactly the checks a player's team does. The caller has authenticated `userId`; every
// query is keyed by it. Errors are the typed HTTP errors of src/lib/errors.ts.
import { prisma } from '../db.js';
import { Prisma } from '../generated/prisma/client.js';
import { isSeasonTeam } from '../auth/season.js';
import { deleteDraft } from '../game/drafts.js';
import { ACTIVE_TEAM, DEFAULT_COMPETITION } from '../game/rules.js';
import { loadGameSettings } from '../game/settings-routes.js';
import { invalidate } from '../lib/cache.js';
import { AppError, Conflict, NotFound, Validation } from '../lib/errors.js';
import { isUniqueError } from '../lib/http.js';
import { effectiveStatus } from '../engine/status.js';
import { evaluate, formationOf, isLockedStatus, type Draft, type Evaluation, type TeamError } from '../shared/team-rules.js';
import { MAX_TEAMS, teamNameKey } from '../shared/userteams.js';
import { buildContext, findOwnTeam, isSaved, lateJoin, teamSetup, type RoundBase, type UserteamRow } from './state.js';

/** New teams only while trades are open (Phase 6). */
export const CREATE_CLOSED = 'You can create a team when trades open.';
/** No team changes of any kind while games are on or their scores are being checked. */
export const LOCKED = 'The game is locked: no changes until this Turn\'s scores are verified.';

/** A team can be deleted only while trades are open: no Turn of the Round is locked then. */
export const DELETE_CLOSED = 'You can delete a team when trades are open.';

/** Deletes wait for each other: each one moves the Global League ranks below it up by one (src/engine/tick.ts has key 1). */
const DELETE_LOCK_KEY = 4_627_002;

/** 400 with the rule codes, so the page can show the sentence and mark the slot. */
export class RuleError extends AppError {
  constructor(readonly errors: TeamError[]) {
    super(400, errors[0]?.message ?? 'This team breaks a rule.');
  }
  override body() {
    return { error: this.message, rules: this.errors };
  }
}

/** Why this team can't change in this status, or null. */
export function closedFor(team: UserteamRow, status: string): string | null {
  if (isLockedStatus(status) && isSaved(team)) return LOCKED;
  if (status !== 'TRADES_OPEN' && !isSaved(team)) return 'You can pick your players when trades open.';
  return null;
}

/** A new, empty team for the user (team number 1 or 2), with today's late-join budget. */
export async function createTeam(userId: number, body: { name: string; favouriteTeamCode: string }): Promise<{ id: number }> {
  const settings = await loadGameSettings();
  if (effectiveStatus(settings) !== 'TRADES_OPEN') throw new Conflict(CREATE_CLOSED);
  if (!(await isSeasonTeam(body.favouriteTeamCode))) throw new Validation({ favouriteTeamCode: ['Pick your favourite team.'] });
  const mine = await prisma.userteam.findMany({
    where: { ...ACTIVE_TEAM, userId, competition: DEFAULT_COMPETITION, seasonCode: settings.seasonCode },
    select: { teamNumber: true },
  });
  const free = [1, 2].find((n) => !mine.some((t) => t.teamNumber === n));
  if (mine.length >= MAX_TEAMS || free === undefined) throw new Conflict(`You already have ${MAX_TEAMS} teams.`);
  const { budget } = await lateJoin(settings);
  const nameKey = teamNameKey(body.name);
  const nameTaken = async () =>
    (await prisma.userteam.findFirst({ where: { ...ACTIVE_TEAM, competition: DEFAULT_COMPETITION, seasonCode: settings.seasonCode, nameKey }, select: { id: true } })) !== null;
  if (await nameTaken()) throw new Validation({ name: ['This name is taken. Try another one.'] });
  try {
    const team = await prisma.userteam.create({
      data: {
        competition: DEFAULT_COMPETITION,
        seasonCode: settings.seasonCode,
        userId,
        teamNumber: free,
        name: body.name,
        nameKey,
        favouriteTeamCode: body.favouriteTeamCode,
        budget,
        bank: budget,
      },
    });
    return { id: team.id };
  } catch (err) {
    // A concurrent create won: the name, or the team number (the error's details vary with the driver adapter).
    if (isUniqueError(err)) {
      if (await nameTaken()) throw new Validation({ name: ['This name is taken. Try another one.'] });
      throw new Conflict(`You already have ${MAX_TEAMS} teams.`);
    }
    throw err;
  }
}

/**
 * The game's status and current Turn inside a transaction. The row is read FOR SHARE, so a status change waits for the
 * transaction; `lock_reached` is the exact-second lock, which may come before the ticker has written it.
 */
async function currentWindow(tx: Prisma.TransactionClient) {
  const [current] = await tx.$queryRaw<{ status: string; current_round_id: number | null; current_turn_id: number | null; lock_reached: boolean }[]>`
    SELECT s.status, s.current_round_id, s.current_turn_id, coalesce(t.lock_at <= now(), false) AS lock_reached
      FROM game_settings s LEFT JOIN turns t ON t.id = s.current_turn_id
     WHERE s.competition = ${DEFAULT_COMPETITION}
       FOR SHARE OF s`;
  return current;
}

/**
 * "Delete team": the team is deactivated (Chris, 2026-12-24). Its row and history stay, no page shows it, its name and
 * place are free, and the teams ranked below it in the Global League move up. `confirm` is the name as typed.
 */
export async function deactivateTeam(userId: number, teamId: number, confirm: string): Promise<void> {
  const team = await findOwnTeam(userId, teamId);
  if (effectiveStatus(await loadGameSettings()) !== 'TRADES_OPEN') throw new Conflict(DELETE_CLOSED);
  if (confirm !== team.name) throw new Validation({ confirm: ['The name does not match.'] });

  await prisma.$transaction(async (tx) => {
    const current = await currentWindow(tx);
    if (!current || current.status !== 'TRADES_OPEN' || current.lock_reached) throw new Conflict(DELETE_CLOSED);
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(${DELETE_LOCK_KEY}::bigint)`;
    // Read again under the lock: another delete may have moved this team up.
    const now = await tx.userteam.findFirst({ where: { id: team.id, userId, ...ACTIVE_TEAM }, select: { globalRank: true } });
    if (!now) throw new NotFound('Team not found.');
    await tx.userteam.update({ where: { id: team.id }, data: { deactivatedAt: new Date(), globalRank: null } });
    if (now.globalRank !== null) {
      await tx.userteam.updateMany({
        where: { ...ACTIVE_TEAM, competition: team.competition, seasonCode: team.seasonCode, globalRank: { gt: now.globalRank } },
        data: { globalRank: { decrement: 1 } },
      });
    }
  });
  await Promise.all([deleteDraft(team.id), invalidate('rank:'), invalidate('market:')]);
}

/** Saves a complete, valid team: checked again here, then written in one transaction. */
export async function saveTeam(userId: number, teamId: number, draft: Draft): Promise<{ version: number; evaluation: Evaluation }> {
  const team = await findOwnTeam(userId, teamId);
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

  const round = setup.round;
  const firstSave = !isSaved(team);
  const now = new Date();

  await prisma.$transaction(async (tx) => {
    // The status checked above still holds.
    const current = await currentWindow(tx);
    if (
      !current ||
      current.lock_reached ||
      current.status !== setup.status ||
      current.current_round_id !== round.id ||
      current.current_turn_id !== (setup.settings.currentTurn?.id ?? null)
    ) {
      throw new Conflict('The game status changed while you were saving. Check your team and save again.');
    }

    // Optimistic lock: a save from another device in between bumps the version first (or the team was deleted there).
    const { count } = await tx.userteam.updateMany({
      where: { id: team.id, version: team.version, ...ACTIVE_TEAM },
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
      data: draft.slots.map((s) => ({ userteamId: team.id, slot: s.slot, position: s.position, role: s.role, playerId: s.playerId! })),
    });
  });
  await deleteDraft(team.id);
  return { version: team.version + 1, evaluation };
}
