// GET /api/userteams/:id/overview: the team overview page (rank, points, main leagues), and the live Round points it
// shares with the list of own teams. The caller has checked that the team is the user's own.
import { prisma } from '../db.js';
import { lineupScores, turnScores } from '../engine/live-scores.js';
import { LINEUP_SELECT, lineupFrom } from '../game/lineup.js';
import { loadGameSettings } from '../game/settings-routes.js';
import { cached, shared } from '../lib/cache.js';
import { DEFAULT_COMPETITION } from '../game/rules.js';
import { teamLeagues } from '../leagues/standings.js';
import { isAllowedImageUrl } from '../shared/images.js';
import { teamTag, type LatestRound, type OverviewLeague, type TeamOverview } from '../shared/userteams.js';
import { leagueInfo, leagueRank, leagueTotal, type LeagueKey } from './leagues.js';
import { isSaved, type UserteamRow } from './state.js';

/** The stored Round score covers completed Turns; a live Turn adds its live points (as on the team page). */
export const roundWithLive = (stored: number | null, live: number | undefined) => (live === undefined ? stored : Math.round(((stored ?? 0) + live) * 10) / 10);

/** The stored season total covers completed Turns too: a live Turn adds its live points, so it moves with the Round's. */
export const seasonWithLive = (stored: number, live: number | null | undefined) => Math.round((stored + (live ?? 0)) * 10) / 10;

/**
 * The live points of the current Turn per team, while it is locked and not yet completed (its stored score comes
 * only at completion). Empty otherwise. Uses the same 60 s live cache as the team page.
 */
export async function liveTurnTotals(teamIds: number[], turnId: number | null): Promise<Map<number, number>> {
  const totals = new Map<number, number>();
  if (turnId === null || teamIds.length === 0) return totals;
  const turn = await prisma.turn.findUnique({ where: { id: turnId }, select: { status: true } });
  if (turn?.status !== 'LOCKED') return totals;
  const [scores, snapshots] = await Promise.all([
    turnScores(turnId),
    prisma.userteamTurn.findMany({ where: { turnId, userteamId: { in: teamIds } }, select: { userteamId: true, ...LINEUP_SELECT } }),
  ]);
  for (const snap of snapshots ?? []) {
    const { total } = lineupScores(lineupFrom(snap), scores);
    if (total !== null) totals.set(snap.userteamId, total);
  }
  return totals;
}

/** Reads a team's latest Rounds with a stored score, newest first: `take: 2` for `latestWithLive` (the second for the rank change). */
export const LATEST_ROUND = {
  where: { score: { not: null } },
  orderBy: { round: { number: 'desc' } },
  select: { roundId: true, score: true, rank: true, final: true, round: { select: { number: true } } },
} as const;

type StoredRound = { roundId: number; score: unknown; rank: number | null; final: boolean; round: { number: number } };

/** The Round just before the team's latest one, if the team has points in it. */
const roundBefore = ([latest, before]: StoredRound[]) => (latest && before?.round.number === latest.round.number - 1 ? before : undefined);

/** The latest Round with points: the current one from its first points, until then the last one played. */
export function latestWithLive(
  rounds: StoredRound[],
  live: number | undefined,
  settings: { currentRoundId: number | null; currentRound?: { number: number } | null },
): LatestRound | null {
  const stored = rounds[0];
  const score = stored?.score == null ? null : Number(stored.score);
  if (live !== undefined && settings.currentRound) {
    const earlierTurns = stored?.roundId === settings.currentRoundId ? score : null;
    return { number: settings.currentRound.number, points: roundWithLive(earlierTurns, live)!, rank: null, live: true, final: false };
  }
  if (!stored || score === null) return null;
  const rankBefore = stored.rank === null ? null : roundBefore(rounds)?.rank;
  return { number: stored.round.number, points: score, rank: stored.rank, ...(rankBefore != null && { rankBefore }), live: false, final: stored.final };
}

/**
 * The Global League rank for each season total (in tenths) at the end of the Round before `round`. That rank
 * isn't stored, only the season total is: today's total less this Round's points. Teams with equal totals get the
 * middle rank of their group here (the tie-breaks of that time are gone), so a rank can be a few places off. The totals before a Round
 * don't change while it is played: one query over all teams, kept for an hour (cleared by the engine, e.g. a Reset).
 */
function ranksBefore(seasonCode: string, round: { id: number; number: number }): Promise<Map<number, number>> {
  const key = `rank-before:${seasonCode}:${round.id}`;
  return shared(key, async () => {
    const pairs = await cached(key, 3600, async () => {
      const rows = await prisma.$queryRaw<{ total: number; rank: number }[]>`
        SELECT (total * 10)::int AS total, (sum(count(*)) OVER (ORDER BY total DESC) - count(*) / 2)::int AS rank
          FROM (SELECT u.season_score - coalesce(ur.score, 0) AS total
                  FROM userteams u
                  JOIN rounds j ON j.id = u.joined_round_id AND j.number < ${round.number}
                  LEFT JOIN userteam_rounds ur ON ur.round_id = ${round.id} AND ur.userteam_id = u.id
                 WHERE u.competition = ${DEFAULT_COMPETITION} AND u.season_code = ${seasonCode}
                   AND u.deactivated_at IS NULL AND u.first_saved_at IS NOT NULL) before
         GROUP BY total`;
      return rows.map((r): [number, number] => [r.total, r.rank]);
    });
    return new Map(pairs);
  });
}

/** The team's Global League rank before its latest Round; nothing in Round 1 or without points in the Round before. */
export async function globalRankBefore(team: { seasonCode: string; seasonScore: unknown; globalRank: number | null }, rounds: StoredRound[]): Promise<number | undefined> {
  const latest = rounds[0];
  if (!latest || team.globalRank === null || !roundBefore(rounds)) return undefined;
  const ranks = await ranksBefore(team.seasonCode, { id: latest.roundId, number: latest.round.number });
  return ranks.get(Math.round((Number(team.seasonScore) - Number(latest.score)) * 10));
}

async function latestPoints(team: UserteamRow): Promise<{ round: LatestRound | null; seasonScore: number }> {
  const settings = await loadGameSettings();
  const [live, rounds] = await Promise.all([
    liveTurnTotals([team.id], settings.currentTurnId ?? null),
    prisma.userteamRound.findMany({ ...LATEST_ROUND, where: { ...LATEST_ROUND.where, userteamId: team.id }, take: 2 }),
  ]);
  return { round: latestWithLive(rounds, live.get(team.id), settings), seasonScore: seasonWithLive(Number(team.seasonScore), live.get(team.id)) };
}

async function mainLeagues(userId: number, team: UserteamRow): Promise<OverviewLeague[]> {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { countryCode: true } });
  const keys: LeagueKey[] = [
    ...(user?.countryCode ? [{ kind: 'country' as const, code: user.countryCode }] : []),
    ...(team.favouriteTeamCode ? [{ kind: 'club' as const, code: team.favouriteTeamCode }] : []),
  ];
  const [total, ...others] = await Promise.all([
    leagueTotal(team.seasonCode, null),
    ...keys.map(async (key) => {
      const [info, rank, teams] = await Promise.all([leagueInfo(key), leagueRank(team.seasonCode, key, team.globalRank), leagueTotal(team.seasonCode, key)]);
      return { ...info, rank, total: teams };
    }),
  ]);
  return [{ kind: 'global', code: null, name: 'Global League', rank: team.globalRank, total }, ...others];
}

export async function loadOverview(userId: number, team: UserteamRow): Promise<TeamOverview> {
  const [points, leagues, personalLeagues, club] = await Promise.all([
    latestPoints(team),
    mainLeagues(userId, team),
    teamLeagues(team.id),
    team.favouriteTeamCode ? prisma.elgTeam.findUnique({ where: { code: team.favouriteTeamCode }, select: { code: true, tvCode: true, crestUrl: true } }) : null,
  ]);
  return {
    team: {
      id: team.id,
      name: team.name,
      saved: isSaved(team),
      favouriteTeamTag: club ? teamTag(club) : null,
      crestUrl: isAllowedImageUrl(club?.crestUrl ?? null) ? club!.crestUrl : null,
    },
    ...points,
    leagues,
    personalLeagues,
  };
}
