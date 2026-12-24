// Opt-in Round reminders (Phase 6): one email per user and Round, 24 h before the Round's first lock, to verified
// active users with Round reminders on and at least one saved team this season. The round_reminders_log row
// (unique per Round and user) is written before the email goes out, so a reminder is never sent twice, even if a
// later tick runs while this one is still sending. The tick only claims a batch (inside its advisory lock); the
// emails go out after the tick's transaction, within a time budget, so a slow or failing Brevo never holds up the
// lock, the live polls or Check results. An email that couldn't be sent gives its row back (with the rest of the
// batch), and reminders pause for a few minutes before a later tick tries those users again (until the lock). An
// address Brevo refuses keeps its row and is skipped, so it can't hold up the users after it.
import type { Db, DbClient } from '../db.js';
import { ACTIVE_TEAM, DEFAULT_COMPETITION, TURN_TIME_ZONE } from '../game/rules.js';
import { baseUrl } from '../lib/app-url.js';
import { sendEmail } from '../lib/email/index.js';

export const REMINDER_LEAD_MS = 24 * 60 * 60_000;
/** Emails per tick (the ticker runs every 15 s, so a few thousand users are done within minutes). */
export const REMINDER_BATCH = 50;
/** Time one tick may spend sending; the rest of the batch goes back for a later tick. */
export const REMINDER_BUDGET_MS = 20_000;
/** After a failed send, no reminders for this long (Brevo is probably down; each failed send can take ~30 s). */
export const REMINDER_PAUSE_MS = 5 * 60_000;

let pausedUntil = 0;
/** Tests: forget a pause. */
export function resetReminderPause(): void {
  pausedUntil = 0;
}

export interface ReminderBatch {
  roundId: number;
  roundName: string;
  deadline: string;
  users: { id: number; email: string; firstName: string | null }[];
}

/** "Thursday 17 December, 20:30 CET" in the Turn time zone. */
export function formatDeadline(lockAt: Date): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: TURN_TIME_ZONE,
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    hour: '2-digit',
    minute: '2-digit',
    timeZoneName: 'short',
  }).format(lockAt);
}

/**
 * Claims the next batch of reminders for the current Round, if its first lock is less than 24 h away: writes their
 * log rows (so no other tick picks them) and returns them for deliverRoundReminders. Fast: no email here.
 */
export async function claimRoundReminders(db: DbClient, now: Date = new Date(), batch: number = REMINDER_BATCH): Promise<ReminderBatch | null> {
  // The pause is wall-clock time since the failed send (not the tick's `now`).
  if (Date.now() < pausedUntil) return null;
  const settings = await db.gameSettings.findUnique({
    where: { competition: DEFAULT_COMPETITION },
    select: { seasonCode: true, status: true, currentRound: { select: { id: true, name: true } }, currentTurn: { select: { number: true, lockAt: true } } },
  });
  const round = settings?.currentRound;
  const turn = settings?.currentTurn;
  // Only before the Round's first Turn locks (trades open, Turn 1 still ahead).
  if (!settings || !round || !turn?.lockAt || settings.status !== 'TRADES_OPEN') return null;
  const first = await db.turn.findFirst({ where: { roundId: round.id }, orderBy: { number: 'asc' }, select: { number: true } });
  if (first?.number !== turn.number) return null;
  const lockAt = new Date(turn.lockAt);
  const left = lockAt.getTime() - now.getTime();
  if (left <= 0 || left > REMINDER_LEAD_MS) return null;

  const users = await db.user.findMany({
    where: {
      status: 'ACTIVE',
      emailVerifiedAt: { not: null },
      roundReminders: true,
      userteams: { some: { competition: DEFAULT_COMPETITION, seasonCode: settings.seasonCode, firstSavedAt: { not: null }, ...ACTIVE_TEAM } },
      roundReminderLogs: { none: { roundId: round.id } },
    },
    select: { id: true, email: true, firstName: true },
    orderBy: { id: 'asc' },
    take: batch,
  });
  if (users.length === 0) return null;

  await db.roundReminderLog.createMany({ data: users.map((u) => ({ roundId: round.id, userId: u.id })), skipDuplicates: true });
  return { roundId: round.id, roundName: round.name, deadline: formatDeadline(lockAt), users };
}

/**
 * Sends a claimed batch, one email at a time, for at most `budgetMs`. On the first failed send it stops: that user
 * and the ones not reached get their log rows back, and reminders pause for REMINDER_PAUSE_MS. A refused address is
 * skipped for this Round, but only if another email in the batch went out: when none did, the sender may be what
 * Brevo refuses, so those users go back too and reminders pause. Returns emails sent.
 */
export async function deliverRoundReminders(
  db: Db,
  batch: ReminderBatch,
  budgetMs: number = REMINDER_BUDGET_MS,
  clock: () => number = Date.now,
): Promise<number> {
  const origin = baseUrl();
  const startedAt = clock();
  let sent = 0;
  const refused: number[] = [];
  // Users whose log rows go back, so a later tick tries them again.
  const unsent = new Set(batch.users.map((u) => u.id));
  for (const user of batch.users) {
    if (clock() - startedAt >= budgetMs) break;
    const result = await sendEmail({
      to: user.email,
      template: 'round-reminder',
      data: { firstName: user.firstName ?? '', roundName: batch.roundName, deadline: batch.deadline, link: `${origin}/team`, settingsLink: `${origin}/account` },
    });
    if (result === 'failed') {
      pausedUntil = Date.now() + REMINDER_PAUSE_MS;
      break;
    }
    if (result === 'refused') {
      refused.push(user.id);
      continue;
    }
    unsent.delete(user.id);
    sent += 1;
  }
  if (sent > 0) for (const id of refused) unsent.delete(id);
  else if (refused.length > 0) pausedUntil = Date.now() + REMINDER_PAUSE_MS;
  if (unsent.size > 0) await db.roundReminderLog.deleteMany({ where: { roundId: batch.roundId, userId: { in: [...unsent] } } });
  return sent;
}

/** Claims and sends one batch (tests and one-off use; the tick claims inside its lock and sends after it). */
export async function sendRoundReminders(db: Db, now: Date = new Date(), batch: number = REMINDER_BATCH): Promise<number> {
  const claimed = await claimRoundReminders(db, now, batch);
  return claimed ? deliverRoundReminders(db, claimed) : 0;
}
