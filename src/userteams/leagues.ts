// The leagues inside the Global League (Chris, 2026-12-24): the managers of one country, and the teams of one
// favourite club. They have no tables of their own: a league is a filter on the season's active teams, and a team's
// rank in it is its place among them by Global League rank (or by Round rank), so ties fall the same way everywhere.
import { prisma } from '../db.js';
import { Prisma } from '../generated/prisma/client.js';
import { ACTIVE_TEAM, DEFAULT_COMPETITION } from '../game/rules.js';
import { cached } from '../lib/cache.js';
import { countryName } from '../shared/countries.js';
import type { RankingLeague } from '../shared/userteams.js';

export type LeagueKey = Pick<RankingLeague, 'kind' | 'code'>;

/** The season's active teams, of one league or all of them. */
export const leagueWhere = (seasonCode: string, league: LeagueKey | null) =>
  ({
    ...ACTIVE_TEAM,
    competition: DEFAULT_COMPETITION,
    seasonCode,
    ...(league?.kind === 'country' && { user: { countryCode: league.code } }),
    ...(league?.kind === 'club' && { favouriteTeamCode: league.code }),
  }) satisfies Prisma.UserteamWhereInput;

/** The league with the name to show. The code is a known one (COUNTRY_CODES, a club of the season). */
export async function leagueInfo(key: LeagueKey): Promise<RankingLeague> {
  if (key.kind === 'country') return { ...key, name: countryName(key.code) };
  const club = await prisma.elgTeam.findUnique({ where: { code: key.code }, select: { name: true, abbreviatedName: true } });
  return { ...key, name: club?.abbreviatedName ?? club?.name ?? key.code };
}

/** How many teams the league has: as many as the Rankings page lists. Cached 60 s with the rankings. */
export const leagueTotal = (seasonCode: string, league: LeagueKey | null): Promise<number> =>
  cached(`rank:total:${seasonCode}:${league ? `${league.kind}:${league.code}` : 'global'}`, 60, () => prisma.userteam.count({ where: leagueWhere(seasonCode, league) }));

/** A team's rank in the league: the teams of the league above it in the Global League, plus one. */
export async function leagueRank(seasonCode: string, league: LeagueKey, globalRank: number | null): Promise<number | null> {
  if (globalRank === null) return null;
  return (await prisma.userteam.count({ where: { ...leagueWhere(seasonCode, league), globalRank: { lt: globalRank } } })) + 1;
}

/** The ranks inside the league of the given teams: by season (roundId null) or by one Round's ranks. */
export async function leagueRanks(seasonCode: string, league: LeagueKey, roundId: number | null, teamIds: number[]): Promise<Map<number, number>> {
  if (teamIds.length === 0) return new Map();
  const member =
    league.kind === 'country'
      ? Prisma.sql`u.user_id IN (SELECT id FROM users WHERE country_code = ${league.code})`
      : Prisma.sql`u.favourite_team_code = ${league.code}`;
  const rank = roundId === null ? Prisma.sql`u.global_rank` : Prisma.sql`ur.rank`;
  const join = roundId === null ? Prisma.empty : Prisma.sql`JOIN userteam_rounds ur ON ur.userteam_id = u.id AND ur.round_id = ${roundId}`;
  const rows = await prisma.$queryRaw<{ id: number; league_rank: number }[]>`
    WITH league AS (
      SELECT u.id, (row_number() OVER (ORDER BY ${rank}))::int AS league_rank
        FROM userteams u ${join}
       WHERE u.competition = ${DEFAULT_COMPETITION} AND u.season_code = ${seasonCode} AND u.deactivated_at IS NULL
         AND ${member} AND ${rank} IS NOT NULL
    )
    SELECT id, league_rank FROM league WHERE id IN (${Prisma.join(teamIds)})`;
  return new Map(rows.map((r) => [r.id, r.league_rank]));
}
