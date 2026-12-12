// The market and the player card for the team builder (/api/public). Public sports data, no account data.
// Market: f27:market:E:{season}, 60 s. Player card: f27:market:card:{season}:{code}, 10 min. Both are cleared
// (prefix market:) by admin writes to the game settings, game players, Rounds and Turns and by the builds.
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db.js';
import { DEFAULT_COMPETITION } from '../game/rules.js';
import { baseScore, pirFromStats, round1, sideWon } from '../game/scoring.js';
import { loadGameSettings } from '../game/settings-routes.js';
import { cached } from '../lib/cache.js';
import { NotFound } from '../lib/errors.js';
import { isAllowedImageUrl } from '../shared/images.js';
import type { Market, MarketFixture, MarketPlayer, PlayerCard } from '../shared/userteams.js';
import { hotPlayerIds, playerSelect, toPlayerView } from '../userteams/state.js';

export const marketRouter = Router();

const MARKET_TTL = 60;
const CARD_TTL = 600;
/** An unknown code is remembered briefly, so repeated misses don't reach the database. */
const CARD_MISS_TTL = 60;
const LAST_GAMES = 5;
const NEXT_GAMES = 5;

const pirSelect = {
  points: true,
  totalRebounds: true,
  assistances: true,
  steals: true,
  blocksFavour: true,
  foulsReceived: true,
  turnovers: true,
  blocksAgainst: true,
  foulsCommited: true,
  fieldGoalsMade2: true,
  fieldGoalsAttempted2: true,
  fieldGoalsMade3: true,
  fieldGoalsAttempted3: true,
  freeThrowsMade: true,
  freeThrowsAttempted: true,
} as const;


/**
 * Average base score and games per player over the season's played games, in one aggregate query (the market
 * stays cheap without a cache). Same formula as src/game/scoring.ts: PIR (pirFromStats), plus 10% of |PIR| when
 * the player's side won (sideWon), rounded half away from zero to one decimal per game, then averaged and rounded
 * the same way. Postgres ROUND on numeric rounds halves away from zero, like round1().
 */
function seasonAverages(season: string) {
  return prisma.$queryRaw<{ player_code: string; games: number; avg_score: number }[]>`
    WITH scores AS (
      SELECT s.player_code,
             (s.points + s.total_rebounds + s.assistances + s.steals + s.blocks_favour + s.fouls_received
              - s.turnovers - s.blocks_against - s.fouls_commited
              - (s.field_goals_attempted_2 - s.field_goals_made_2) - (s.field_goals_attempted_3 - s.field_goals_made_3)
              - (s.free_throws_attempted - s.free_throws_made))::numeric AS pir,
             CASE
               WHEN g.home_score IS NULL OR g.away_score IS NULL THEN false
               WHEN s.is_home THEN g.home_score > g.away_score
               ELSE g.away_score > g.home_score
             END AS won
      FROM elg_player_game_stats s
      JOIN elg_games g ON g.game_code = s.game_code
      WHERE g.season_code = ${season} AND g.played
    )
    SELECT player_code, COUNT(*)::int AS games,
           ROUND(AVG(ROUND(pir + CASE WHEN won THEN 0.1 * ABS(pir) ELSE 0 END, 1)), 1)::float8 AS avg_score
    FROM scores
    GROUP BY player_code`;
}

export async function loadMarket(): Promise<Market> {
  const settings = await loadGameSettings();
  const season = settings.seasonCode;
  return cached(`market:${DEFAULT_COMPETITION}:${season}`, MARKET_TTL, async () => {
    const roundId = settings.currentRound?.id ?? null;
    const [rows, averages, picks, completeTeams, roundGames, hot] = await Promise.all([
      prisma.player.findMany({
        where: { competition: DEFAULT_COMPETITION, seasonCode: season, active: true, price: { not: null } },
        select: playerSelect(season),
      }),
      seasonAverages(season),
      prisma.userteamSlot.groupBy({
        by: ['playerId'],
        where: { userteam: { competition: DEFAULT_COMPETITION, seasonCode: season, firstSavedAt: { not: null } } },
        _count: { _all: true },
      }),
      prisma.userteam.count({ where: { competition: DEFAULT_COMPETITION, seasonCode: season, firstSavedAt: { not: null } } }),
      roundId
        ? prisma.turnGame.findMany({
            where: { turn: { roundId } },
            select: { turn: { select: { number: true } }, game: { select: { homeCode: true, awayCode: true } } },
          })
        : Promise.resolve([]),
      hotPlayerIds(season),
    ]);

    const totals = new Map(averages.map((a) => [a.player_code, a]));
    const picked = new Map(picks.map((p) => [p.playerId, p._count._all]));

    const fixtures: Record<string, MarketFixture[]> = {};
    for (const g of roundGames) {
      (fixtures[g.game.homeCode] ??= []).push({ turn: g.turn.number, opponentCode: g.game.awayCode, home: true });
      (fixtures[g.game.awayCode] ??= []).push({ turn: g.turn.number, opponentCode: g.game.homeCode, home: false });
    }
    for (const list of Object.values(fixtures)) list.sort((a, b) => a.turn - b.turn);

    const players: MarketPlayer[] = rows.map((row) => {
      const view = toPlayerView(row);
      const t = totals.get(row.playerCode);
      return {
        ...view,
        hot: hot.has(row.id),
        avgScore: t && t.games > 0 ? Number(t.avg_score) : null,
        games: t ? Number(t.games) : 0,
        pickedPct: completeTeams > 0 ? Math.round(((picked.get(row.id) ?? 0) / completeTeams) * 100) : 0,
      };
    });
    players.sort((a, b) => (b.avgScore ?? -999) - (a.avgScore ?? -999) || a.surname.localeCompare(b.surname));
    const round = settings.currentRound ? { number: settings.currentRound.number, name: settings.currentRound.name } : null;
    return { season, round, fixtures, players };
  });
}

marketRouter.get('/market', async (_req, res) => {
  res.json(await loadMarket());
});

// ---------------------------------------------------------------------------
// GET /players/:code/card: last 5 games, next 5 games, season averages.
// ---------------------------------------------------------------------------

const codeParam = z.string().regex(/^[A-Z0-9]{1,20}$/);
const teamSelect = { select: { code: true, name: true, abbreviatedName: true, crestUrl: true } } as const;
const team = (t: { code: string; name: string; abbreviatedName: string | null; crestUrl: string | null }) => ({
  code: t.code,
  shortName: t.abbreviatedName ?? t.name,
  crestUrl: isAllowedImageUrl(t.crestUrl) ? t.crestUrl : null,
});

marketRouter.get('/players/:code/card', async (req, res) => {
  const code = codeParam.safeParse(req.params.code);
  if (!code.success) throw new NotFound('Player not found.');
  const settings = await loadGameSettings();
  const season = settings.seasonCode;
  const card = await cached<PlayerCard | null>(
    `market:card:${season}:${code.data}`,
    CARD_TTL,
    async () => {
      const player = await prisma.player.findFirst({
        where: { competition: DEFAULT_COMPETITION, seasonCode: season, playerCode: code.data },
        select: playerSelect(season),
      });
      if (!player) return null;
      const [lines, upcoming, hot] = await Promise.all([
        prisma.elgPlayerGameStat.findMany({
          where: { playerCode: code.data, game: { seasonCode: season, played: true } },
          select: {
            isHome: true,
            timePlayed: true,
            ...pirSelect,
            game: { select: { gameCode: true, tipOffAt: true, date: true, homeScore: true, awayScore: true, home: teamSelect, away: teamSelect } },
          },
        }),
        prisma.elgGame.findMany({
          where: { seasonCode: season, played: false, OR: [{ homeCode: player.teamCode }, { awayCode: player.teamCode }] },
          orderBy: [{ date: 'asc' }, { game: 'asc' }],
          take: NEXT_GAMES,
          select: { gameCode: true, tipOffAt: true, date: true, gameday: true, homeCode: true, home: teamSelect, away: teamSelect },
        }),
        hotPlayerIds(season),
      ]);
      const played = lines
        .map((l) => ({ l, when: (l.game.tipOffAt ?? l.game.date).valueOf() }))
        .sort((a, b) => b.when - a.when)
        .map(({ l }) => l);
      const n = played.length;
      const avg = (pick: (l: (typeof played)[number]) => number) => (n > 0 ? round1(played.reduce((s, l) => s + pick(l), 0) / n) : null);
      return {
        player: { ...toPlayerView(player), hot: hot.has(player.id) },
        last: played.slice(0, LAST_GAMES).map((l) => ({
          gameCode: l.game.gameCode,
          date: (l.game.tipOffAt ?? l.game.date).toISOString(),
          opponent: team(l.isHome ? l.game.away : l.game.home),
          home: l.isHome,
          score: baseScore(pirFromStats(l), sideWon(l.isHome, l.game.homeScore, l.game.awayScore)),
        })),
        next: upcoming.map((g) => ({
          gameCode: g.gameCode,
          date: (g.tipOffAt ?? g.date).toISOString(),
          round: g.gameday,
          opponent: team(g.homeCode === player.teamCode ? g.away : g.home),
          home: g.homeCode === player.teamCode,
        })),
        averages: {
          games: n,
          points: avg((l) => l.points),
          rebounds: avg((l) => l.totalRebounds),
          assists: avg((l) => l.assistances),
          minutes: avg((l) => l.timePlayed / 60),
          score: avg((l) => baseScore(pirFromStats(l), sideWon(l.isHome, l.game.homeScore, l.game.awayScore))),
        },
      };
    },
    (value) => (value !== null ? true : CARD_MISS_TTL),
  );
  if (!card) throw new NotFound('Player not found.');
  res.json(card);
});
