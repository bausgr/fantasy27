// Housekeeping deletes (Phase 8), run from the tick at most once an hour per server. Every delete is idempotent, so
// two servers (or two cron calls) doing it at the same time is harmless; no claim, no migration.
//   - refresh tokens past their expiry: revoked ones stay until then, because /api/auth/refresh uses a revoked token
//     coming back to spot a stolen one (and then ends every session of that user);
//   - email links (verify, reset) a day past their expiry, used or not;
//   - sign-ups never verified after UNVERIFIED_DAYS: role USER, no Google link, no team. Frees the email for a real
//     sign-up. Their tokens go with them (cascade); contact messages keep the text (user set to null).
import type { Db } from '../db.js';

export const CLEANUP_EVERY_MS = 60 * 60_000;
export const UNVERIFIED_DAYS = 7;
const DAY = 24 * 60 * 60_000;

export interface CleanupResult {
  refreshTokens: number;
  emailTokens: number;
  unverifiedUsers: number;
}

export async function runCleanup(db: Db, now: Date = new Date()): Promise<CleanupResult> {
  const refresh = await db.refreshToken.deleteMany({ where: { expiresAt: { lt: now } } });
  const email = await db.emailToken.deleteMany({ where: { expiresAt: { lt: new Date(now.getTime() - DAY) } } });
  const users = await db.user.deleteMany({
    where: {
      role: 'USER',
      emailVerifiedAt: null,
      createdAt: { lt: new Date(now.getTime() - UNVERIFIED_DAYS * DAY) },
      oauthAccounts: { none: {} },
      userteams: { none: {} },
    },
  });
  return { refreshTokens: refresh.count, emailTokens: email.count, unverifiedUsers: users.count };
}

/** A short line for the log when something was deleted; null otherwise. */
export function describeCleanup(r: CleanupResult): string | null {
  if (r.refreshTokens + r.emailTokens + r.unverifiedUsers === 0) return null;
  return `Clean-up: ${r.refreshTokens} expired session(s), ${r.emailTokens} old email link(s), ${r.unverifiedUsers} unverified sign-up(s) deleted`;
}

let lastRunAt = 0;
/** Tests: forget the last run. */
export function resetCleanupClock(): void {
  lastRunAt = 0;
}

/** Runs the clean-up when this server hasn't for an hour (wall clock). Null when it wasn't due. */
export async function cleanupIfDue(db: Db, clock: () => number = Date.now): Promise<CleanupResult | null> {
  if (clock() - lastRunAt < CLEANUP_EVERY_MS) return null;
  lastRunAt = clock();
  return runCleanup(db, new Date(lastRunAt));
}
