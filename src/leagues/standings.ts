// Reading leagues: the public list, one league's standings and the leagues of a team. Points are the team's season
// total less points_before (0 until the league's first Round is the current one); equal points: the better Global
// League rank, then the older team. That order is written once (POINTS, ORDER) for the page and for one team's rank.
import { prisma } from '../db.js';
import { Prisma } from '../generated/prisma/client.js';
import { DEFAULT_COMPETITION } from '../game/rules.js';
import { cached } from '../lib/cache.js';
import { NotFound } from '../lib/errors.js';
import { pageInfo } from '../lib/http.js';
import { isAllowedImageUrl } from '../shared/images.js';
import { formatCode, LEAGUES_PAGE_SIZE, type LeagueStanding, type LeagueView, type PublicLeagues, type TeamLeague } from '../shared/leagues.js';
import { teamTag } from '../shared/userteams.js';
import { ownerName } from '../userteams/view-routes.js';
import { LeagueNotFound } from './members.js';
import { currentSeason, hasStarted, seasonRounds } from './rounds.js';

const TTL = 60;
const NO_RANK = 2_147_483_647;

/** Aliases m = league_members, u = userteams. */
const POINTS = Prisma.sql`(CASE WHEN m.points_before IS NULL THEN 0 ELSE u.season_score - m.points_before END)`;
const MEMBERS = Prisma.sql`league_members m JOIN userteams u ON u.id = m.userteam_id AND u.deactivated_at IS NULL`;

/** Has the Round with this id started? One read of the season's Rounds for all the leagues of an answer. */
async function startedRounds(seasonCode: string): Promise<(roundId: number) => boolean> {
  const [{ currentNumber, seasonCode: playing }, rounds] = await Promise.all([currentSeason(prisma), seasonRounds(prisma, seasonCode)]);
  // A league of an earlier season has always started.
  const started = new Set(rounds.filter((r) => playing !== seasonCode || hasStarted(r, currentNumber)).map((r) => r.id));
  return (roundId) => started.has(roundId);
}

export async function publicLeagues(q: { search?: string; hideFull: boolean; page: number }, userId: number | null): Promise<PublicLeagues> {
  const { seasonCode } = await currentSeason(prisma);
  const where: Prisma.LeagueWhereInput = {
    competition: DEFAULT_COMPETITION,
    seasonCode,
    visibility: 'PUBLIC',
    deletedAt: null,
    hiddenAt: null,
    ...(q.search && { name: { contains: q.search, mode: 'insensitive' } }),
    ...(q.hideFull && { OR: [{ maxTeams: null }, { memberCount: { lt: prisma.league.fields.maxTeams } }] }),
  };
  const [total, leagues, started] = await Promise.all([
    prisma.league.count({ where }),
    prisma.league.findMany({
      where,
      orderBy: [{ memberCount: 'desc' }, { id: 'asc' }],
      skip: (q.page - 1) * LEAGUES_PAGE_SIZE,
      take: LEAGUES_PAGE_SIZE,
      select: { id: true, name: true, firstRoundId: true, firstRound: { select: { number: true } }, memberCount: true, maxTeams: true },
    }),
    startedRounds(seasonCode),
  ]);
  const mine =
    userId === null || leagues.length === 0
      ? []
      : await prisma.leagueMember.findMany({ where: { userId, leftAt: null, leagueId: { in: leagues.map((l) => l.id) } }, select: { leagueId: true } });
  return {
    items: leagues.map((l) => ({
      id: l.id,
      name: l.name,
      firstRound: l.firstRound.number,
      started: started(l.firstRoundId),
      teams: l.memberCount,
      maxTeams: l.maxTeams,
      mine: mine.some((m) => m.leagueId === l.id),
    })),
    ...pageInfo(total, q.page, LEAGUES_PAGE_SIZE),
  };
}

interface Place {
  member_id: number;
  points: Prisma.Decimal;
  rank: number;
  best: Prisma.Decimal;
}

/** Points, rank and the first place's points for some memberships: counts the teams above, without sorting the league. */
async function places(memberIds: number[]): Promise<Map<number, Place>> {
  if (memberIds.length === 0) return new Map();
  const rows = await prisma.$queryRaw<Place[]>`
    WITH mine AS MATERIALIZED (
      SELECT m.id AS member_id, m.league_id, ${POINTS} AS points, coalesce(u.global_rank, ${NO_RANK}::int) AS global_rank, u.id AS team_id
        FROM ${MEMBERS} WHERE m.id = ANY(${memberIds}::int[]) AND m.left_at IS NULL)
    SELECT mine.member_id, mine.points, x.rank, x.best
      FROM mine CROSS JOIN LATERAL (
        SELECT (1 + count(*) FILTER (WHERE ${POINTS} > mine.points
                   OR (${POINTS} = mine.points AND (coalesce(u.global_rank, ${NO_RANK}::int), u.id) < (mine.global_rank, mine.team_id))))::int AS rank,
               max(${POINTS}) AS best
          FROM ${MEMBERS} WHERE m.league_id = mine.league_id AND m.left_at IS NULL) x`;
  return new Map(rows.map((r) => [r.member_id, r]));
}

/** The leagues a team is in, the oldest stay first. */
export async function teamLeagues(teamId: number): Promise<TeamLeague[]> {
  const stays = await prisma.leagueMember.findMany({
    where: { userteamId: teamId, leftAt: null },
    orderBy: [{ joinedAt: 'asc' }, { id: 'asc' }],
    select: { id: true, league: { select: { id: true, name: true, visibility: true, seasonCode: true, firstRoundId: true, firstRound: { select: { number: true } }, memberCount: true } } },
  });
  const first = stays[0];
  if (!first) return [];
  // One team, one season.
  const started = await startedRounds(first.league.seasonCode);
  const ranks = await places(stays.filter((s) => started(s.league.firstRoundId)).map((s) => s.id));
  return stays.map(({ id, league }) => ({
    id: league.id,
    name: league.name,
    visibility: league.visibility,
    firstRound: league.firstRound.number,
    started: started(league.firstRoundId),
    rank: ranks.get(id)?.rank ?? null,
    teams: league.memberCount,
  }));
}

interface TableRow {
  member_id: number;
  team_id: number;
  rank: number;
  points: Prisma.Decimal | string;
  total: number;
  name: string;
  first_name: string | null;
  last_name: string | null;
  user_name: string;
  code: string | null;
  tv_code: string | null;
  crest_url: string | null;
}

/** One page of the ranking, by total or by one Round. A search (team or owner as shown, see `ownerName`) filters after the ranking: the rank is the place in the league. */
async function table(leagueId: number, roundId: number | null, search: string | undefined, page: number): Promise<{ items: LeagueStanding[]; total: number }> {
  const ranked =
    roundId === null
      ? Prisma.sql`
          SELECT m.id AS member_id, u.id AS team_id, ${POINTS} AS points,
                 (row_number() OVER (ORDER BY ${POINTS} DESC, u.global_rank ASC NULLS LAST, u.id))::int AS rank
            FROM ${MEMBERS} WHERE m.league_id = ${leagueId}::int AND m.left_at IS NULL`
      : Prisma.sql`
          SELECT m.id AS member_id, u.id AS team_id, ur.score AS points, (row_number() OVER (ORDER BY ur.rank, u.id))::int AS rank
            FROM ${MEMBERS} JOIN userteam_rounds ur ON ur.userteam_id = u.id AND ur.round_id = ${roundId}::int AND ur.rank IS NOT NULL
           WHERE m.league_id = ${leagueId}::int AND m.left_at IS NULL`;
  const like = search ? `%${search}%` : null;
  const rows = await prisma.$queryRaw<TableRow[]>`
    WITH ranked AS (${ranked}),
    found AS (
      SELECT r.member_id, r.team_id, r.rank, r.points, (count(*) OVER ())::int AS total
        FROM ranked r
        ${like === null ? Prisma.empty : Prisma.sql`JOIN userteams t ON t.id = r.team_id JOIN users o ON o.id = t.user_id
       WHERE t.name ILIKE ${like} OR coalesce(nullif(btrim(concat_ws(' ', o.first_name, o.last_name)), ''), o.name) ILIKE ${like}`}
       ORDER BY r.rank LIMIT ${LEAGUES_PAGE_SIZE}::int OFFSET ${(page - 1) * LEAGUES_PAGE_SIZE}::int)
    SELECT f.*, t.name, o.first_name, o.last_name, o.name AS user_name, e.code, e.tv_code, e.crest_url
      FROM found f JOIN userteams t ON t.id = f.team_id JOIN users o ON o.id = t.user_id
      LEFT JOIN elg_teams e ON e.code = t.favourite_team_code
     ORDER BY f.rank`;
  return {
    total: rows[0]?.total ?? 0,
    items: rows.map((r) => ({
      memberId: r.member_id,
      teamId: r.team_id,
      rank: r.rank,
      name: r.name,
      ownerName: ownerName({ firstName: r.first_name, lastName: r.last_name, name: r.user_name }),
      favouriteTeamTag: r.code === null ? null : teamTag({ code: r.code, tvCode: r.tv_code }),
      crestUrl: isAllowedImageUrl(r.crest_url) ? r.crest_url : null,
      points: Number(r.points),
    })),
  };
}

export async function leagueView(leagueId: number, userId: number | null, q: { scope: 'total' | 'round'; round?: number; search?: string; page: number }): Promise<LeagueView> {
  const league = await prisma.league.findFirst({ where: { id: leagueId, deletedAt: null }, include: { firstRound: { select: { number: true } } } });
  const member = league && userId !== null ? await prisma.leagueMember.findFirst({ where: { leagueId, userId, leftAt: null }, select: { id: true, userteamId: true } }) : null;
  // Private and hidden leagues: only for their members. Checked before anything is read from the cache.
  if (!league || (!member && (league.visibility !== 'PUBLIC' || league.hiddenAt !== null))) throw new LeagueNotFound();

  // The key holds the last change of the league, so a new member or a new first Round shows at once.
  const prefix = `rank:league:${league.id}:${league.updatedAt.getTime()}`;
  const played = await cached(`${prefix}:rounds`, TTL, async () => {
    const rounds = await prisma.round.findMany({
      where: { competition: league.competition, seasonCode: league.seasonCode, number: { gte: league.firstRound.number }, userteamRounds: { some: { rank: { not: null } } } },
      orderBy: { number: 'asc' },
      select: { id: true, number: true, name: true, status: true },
    });
    return rounds.map((r) => ({ id: r.id, number: r.number, name: r.name, provisional: r.status !== 'COMPLETED' }));
  });
  const round = q.scope === 'total' ? null : ((q.round === undefined ? played.at(-1) : played.find((r) => r.number === q.round)) ?? null);
  if (q.scope === 'round' && q.round !== undefined && !round) throw new NotFound('This Round has no points in this league.');

  const load = () => table(league.id, round?.id ?? null, q.search, q.page);
  const [started, mine, standings] = await Promise.all([
    startedRounds(league.seasonCode),
    member ? places([member.id]) : null,
    q.scope === 'round' && !round ? { items: [], total: 0 } : q.search ? load() : cached(`${prefix}:${round?.number ?? 'total'}:${q.page}`, TTL, load),
  ]);
  const place = member && mine?.get(member.id);
  const hasBegun = started(league.firstRoundId);
  const owner = userId !== null && league.ownerUserId === userId;
  // A page past the last one has no row to carry the count: the league's own is the total then.
  const total = standings.total || (q.scope === 'total' && !q.search ? league.memberCount : 0);
  return {
    id: league.id,
    name: league.name,
    visibility: league.visibility,
    firstRound: league.firstRound.number,
    started: hasBegun,
    maxTeams: league.maxTeams,
    teams: league.memberCount,
    rounds: played.map(({ number, name }) => ({ number, name })),
    you:
      member && place && member.userteamId !== null
        ? {
            memberId: member.id,
            teamId: member.userteamId,
            owner,
            rank: hasBegun ? place.rank : null,
            points: Number(place.points),
            toFirst: Number(new Prisma.Decimal(place.best).minus(place.points)),
          }
        : null,
    code: owner && league.joinCode ? formatCode(league.joinCode) : null,
    scope: q.scope,
    round: round && { number: round.number, name: round.name, provisional: round.provisional },
    items: standings.items,
    ...pageInfo(total, q.page, LEAGUES_PAGE_SIZE),
  };
}
