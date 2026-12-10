import { loadConfig } from '../config.js';
import { prisma } from '../db.js';
import { DEFAULT_COMPETITION } from '../game/rules.js';
import { cached } from '../lib/cache.js';

export interface PublicTeam {
  code: string;
  name: string;
}

/** The game's season: game_settings.season_code, or SEASON_CODE while the settings are unsaved. */
export async function currentSeason(): Promise<string> {
  const settings = await prisma.gameSettings.findUnique({ where: { competition: DEFAULT_COMPETITION }, select: { seasonCode: true } });
  return settings?.seasonCode ?? loadConfig(process.env, []).seasonCode;
}

/** Teams with a roster in the current season, by name. Cached for 10 minutes. */
export async function seasonTeams(): Promise<PublicTeam[]> {
  const season = await currentSeason();
  return cached(`public:teams:${season}`, 600, async () => {
    const rows = await prisma.elgTeam.findMany({
      where: { rosters: { some: { seasonCode: season } } },
      select: { code: true, name: true },
      orderBy: { name: 'asc' },
    });
    return rows;
  });
}

export async function isSeasonTeam(code: string): Promise<boolean> {
  return (await seasonTeams()).some((t) => t.code === code);
}
