import type { EuroleagueApi } from '../euroleague/client.js';
import type { Db } from '../db.js';
import { describeError, type SyncFailure } from './errors.js';
import { lockedPlayerCodes } from './locks.js';
import { mapPlayer, mapRosterEntry, STORED_ROSTER_TYPES, withoutKeys } from './mappers.js';
import type { SyncProgress } from './stats.js';

export interface RostersResult {
  rows: number;
  failed: SyncFailure[];
}

/**
 * Upserts players/head coaches and their roster stints for every club.
 * Locked players and stints keep their panel edits. A club that fails is reported and the others still sync.
 */
export async function syncRosters(
  db: Db,
  api: EuroleagueApi,
  seasonCode: string,
  teamCodes: readonly string[],
  progress?: SyncProgress,
): Promise<RostersResult> {
  const result: RostersResult = { rows: 0, failed: [] };
  for (const [index, teamCode] of teamCodes.entries()) {
    try {
      const entries = (await api.getClubPeople(seasonCode, teamCode)).filter((entry) =>
        STORED_ROSTER_TYPES.has(entry.type),
      );
      const people = new Map(entries.map((entry) => [entry.person.code, mapPlayer(entry.person)]));
      const lockedPlayers = await lockedPlayerCodes(db, [...people.keys()]);
      const lockedStints = new Set(
        (
          await db.elgSeasonRoster.findMany({
            where: { locked: true, externalId: { in: entries.map((entry) => entry.externalId) } },
            select: { externalId: true },
          })
        ).map((row) => row.externalId),
      );

      await db.$transaction([
        ...[...people.values()].map((player) =>
          db.elgPlayer.upsert({
            where: { code: player.code },
            create: player,
            update: lockedPlayers.has(player.code) ? {} : withoutKeys(player, ['code']),
          }),
        ),
        ...entries.map((entry) => {
          const roster = mapRosterEntry(entry, seasonCode, teamCode);
          return db.elgSeasonRoster.upsert({
            where: { externalId: roster.externalId },
            create: roster,
            update: lockedStints.has(roster.externalId) ? {} : withoutKeys(roster, ['externalId']),
          });
        }),
      ]);
      result.rows += entries.length;
    } catch (error) {
      const failure = { item: `club ${teamCode} roster`, message: describeError(error) };
      result.failed.push(failure);
      console.error(`  ${failure.item} failed: ${failure.message}`);
    }
    await progress?.(index + 1, teamCodes.length);
  }
  return result;
}
