// The engine's SQL functions (migrations turn_engine and engine_speed), called with parameterized $queryRaw. Each call
// is one statement, so each runs in one transaction: a failed completion leaves nothing half-written.
import type { Db, DbClient } from '../db.js';
import { invalidate } from '../lib/cache.js';

/** Teams per storeLineups portion: one or two seconds of work each at 155,000 teams. */
export const LINEUP_PORTION = 10_000;

/** Closes a Turn (the statuses only, milliseconds): from its commit on no team can change. Idempotent. */
export async function closeTurn(db: DbClient, turnId: number): Promise<void> {
  await db.$queryRaw`SELECT f27_close_turn(${turnId}::int)::text`;
}

/**
 * Stores the lineups of a closed Turn in portions, then scores the Round's earlier Turns again with them. Every portion
 * is stored at once, so never call this inside a transaction: one that stops halfway goes on where it was, and two
 * servers can work on the same Turn. Returns the number of lineups this call stored.
 */
export async function storeLineups(db: Db, turnId: number, portion: number = LINEUP_PORTION): Promise<number> {
  let stored = 0;
  let after: number | null = 0;
  while (after !== null) {
    const rows: { last_id: number | null; stored: number }[] =
      await db.$queryRaw`SELECT last_id, stored FROM f27_store_lineups(${turnId}::int, ${after}::int, ${portion}::int)`;
    stored += Number(rows[0]?.stored ?? 0);
    after = rows[0]?.last_id ?? null;
  }
  await db.$queryRaw`SELECT f27_finish_lineups(${turnId}::int)::text`;
  return stored;
}

/** The whole lock: the statuses, then the lineups. Idempotent. Returns the number of new snapshots. */
export async function lockTurn(db: Db, turnId: number): Promise<number> {
  await closeTurn(db, turnId);
  return storeLineups(db, turnId);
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
  await Promise.all(['public:', 'market:', 'rank:', 'rank-before:', 'live:'].map((prefix) => invalidate(prefix)));
}
