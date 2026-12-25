// The engine's SQL functions (migration turn_engine), called with parameterized $queryRaw. Each call is one
// statement, so each runs in one transaction: a failed completion leaves nothing half-written.
import type { Db, DbClient } from '../db.js';
import { invalidate } from '../lib/cache.js';

/** Locks a Turn (statuses and lineup snapshots). Idempotent. Returns the number of new snapshots. */
export async function lockTurn(db: DbClient, turnId: number): Promise<number> {
  const [row] = await db.$queryRaw<{ n: number }[]>`SELECT f27_lock_turn(${turnId}::int) AS n`;
  return Number(row?.n ?? 0);
}

export type CompletionResult = 'SUBS_OPEN' | 'TRADES_OPEN' | 'GAME_LOCKED' | 'SEASON_OVER';

/**
 * Completes the current Turn (performances, team points, provisional ranks) and, after a Round's last Turn,
 * the Round (final ranks, statistics, prices). Refused by the function unless the status is Check results
 * and every played game has its final stats. Returns the new status, or SEASON_OVER.
 */
export async function completeTurn(db: Db, turnId: number): Promise<CompletionResult> {
  const [row] = await db.$queryRaw<{ s: CompletionResult }[]>`SELECT f27_complete_turn(${turnId}::int) AS s`;
  if (!row) throw new Error('Turn completion returned nothing.');
  return row.s;
}

/**
 * Everything the player app caches that a lock or a completion changes. The settings first: the rest is built from
 * them, so cleared at the same time a request in between could store the old status again for its whole 60 s.
 */
export async function clearEngineCaches(): Promise<void> {
  await invalidate('settings:');
  await Promise.all(['public:', 'market:', 'rank:', 'live:'].map((prefix) => invalidate(prefix)));
}
