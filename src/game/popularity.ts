// Popularity: the share of saved teams that hold a player, stored in players.picked_pct, so the players list and the
// pop-up read a column instead of counting the teams each time. One statement counts all players (about 0.3 s at
// 150,000 teams). Runs every hour from the tick (game_settings.popularity_at keeps the last run: memory isn't kept
// between runs on Vercel), after each lock, and from the panel's Refresh now.
import type { Db } from '../db.js';
import { simulationRunning } from '../jobs/runner.js';
import { invalidate } from '../lib/cache.js';
import { DEFAULT_COMPETITION } from './rules.js';

export const POPULARITY_EVERY_MS = 60 * 60_000;
/** The advisory lock key of a refresh (any fixed bigint; taken: 4627001 the tick, 4627002 deleting a team, 4627003 leagues). */
const POPULARITY_LOCK_KEY = 4_627_004;

export interface PopularityResult {
  /** Players whose number changed. */
  changed: number;
  at: Date;
}

/**
 * Counts and stores every player's popularity. Null when nothing was done: another refresh is running, or, without
 * `force`, the last one is less than an hour old or a simulation step is at work. Leaves `locked` and `updated_at`
 * alone: it is not an edit.
 */
export async function refreshPopularity(db: Db, options: { force?: boolean; now?: Date } = {}): Promise<PopularityResult | null> {
  const now = options.now ?? new Date();
  const due = new Date(now.getTime() - POPULARITY_EVERY_MS);
  if (!options.force) {
    const settings = await db.gameSettings.findUnique({ where: { competition: DEFAULT_COMPETITION }, select: { popularityAt: true } });
    if (!settings || (settings.popularityAt && settings.popularityAt > due) || (await simulationRunning(db, now))) return null;
  }
  const result = await db.$transaction(
    async (tx) => {
      const [lock] = await tx.$queryRaw<{ locked: boolean }[]>`SELECT pg_try_advisory_xact_lock(${POPULARITY_LOCK_KEY}::bigint) AS locked`;
      if (!lock?.locked) return null;
      const settings = await tx.gameSettings.findUnique({ where: { competition: DEFAULT_COMPETITION }, select: { seasonCode: true, popularityAt: true } });
      // Another server may have done it between the check above and the lock.
      if (!settings || (!options.force && settings.popularityAt && settings.popularityAt > due)) return null;
      // It gives way: shorter than Postgres's deadlock check (1 s), so a completing Turn that writes prices never loses to it.
      await tx.$executeRaw`SET LOCAL lock_timeout = '500ms'`;
      // As the engine's functions: with old table statistics a nested loop over every team would never end.
      await tx.$executeRaw`SET LOCAL enable_nestloop = off`;
      const changed = await tx.$executeRaw`
        WITH held AS (
          SELECT s.player_id, count(*) AS n
            FROM userteam_slots s
            JOIN userteams u ON u.id = s.userteam_id
           WHERE u.competition = ${DEFAULT_COMPETITION} AND u.season_code = ${settings.seasonCode}
             AND u.first_saved_at IS NOT NULL AND u.deactivated_at IS NULL
           GROUP BY s.player_id
        ), teams AS (
          SELECT count(*) AS n
            FROM userteams
           WHERE competition = ${DEFAULT_COMPETITION} AND season_code = ${settings.seasonCode}
             AND first_saved_at IS NOT NULL AND deactivated_at IS NULL
        ), pct AS (
          SELECT p.id, coalesce(round(100.0 * h.n / nullif(t.n, 0)), 0)::smallint AS v
            FROM players p
           CROSS JOIN teams t
            LEFT JOIN held h ON h.player_id = p.id
           WHERE p.competition = ${DEFAULT_COMPETITION} AND p.season_code = ${settings.seasonCode}
        )
        UPDATE players p SET picked_pct = pct.v
          FROM pct
         WHERE p.id = pct.id AND p.picked_pct <> pct.v`;
      await tx.$executeRaw`UPDATE game_settings SET popularity_at = ${now} WHERE competition = ${DEFAULT_COMPETITION}`;
      return { changed, at: now };
    },
    { maxWait: 5_000, timeout: 30_000 },
  );
  if (result && result.changed > 0) await invalidate('market:');
  return result;
}

/** The same where it is a side task (after a tick, after a lock): a failure is logged and the next run tries again. */
export async function tryRefreshPopularity(db: Db, options: { force?: boolean } = {}): Promise<void> {
  try {
    const done = await refreshPopularity(db, options);
    if (done && done.changed > 0) console.log(`Popularity: ${done.changed} players changed`);
  } catch (error) {
    console.error('Popularity refresh failed:', error instanceof Error ? error.message.split('\n').filter(Boolean).at(-1) : error);
  }
}
