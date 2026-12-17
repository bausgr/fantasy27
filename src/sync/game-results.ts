import type { EuroleagueApi } from '../euroleague/client.js';
import type { Db } from '../db.js';
import { gameResultChanged, mapGameResult } from './mappers.js';

export interface GameResultsResult {
  /** Games in the v2 list. */
  total: number;
  /** Rows whose tip-off, scores, OT or status changed. */
  updated: number;
  /** Locked rows left alone (the admin's values stay until unlocked). */
  locked: number;
  /** v2 games with no elg_games row yet (the schedule sync adds them; picked up next run). */
  unknown: string[];
}

/**
 * One call per sync run: fills tip_off_at, local_time_zone, home/away_score, overtimes, home/away_ot_points and game_status
 * on elg_games whenever a value differs. Runs after syncGames so new games exist.
 */
export async function syncGameResults(db: Db, api: EuroleagueApi, seasonCode: string): Promise<GameResultsResult> {
  const items = await api.getSeasonGames(seasonCode);
  const stored = new Map(
    (
      await db.elgGame.findMany({
        where: { seasonCode },
        select: {
          gameCode: true,
          locked: true,
          tipOffAt: true,
          localTimeZone: true,
          homeScore: true,
          awayScore: true,
          overtimes: true,
          homeOtPoints: true,
          awayOtPoints: true,
          gameStatus: true,
        },
      })
    ).map((row) => [row.gameCode, row]),
  );

  const unknown: string[] = [];
  let locked = 0;
  const updates = [];
  for (const item of items) {
    const row = stored.get(item.identifier);
    if (!row) {
      unknown.push(item.identifier);
      continue;
    }
    const next = mapGameResult(item);
    if (!gameResultChanged(row, next)) continue;
    if (row.locked) {
      locked += 1;
      continue;
    }
    updates.push(db.elgGame.update({ where: { gameCode: item.identifier }, data: next }));
  }
  if (updates.length > 0) await db.$transaction(updates);
  return { total: items.length, updated: updates.length, locked, unknown };
}
