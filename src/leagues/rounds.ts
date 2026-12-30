// Which Round a league may start in, whether it has started, and the points its members had before it.
import type { DbClient } from '../db.js';
import { DEFAULT_COMPETITION } from '../game/rules.js';

export interface RoundInfo {
  id: number;
  number: number;
  firstLock: Date | null;
  status: string;
}

export async function seasonRounds(db: DbClient, seasonCode: string): Promise<RoundInfo[]> {
  const rounds = await db.round.findMany({
    where: { competition: DEFAULT_COMPETITION, seasonCode },
    orderBy: { number: 'asc' },
    select: { id: true, number: true, status: true, turns: { where: { lockAt: { not: null } }, orderBy: { lockAt: 'asc' }, take: 1, select: { lockAt: true } } },
  });
  return rounds.map((r) => ({ id: r.id, number: r.number, status: r.status, firstLock: r.turns[0]?.lockAt ?? null }));
}

/** The season being played and its current Round's number, read fresh (a write must not trust the 60 s cache). */
export async function currentSeason(db: DbClient): Promise<{ seasonCode: string; currentNumber: number }> {
  const settings = await db.gameSettings.findUniqueOrThrow({ where: { competition: DEFAULT_COMPETITION }, select: { seasonCode: true, currentRound: { select: { number: true } } } });
  return { seasonCode: settings.seasonCode, currentNumber: settings.currentRound?.number ?? 1 };
}

/** A Round before the current one, a completed one, or one whose first lock time has passed. */
export const hasStarted = (round: Pick<RoundInfo, 'number' | 'firstLock' | 'status'>, currentNumber: number, now: Date = new Date()): boolean =>
  round.number < currentNumber || round.status === 'COMPLETED' || (round.firstLock !== null && round.firstLock <= now);

/** The current Round until its first lock, and every later one (Chris, 2026-12-31: never a past Round). */
export const startableRounds = (rounds: RoundInfo[], currentNumber: number, now: Date = new Date()): RoundInfo[] => rounds.filter((r) => !hasStarted(r, currentNumber, now));

/**
 * Fills points_before for the members that don't have it, in leagues whose first Round is the current one or an
 * earlier one: every Round before it is final then. Safe to repeat. One league (create, join, a new first Round) or
 * all (the ticker). The league rows are locked first, so a new first Round and the ticker can't mix. Returns the
 * number of members filled.
 */
export async function fillPointsBefore(db: DbClient, leagueId?: number): Promise<number> {
  return db.$executeRaw`
    WITH due AS MATERIALIZED (
      SELECT l.id, l.competition, l.season_code, f.number
        FROM leagues l
        JOIN rounds f ON f.id = l.first_round_id
        JOIN game_settings s ON s.competition = l.competition AND s.season_code = l.season_code
        JOIN rounds c ON c.id = s.current_round_id
       WHERE l.deleted_at IS NULL AND f.number <= c.number
         AND (${leagueId ?? null}::int IS NULL OR l.id = ${leagueId ?? null}::int)
         AND EXISTS (SELECT 1 FROM league_members m WHERE m.league_id = l.id AND m.points_before IS NULL AND m.left_at IS NULL)
       ORDER BY l.id
         FOR UPDATE OF l)
    UPDATE league_members m
       SET points_before = coalesce((SELECT sum(ur.score)
                                       FROM userteam_rounds ur JOIN rounds r ON r.id = ur.round_id
                                      WHERE ur.userteam_id = m.userteam_id AND r.competition = due.competition
                                        AND r.season_code = due.season_code AND r.number < due.number), 0)
      FROM due
     WHERE m.league_id = due.id AND m.points_before IS NULL AND m.left_at IS NULL`;
}
