import type { EuroleagueApi } from '../euroleague/client.js';
import type { Db } from '../db.js';
import { describeError, type SyncFailure } from './errors.js';
import { lockedPlayerCodes } from './locks.js';
import { mapPlayer, mapStatLine, withoutKeys } from './mappers.js';

export interface StatsResult {
  pending: number;
  stored: number;
  rows: number;
  /** Games with no stats yet (204/404/empty); retried on the next run. */
  skipped: string[];
  /** Games whose request or write failed; retried on the next run. */
  failed: SyncFailure[];
}

/** Optional progress callback (the EuroLeague API page's jobs): games done out of the total. */
export type SyncProgress = (done: number, total: number) => Promise<void> | void;

export interface StatsGame {
  gameCode: string;
  game: number;
  homeCode: string;
  awayCode: string;
}

/**
 * Fetches one game's stats and stores them (players, stat lines, `stats_synced_at`) in one transaction. Locked
 * players and lines keep their edits. Returns the number of lines stored, or null when the API has none yet.
 * Used by the sync, by the live poller after a game's grace period and by "Re-fetch final stats".
 */
export async function syncGameStats(db: Db, api: EuroleagueApi, seasonCode: string, game: StatsGame): Promise<number | null> {
  const stats = await api.getGameStats(seasonCode, game.game);
  const sides = stats
    ? [
        { lines: stats.local.players, teamCode: game.homeCode, isHome: true },
        { lines: stats.road.players, teamCode: game.awayCode, isHome: false },
      ]
    : [];
  const lines = sides.flatMap((side) => side.lines.map((line) => ({ ...side, line })));
  if (lines.length === 0) return null;

  const people = new Map(lines.map(({ line }) => [line.player.person.code, mapPlayer(line.player.person)]));
  const lockedPlayers = await lockedPlayerCodes(db, [...people.keys()]);
  const lockedLines = new Set(
    (
      await db.elgPlayerGameStat.findMany({
        where: { gameCode: game.gameCode, locked: true },
        select: { playerCode: true },
      })
    ).map((row) => row.playerCode),
  );
  await db.$transaction([
    ...[...people.values()].map((player) =>
      db.elgPlayer.upsert({
        where: { code: player.code },
        create: player,
        update: lockedPlayers.has(player.code) ? {} : withoutKeys(player, ['code']),
      }),
    ),
    ...lines.map(({ line, teamCode, isHome }) => {
      const row = mapStatLine(line, game.gameCode, teamCode, isHome);
      return db.elgPlayerGameStat.upsert({
        where: { gameCode_playerCode: { gameCode: row.gameCode, playerCode: row.playerCode } },
        create: row,
        update: lockedLines.has(row.playerCode) ? {} : withoutKeys(row, ['gameCode', 'playerCode']),
      });
    }),
    db.elgGame.update({ where: { gameCode: game.gameCode }, data: { statsSyncedAt: new Date() } }),
  ]);
  return lines.length;
}

/**
 * Fetches stats only for played games whose stats are not stored yet. Locked players and lines keep their edits.
 * One game failing never stops the others: it is reported and retried next run.
 */
export async function syncStats(db: Db, api: EuroleagueApi, seasonCode: string, progress?: SyncProgress): Promise<StatsResult> {
  const pending = await db.elgGame.findMany({
    where: { seasonCode, played: true, statsSyncedAt: null },
    orderBy: { game: 'asc' },
    select: { gameCode: true, game: true, homeCode: true, awayCode: true },
  });

  const result: StatsResult = { pending: pending.length, stored: 0, rows: 0, skipped: [], failed: [] };
  for (const [index, game] of pending.entries()) {
    try {
      const rows = await syncGameStats(db, api, seasonCode, game);
      if (rows === null) {
        result.skipped.push(game.gameCode);
        console.warn(`  ${game.gameCode}: no stats yet, will retry next run`);
      } else {
        result.stored++;
        result.rows += rows;
      }
    } catch (error) {
      const failure = { item: `game ${game.gameCode}`, message: describeError(error) };
      result.failed.push(failure);
      console.error(`  ${failure.item} failed, will retry next run: ${failure.message}`);
    }

    if ((index + 1) % 25 === 0 || index + 1 === pending.length) {
      console.log(`  stats: ${index + 1}/${pending.length} games processed`);
    }
    await progress?.(index + 1, pending.length);
  }
  return result;
}
