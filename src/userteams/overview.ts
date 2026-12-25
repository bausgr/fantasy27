// GET /api/userteams/:id/overview: the team overview page (rank, points, main leagues), and the live Round points it
// shares with the list of own teams. The caller has checked that the team is the user's own.
import { prisma } from '../db.js';
import { lineupScores, turnScores, type Lineup } from '../engine/live-scores.js';
import { loadGameSettings } from '../game/settings-routes.js';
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
    prisma.userteamTurn.findMany({ where: { turnId, userteamId: { in: teamIds } }, select: { userteamId: true, lineup: true } }),
  ]);
  for (const snap of snapshots ?? []) {
    const { total } = lineupScores(snap.lineup as unknown as Lineup, scores);
    if (total !== null) totals.set(snap.userteamId, total);
  }
  return totals;
}

/** Reads a team's latest Round with a stored score; for `latestWithLive`. */
export const LATEST_ROUND = {
  where: { score: { not: null } },
  orderBy: { round: { number: 'desc' } },
  select: { roundId: true, score: true, rank: true, final: true, round: { select: { number: true } } },
} as const;

type StoredRound = { roundId: number; score: unknown; rank: number | null; final: boolean; round: { number: number } };

/** The latest Round with points: the current one from its first points, until then the last one played. */
export function latestWithLive(
  stored: StoredRound | null | undefined,
  live: number | undefined,
  settings: { currentRoundId: number | null; currentRound?: { number: number } | null },
): LatestRound | null {
  const score = stored?.score == null ? null : Number(stored.score);
  if (live !== undefined && settings.currentRound) {
    const earlierTurns = stored?.roundId === settings.currentRoundId ? score : null;
    return { number: settings.currentRound.number, points: roundWithLive(earlierTurns, live)!, rank: null, live: true, final: false };
  }
  return stored && score !== null ? { number: stored.round.number, points: score, rank: stored.rank, live: false, final: stored.final } : null;
}

async function latestPoints(team: UserteamRow): Promise<{ round: LatestRound | null; seasonScore: number }> {
  const settings = await loadGameSettings();
  const [live, latest] = await Promise.all([
    liveTurnTotals([team.id], settings.currentTurnId ?? null),
    prisma.userteamRound.findFirst({ ...LATEST_ROUND, where: { ...LATEST_ROUND.where, userteamId: team.id } }),
  ]);
  return { round: latestWithLive(latest, live.get(team.id), settings), seasonScore: seasonWithLive(Number(team.seasonScore), live.get(team.id)) };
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
  const [points, leagues, club] = await Promise.all([
    latestPoints(team),
    mainLeagues(userId, team),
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
  };
}
