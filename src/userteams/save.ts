// Creating and saving a userteam, shared by the routes (/api/userteams) and the season simulation (src/sim/), so a
// simulated team passes exactly the checks a player's team does. The caller has authenticated `userId`; every
// query is keyed by it. Errors are the typed HTTP errors of src/lib/errors.ts.
import { prisma } from '../db.js';
import type { Prisma } from '../generated/prisma/client.js';
import { isSeasonTeam } from '../auth/season.js';
import { deleteDraft, draftTtl, setDraft, windowKey } from '../game/drafts.js';
import { ACTIVE_TEAM, DEFAULT_COMPETITION } from '../game/rules.js';
import { loadGameSettings } from '../game/settings-routes.js';
import { invalidate } from '../lib/cache.js';
import { leaveAllLeagues, lockUser } from '../leagues/members.js';
import { AppError, Conflict, NotFound, Validation } from '../lib/errors.js';
import { isUniqueError } from '../lib/http.js';
import { effectiveStatus } from '../engine/status.js';
import { evaluate, formationOf, isLockedStatus, type Draft, type Evaluation, type TeamError } from '../shared/team-rules.js';
import { MAX_TEAMS, teamNameKey } from '../shared/userteams.js';
import { buildContext, draftPlayerIds, findOwnTeam, isSaved, lateJoin, teamSetup, type RoundBase, type UserteamRow } from './state.js';

/** New teams only while trades are open (Phase 6). */
export const CREATE_CLOSED = 'You can create a team when trades open.';
/** No team changes of any kind while games are on or their scores are being checked. */
export const LOCKED = 'The game is locked: no changes until this Turn\'s scores are verified.';

/** A team can be deleted only while trades are open: no Turn of the Round is locked then. */
export const DELETE_CLOSED = 'You can delete a team when trades are open.';

/** Deletes wait for each other: each one moves the Global League ranks below it up by one (src/engine/tick.ts has key 1). */
export const DELETE_LOCK_KEY = 4_627_002;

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

/** Checks a team's draft and keeps it until Save (or the end of the status window). Incomplete teams are fine. */
export async function storeDraft(team: UserteamRow, draft: Draft) {
  const setup = await teamSetup(team);
  const closed = closedFor(team, setup.status);
  if (closed) throw new Conflict(closed);
  if (draft.baseVersion !== team.version) throw new Conflict('Your team changed on another device.');
  const { ctx, views } = await buildContext(team, setup, draft);
  const evaluation = evaluate(draft, ctx);
  if (evaluation.errors.length > 0) throw new RuleError(evaluation.errors);
  await setDraft(team.id, { windowKey: windowKey(setup.settings), draft }, draftTtl(setup.settings.currentTurn?.lockAt));
  const chosen = new Set(draftPlayerIds(draft));
  return { evaluation, players: views.filter((v) => chosen.has(v.id)) };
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
 * The game's status and current Turn inside a transaction (a delete; a save reads them in its own statement). The row is read FOR SHARE, so a status change waits for the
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
 * place are free, the teams ranked below it in the Global League move up, and it leaves its private and public leagues. `confirm` is the name as typed.
 */
export async function deactivateTeam(userId: number, teamId: number, confirm: string): Promise<void> {
  const team = await findOwnTeam(userId, teamId);
  if (effectiveStatus(await loadGameSettings()) !== 'TRADES_OPEN') throw new Conflict(DELETE_CLOSED);
  if (confirm !== team.name) throw new Validation({ confirm: ['The name does not match.'] });

  await prisma.$transaction(async (tx) => {
    await lockUser(tx, userId);
    const current = await currentWindow(tx);
    if (!current || current.status !== 'TRADES_OPEN' || current.lock_reached) throw new Conflict(DELETE_CLOSED);
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(${DELETE_LOCK_KEY}::bigint)`;
    // Read again under the lock: another delete may have moved this team up.
    const now = await tx.userteam.findFirst({ where: { id: team.id, userId, ...ACTIVE_TEAM }, select: { globalRank: true } });
    if (!now) throw new NotFound('Team not found.');
    await leaveAllLeagues(tx, { userteamId: team.id });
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

/** Saves a complete, valid team: checked again here with today's prices, then written in one statement. */
export async function saveTeam(userId: number, teamId: number, draft: Draft): Promise<{ version: number; evaluation: Evaluation }> {
  const team = await findOwnTeam(userId, teamId);
  const setup = await teamSetup(team);
  const closed = closedFor(team, setup.status);
  if (closed) throw new Conflict(closed);
  if (!setup.round) throw new Conflict('Team building opens soon.');
  if (draft.baseVersion !== team.version) throw new Conflict('Your team changed on another device.');
  const { ctx } = await buildContext(team, setup, draft, { fresh: true });
  const evaluation = evaluate(draft, ctx);
  if (evaluation.errors.length > 0) throw new RuleError(evaluation.errors);
  if (!evaluation.complete) {
    throw new RuleError([{ code: 'SHAPE', message: 'Pick 10 players, a head coach and a captain before saving.' }]);
  }

  const firstSave = !isSaved(team);
  const { open, saved } = await writeTeam(team, draft, {
    status: setup.status,
    roundId: setup.round.id,
    turnId: setup.settings.currentTurn?.id ?? null,
    // The Round base is the team before the Round's first saved change (for a new team, its first save).
    base: firstSave ? { slots: draft.slots, captainPlayerId: draft.captainPlayerId, bank: evaluation.bank } : setup.roundBase!,
    bank: evaluation.bank,
    tradesUsed: evaluation.tradesUsed,
    joinBudget: firstSave ? setup.budget : null,
  });
  if (!open) throw new Conflict('The game status changed while you were saving. Check your team and save again.');
  if (!saved) throw new Conflict('Your team changed on another device.');
  await deleteDraft(team.id);
  return { version: team.version + 1, evaluation };
}

interface TeamWrite {
  /** What the check was made with: the game must still be there. */
  status: string;
  roundId: number;
  turnId: number | null;
  base: RoundBase;
  bank: number;
  tradesUsed: number;
  /** The first save only: the team's budget from now on. */
  joinBudget: number | null;
}

/**
 * The save itself, in one statement: one round trip instead of eight, so its locks are held for a moment only. It
 * does all of it or nothing:
 * - `win`: the game's status and current Turn, read FOR SHARE, so a status change waits for this save (or this save
 *   for the change, and then finds it); `lock_reached` is the exact-second lock, which may come before the ticker
 *   has written it. `ok` has a row only when nothing moved since the check.
 * - `team`: the optimistic lock. A save from another device in between bumps the version first (or the team was
 *   deleted there), and then nothing below has a row to work on.
 * - `put` counts `gone`, so the old slots are deleted before the new ones go in (a player may change slot).
 */
async function writeTeam(team: UserteamRow, draft: Draft, write: TeamWrite): Promise<{ open: boolean; saved: boolean }> {
  const slots = JSON.stringify(draft.slots.map((s) => ({ slot: s.slot, position: s.position, role: s.role, playerId: s.playerId })));
  const firstSave = write.joinBudget !== null;
  const [result] = await prisma.$queryRaw<{ open: boolean; saved: boolean }[]>`
    WITH win AS MATERIALIZED (
      SELECT s.status::text AS status, s.current_round_id, s.current_turn_id, coalesce(t.lock_at <= now(), false) AS lock_reached
        FROM game_settings s LEFT JOIN turns t ON t.id = s.current_turn_id
       WHERE s.competition = ${DEFAULT_COMPETITION}
         FOR SHARE OF s
    ), ok AS MATERIALIZED (
      SELECT now() AT TIME ZONE 'UTC' AS at FROM win
       WHERE NOT lock_reached
         AND status = ${write.status}
         AND current_round_id = ${write.roundId}::int
         AND current_turn_id IS NOT DISTINCT FROM ${write.turnId}::int
    ), team AS (
      UPDATE userteams u
         SET version = u.version + 1,
             bank = ${write.bank.toFixed(1)}::numeric,
             formation = ${formationOf(draft.slots)},
             captain_player_id = ${draft.captainPlayerId}::int,
             first_saved_at = CASE WHEN ${firstSave}::boolean THEN ok.at ELSE u.first_saved_at END,
             joined_round_id = CASE WHEN ${firstSave}::boolean THEN ${write.roundId}::int ELSE u.joined_round_id END,
             budget = CASE WHEN ${firstSave}::boolean THEN ${write.joinBudget?.toFixed(1) ?? null}::numeric ELSE u.budget END,
             updated_at = ok.at
        FROM ok
       WHERE u.id = ${team.id}::int AND u.user_id = ${team.userId}::int AND u.version = ${team.version}::int AND u.deactivated_at IS NULL
      RETURNING u.id, ok.at
    ), rnd AS (
      INSERT INTO userteam_rounds (userteam_id, round_id, base, trades_used, created_at, updated_at)
      SELECT team.id, ${write.roundId}::int, ${JSON.stringify(write.base)}::jsonb, ${write.tradesUsed}::int, team.at, team.at FROM team
      ON CONFLICT (userteam_id, round_id) DO UPDATE SET trades_used = EXCLUDED.trades_used, updated_at = EXCLUDED.updated_at
    ), gone AS (
      DELETE FROM userteam_slots USING team WHERE userteam_id = team.id RETURNING slot
    ), put AS (
      INSERT INTO userteam_slots (userteam_id, slot, "position", role, player_id)
      SELECT team.id, x.slot, x."position", x.role, x."playerId"
        FROM team, jsonb_to_recordset(${slots}::jsonb) AS x(slot int, "position" "GamePosition", role "SlotRole", "playerId" int)
       WHERE (SELECT count(*) FROM gone) >= 0
    )
    SELECT EXISTS (SELECT 1 FROM ok) AS open, EXISTS (SELECT 1 FROM team) AS saved`;
  return { open: result?.open ?? false, saved: result?.saved ?? false };
}
