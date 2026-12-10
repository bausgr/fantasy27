import type { EuroleagueApi } from '../euroleague/client.js';
import type { Db } from '../db.js';
import { mapTeam, withoutKeys } from './mappers.js';

/** Upserts the season's clubs (locked teams keep their panel edits); returns their codes. */
export async function syncTeams(db: Db, api: EuroleagueApi, seasonCode: string): Promise<string[]> {
  const clubs = await api.getClubs(seasonCode);
  if (clubs.length === 0) console.warn(`  no clubs returned for ${seasonCode}: rosters will be skipped`);
  const locked = new Set(
    (await db.elgTeam.findMany({ where: { locked: true }, select: { code: true } })).map((team) => team.code),
  );
  await db.$transaction(
    clubs.map((club) => {
      const data = mapTeam(club);
      return db.elgTeam.upsert({
        where: { code: data.code },
        create: data,
        update: locked.has(data.code) ? {} : withoutKeys(data, ['code']),
      });
    }),
  );
  return clubs.map((club) => club.code);
}
