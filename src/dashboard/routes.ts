import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db.js';
import { requireAdmin, requireAuth } from '../auth/middleware.js';
import { ACTIVE_TEAM, DEFAULT_COMPETITION } from '../game/rules.js';
import { seasonCode } from '../lib/http.js';

/** GET /api/seasons and GET /api/dashboard. */
export const dashboardRouter = Router();
dashboardRouter.use(['/seasons', '/dashboard'], requireAuth, requireAdmin);

dashboardRouter.get('/seasons', async (_req, res) => {
  const rows = await prisma.elgGame.groupBy({ by: ['seasonCode'], orderBy: { seasonCode: 'desc' } });
  res.json(rows.map((row) => row.seasonCode));
});

const dashboardQuery = z.object({ season: seasonCode });
const MIN_GAMES = 3;

dashboardRouter.get('/dashboard', async (req, res) => {
  const q = dashboardQuery.safeParse(req.query);
  if (!q.success) {
    res.status(400).json({ error: 'Choose a season.' });
    return;
  }
  const season = q.data.season;

  const [played, remaining, lastSync, nextGame, lockedCounts, topRows, recent] = await Promise.all([
    prisma.elgGame.count({ where: { seasonCode: season, played: true } }),
    prisma.elgGame.count({ where: { seasonCode: season, played: false } }),
    prisma.elgGame.aggregate({ where: { seasonCode: season }, _max: { statsSyncedAt: true } }),
    prisma.elgGame.findFirst({
      where: { seasonCode: season, played: false },
      orderBy: [{ date: 'asc' }, { game: 'asc' }],
      select: { gameday: true, date: true },
    }),
    Promise.all([
      prisma.elgTeam.count({ where: { locked: true } }),
      prisma.elgPlayer.count({ where: { locked: true } }),
      prisma.elgSeasonRoster.count({ where: { locked: true, seasonCode: season } }),
      prisma.elgGame.count({ where: { locked: true, seasonCode: season } }),
      prisma.elgPlayerGameStat.count({ where: { locked: true, game: { seasonCode: season } } }),
    ]),
    // Average PIR over games actually played (time_played > 0), minimum MIN_GAMES games.
    prisma.$queryRaw<{ code: string; name: string; team: string; games: bigint; points: number; valuation: number }[]>`
      SELECT p.code, p.name, s.team_code AS team, COUNT(*) AS games,
             ROUND(AVG(s.points)::numeric, 1)::float8 AS points,
             ROUND(AVG(s.valuation)::numeric, 1)::float8 AS valuation
      FROM elg_player_game_stats s
      JOIN elg_games g ON g.game_code = s.game_code
      JOIN elg_players p ON p.code = s.player_code
      WHERE g.season_code = ${season} AND s.time_played > 0
      GROUP BY p.code, p.name, s.team_code
      HAVING COUNT(*) >= ${MIN_GAMES}
      ORDER BY valuation DESC, points DESC
      LIMIT 5`,
    prisma.elgGame.findMany({
      where: { seasonCode: season, played: true },
      orderBy: [{ date: 'desc' }, { game: 'desc' }],
      take: 5,
      select: { gameCode: true, date: true, gameday: true, round: true, homeCode: true, awayCode: true },
    }),
  ]);

  const sums = await prisma.elgPlayerGameStat.groupBy({
    by: ['gameCode', 'isHome'],
    where: { gameCode: { in: recent.map((g) => g.gameCode) } },
    _sum: { points: true },
    orderBy: { gameCode: 'asc' },
  });
  const score = (gameCode: string, isHome: boolean) =>
    sums.find((s) => s.gameCode === gameCode && s.isHome === isHome)?._sum.points ?? null;
  const [teams, players, rosters, games, statLines] = lockedCounts;
  const [game, scoreCheck, newMessages, userteamsTotal, userteamsComplete] = await Promise.all([
    gameState(season),
    scoreMismatches(season),
    prisma.contactMessage.count({ where: { status: 'NEW' } }),
    prisma.userteam.count({ where: { ...ACTIVE_TEAM, competition: DEFAULT_COMPETITION, seasonCode: season } }),
    prisma.userteam.count({ where: { ...ACTIVE_TEAM, competition: DEFAULT_COMPETITION, seasonCode: season, firstSavedAt: { not: null } } }),
  ]);

  res.json({
    game,
    scoreCheck,
    newMessages,
    userteams: { total: userteamsTotal, complete: userteamsComplete },
    season,
    games: { played, remaining, total: played + remaining, next: nextGame },
    lastSyncAt: lastSync._max.statsSyncedAt,
    locked: { teams, players, rosters, games, statLines, total: teams + players + rosters + games + statLines },
    topPlayers: topRows.map((row) => ({ ...row, games: Number(row.games) })),
    topMinGames: MIN_GAMES,
    recentGames: recent.map((g) => ({ ...g, homeScore: score(g.gameCode, true), awayScore: score(g.gameCode, false) })),
  });
});

const SCORE_CHECK_LIMIT = 10;

/**
 * Played games whose stored score (v2 games list) differs from the sum of the players' points.
 * Games without stored stat lines are not compared.
 */
async function scoreMismatches(season: string) {
  const rows = await prisma.$queryRaw<
    { gameCode: string; homeScore: number; awayScore: number; summedHome: number; summedAway: number; total: number }[]
  >`
    WITH sums AS (
      SELECT game_code,
             COALESCE(SUM(points) FILTER (WHERE is_home), 0)::int AS home,
             COALESCE(SUM(points) FILTER (WHERE NOT is_home), 0)::int AS away
      FROM elg_player_game_stats
      GROUP BY game_code
    )
    SELECT g.game_code AS "gameCode", g.home_score AS "homeScore", g.away_score AS "awayScore",
           s.home AS "summedHome", s.away AS "summedAway", (COUNT(*) OVER ())::int AS total
    FROM elg_games g
    JOIN sums s ON s.game_code = g.game_code
    WHERE g.season_code = ${season} AND g.played
      AND g.home_score IS NOT NULL AND g.away_score IS NOT NULL
      AND (g.home_score <> s.home OR g.away_score <> s.away)
    ORDER BY g.game_code
    LIMIT ${SCORE_CHECK_LIMIT}`;
  return { count: rows[0]?.total ?? 0, games: rows.map(({ total: _total, ...row }) => row) };
}

/**
 * The game's status (set by hand for now: the automatic lock and Turn completion come in a later phase)
 * and the next Turn lock time of the viewed season.
 */
async function gameState(season: string) {
  const settings = await prisma.gameSettings.findUnique({
    where: { competition: DEFAULT_COMPETITION },
    select: { status: true, statusChangedAt: true, seasonCode: true },
  });
  const nextTurn = await prisma.turn.findFirst({
    where: { competition: DEFAULT_COMPETITION, round: { seasonCode: season }, lockAt: { gt: new Date() }, status: { not: 'COMPLETED' } },
    orderBy: { lockAt: 'asc' },
    select: { id: true, number: true, lockAt: true, round: { select: { number: true, name: true } } },
  });
  return {
    configured: settings !== null,
    seasonCode: settings?.seasonCode ?? null,
    status: settings?.status ?? null,
    statusChangedAt: settings?.statusChangedAt ?? null,
    nextLock: nextTurn,
  };
}
