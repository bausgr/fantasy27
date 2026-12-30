// The market and the player card for the team builder (/api/public). Public sports data, no account data.
// Market: f27:market:E:{season}, 60 s. Player card: f27:market:card:v4:{season}:{code}, 10 min. Both are cleared
// (prefix market:) by admin writes to the game settings, game players, Rounds and Turns, by the builds and when the
// popularity (players.picked_pct, src/game/popularity.ts) changes.
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db.js';
import { num } from '../game/fields.js';
import { DEFAULT_COMPETITION } from '../game/rules.js';
import { baseScore, coachScore, pirFromStats, round1, sideWon } from '../game/scoring.js';
import { loadGameSettings } from '../game/settings-routes.js';
import { asUpcoming, loadSimView, notHidden, shownTipOff, type SimView } from '../game/sim-view.js';
import { LIVE_TTL } from '../engine/live-scores.js';
import { effectiveStatus, isLockedStatus } from '../engine/status.js';
import { cached } from '../lib/cache.js';
import { NotFound } from '../lib/errors.js';
import { isAllowedImageUrl } from '../shared/images.js';
import { teamTag, type CardGame, type CardStats, type CardTeam, type Market, type MarketFixture, type MarketPlayer, type PlayerCard } from '../shared/userteams.js';
import { hotPlayerIds, playerSelect, toPlayerView } from '../userteams/state.js';

export const marketRouter = Router();

const MARKET_TTL = 60;
const CARD_TTL = 600;
/** An unknown code is remembered briefly, so repeated misses don't reach the database. */
const CARD_MISS_TTL = 60;
const NEXT_GAMES = 5;

const tagSelect = { select: { code: true, tvCode: true } } as const;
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
 * stays cheap without a cache). Games he didn't play (no minutes) don't count, as on the Stats page. Same formula as src/game/scoring.ts: PIR (pirFromStats), plus 10% of |PIR| when
 * the player's side won (sideWon), rounded half away from zero to one decimal per game, then averaged and rounded
 * the same way. Postgres ROUND on numeric rounds halves away from zero, like round1().
 */
function seasonAverages(season: string, sim: SimView) {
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
      WHERE g.season_code = ${season} AND g.played AND s.time_played > 0
        AND g.game_code <> ALL(${sim.hidden}::text[])
    )
    SELECT player_code, COUNT(*)::int AS games,
           ROUND(AVG(ROUND(pir + CASE WHEN won THEN 0.1 * ABS(pir) ELSE 0 END, 1)), 1)::float8 AS avg_score
    FROM scores
    GROUP BY player_code`;
}

/** Average points and games per head coach's club, over its played games: as his pop-up (coachScore, averaged like averageScore). */
async function coachAverages(season: string, sim: SimView): Promise<Map<string, { games: number; avg: number }>> {
  const games = await prisma.elgGame.findMany({
    where: { seasonCode: season, played: true, ...notHidden(sim) },
    select: { homeCode: true, awayCode: true, homeScore: true, awayScore: true, overtimes: true },
  });
  const scores = new Map<string, number[]>();
  const add = (club: string, score: number) => scores.set(club, [...(scores.get(club) ?? []), score]);
  for (const g of games) {
    add(g.homeCode, coachScore(g.homeScore, g.awayScore, g.overtimes));
    add(g.awayCode, coachScore(g.awayScore, g.homeScore, g.overtimes));
  }
  return new Map([...scores].map(([club, list]) => [club, { games: list.length, avg: round1(list.reduce((sum, s) => sum + s, 0) / list.length) }]));
}

export async function loadMarket(): Promise<Market> {
  const settings = await loadGameSettings();
  const season = settings.seasonCode;
  return cached(`market:${DEFAULT_COMPETITION}:${season}`, MARKET_TTL, async () => {
    const roundId = settings.currentRound?.id ?? null;
    const sim = await loadSimView(season);
    const [rows, averages, coaches, roundGames, hot] = await Promise.all([
      prisma.player.findMany({
        where: { competition: DEFAULT_COMPETITION, seasonCode: season, active: true, price: { not: null } },
        select: { ...playerSelect(season), pickedPct: true },
      }),
      seasonAverages(season, sim),
      coachAverages(season, sim),
      roundId
        ? prisma.turnGame.findMany({
            where: { turn: { roundId } },
            select: { turn: { select: { number: true } }, game: { select: { homeCode: true, awayCode: true, home: tagSelect, away: tagSelect } } },
          })
        : Promise.resolve([]),
      hotPlayerIds(season),
    ]);

    const totals = new Map(averages.map((a) => [a.player_code, a]));

    const fixtures: Record<string, MarketFixture[]> = {};
    for (const g of roundGames) {
      (fixtures[g.game.homeCode] ??= []).push({ turn: g.turn.number, opponentTag: teamTag(g.game.away), home: true });
      (fixtures[g.game.awayCode] ??= []).push({ turn: g.turn.number, opponentTag: teamTag(g.game.home), home: false });
    }
    for (const list of Object.values(fixtures)) list.sort((a, b) => a.turn - b.turn);

    const players: MarketPlayer[] = rows.map((row) => {
      const view = toPlayerView(row);
      const own = totals.get(row.playerCode);
      const t = row.position === 'HC' ? coaches.get(row.teamCode) : own && { games: Number(own.games), avg: Number(own.avg_score) };
      return {
        ...view,
        hot: hot.has(row.id),
        avgScore: t && t.games > 0 ? t.avg : null,
        games: t?.games ?? 0,
        pickedPct: row.pickedPct,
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
// GET /players/:code/card: the player pop-up. Every played game of his season (his line, or DNP), prices per
// Round, averages, the next 5 games.
// ---------------------------------------------------------------------------

const codeParam = z.string().regex(/^[A-Z0-9]{1,20}$/);
const teamSelect = { select: { code: true, tvCode: true, name: true, abbreviatedName: true, crestUrl: true } } as const;
const team = (t: { code: string; tvCode: string | null; name: string; abbreviatedName: string | null; crestUrl: string | null }): CardTeam => ({
  code: t.code,
  tag: teamTag(t),
  shortName: t.abbreviatedName ?? t.name,
  crestUrl: isAllowedImageUrl(t.crestUrl) ? t.crestUrl : null,
});

const clubGameSelect = {
  gameCode: true,
  gameday: true,
  tipOffAt: true,
  date: true,
  confirmedDate: true,
  confirmedTime: true,
  played: true,
  statsSyncedAt: true,
  homeCode: true,
  awayCode: true,
  homeScore: true,
  awayScore: true,
  overtimes: true,
  home: teamSelect,
  away: teamSelect,
  turnGame: { select: { outcome: true, turn: { select: { number: true } } } },
} as const;

/** Average score of the newest `count` games he played (all of them without a count). */
function averageScore(games: readonly CardGame[], count?: number): number | null {
  const scores = games.filter((g) => !g.dnp).slice(0, count);
  return scores.length ? round1(scores.reduce((sum, g) => sum + g.score, 0) / scores.length) : null;
}

export async function buildCard(season: string, code: string): Promise<PlayerCard | null> {
  const player = await prisma.player.findFirst({
    where: { competition: DEFAULT_COMPETITION, seasonCode: season, playerCode: code },
    select: { ...playerSelect(season), initialValue: true, pickedPct: true },
  });
  if (!player) return null;
  const coach = player.position === 'HC';
  const sim = await loadSimView(season);
  const [lines, stints, prices, hot] = await Promise.all([
    coach
      ? Promise.resolve([])
      : prisma.elgPlayerGameStat.findMany({
          where: { playerCode: code, game: { seasonCode: season, played: true }, ...notHidden(sim) },
          select: { gameCode: true, teamCode: true, isHome: true, startFive: true, timePlayed: true, plusMinus: true, ...pirSelect },
        }),
    coach
      ? Promise.resolve([])
      : prisma.elgSeasonRoster.findMany({
          where: { seasonCode: season, playerCode: code, type: 'J' },
          select: { teamCode: true, startDate: true, endDate: true },
        }),
    prisma.playerStatistic.findMany({
      where: { playerId: player.id },
      select: { priceBefore: true, priceChange: true, round: { select: { number: true } } },
    }),
    hotPlayerIds(season),
  ]);
  const clubs = [...new Set([player.teamCode, ...lines.map((l) => l.teamCode), ...stints.map((s) => s.teamCode)])];
  const storedGames = await prisma.elgGame.findMany({
    where: { seasonCode: season, OR: [{ homeCode: { in: clubs } }, { awayCode: { in: clubs } }] },
    orderBy: [{ date: 'asc' }, { game: 'asc' }],
    select: clubGameSelect,
  });
  const clubGames = asUpcoming(storedGames, sim);

  const lineOf = new Map(lines.map((l) => [l.gameCode, l]));
  const priceOf = new Map(prices.map((p) => [p.round.number, p]));
  /** The club he was on the roster of that day, if it is one of the game's two. */
  const rosterClub = (g: (typeof clubGames)[number]) =>
    stints.find(
      (s) => (s.teamCode === g.homeCode || s.teamCode === g.awayCode) && (!s.startDate || s.startDate <= g.date) && (!s.endDate || g.date < s.endDate),
    )?.teamCode;

  const games: CardGame[] = [];
  for (const g of clubGames) {
    if (!g.played) continue;
    const line = lineOf.get(g.gameCode);
    const club = coach ? player.teamCode : (line?.teamCode ?? rosterClub(g));
    // Not his game, or its box score isn't stored yet (then nobody knows who played).
    if (!club || (!coach && !line && !g.statsSyncedAt)) continue;
    const home = line ? line.isHome : g.homeCode === club;
    const dnp = !coach && (!line || line.timePlayed <= 0);
    const won = sideWon(home, g.homeScore, g.awayScore);
    const [teamScore, opponentScore] = home ? [g.homeScore, g.awayScore] : [g.awayScore, g.homeScore];
    const pir = line && !dnp ? pirFromStats(line) : null;
    const price = priceOf.get(g.gameday);
    games.push({
      gameCode: g.gameCode,
      round: g.gameday,
      turn: g.turnGame?.turn.number ?? null,
      date: (g.tipOffAt ?? g.date).toISOString(),
      home,
      team: team(home ? g.home : g.away),
      opponent: team(home ? g.away : g.home),
      teamScore,
      opponentScore,
      won,
      dnp,
      score: coach ? coachScore(teamScore, opponentScore, g.overtimes) : pir === null ? 0 : baseScore(pir, won),
      pir,
      seconds: dnp || !line ? 0 : line.timePlayed,
      starter: !dnp && line?.startFive === true,
      stats:
        dnp || !line
          ? null
          : cardStats(line),
      plusMinus: dnp || !line ? null : line.plusMinus,
      price: num(price?.priceBefore ?? null),
      priceChange: num(price?.priceChange ?? null),
    });
  }
  games.sort((a, b) => b.date.localeCompare(a.date) || b.round - a.round);

  // A postponed game keeps its old date until the league sets a new one: not a next game before that. By the stored
  // dates: during a simulation the shown ones are all in the past.
  const now = new Date();
  const waitsForDate = new Set(storedGames.filter((g) => g.turnGame?.outcome === 'POSTPONED' && (g.tipOffAt ?? g.date) < now).map((g) => g.gameCode));
  const view = toPlayerView(player);
  const initialValue = num(player.initialValue);
  return {
    player: { ...view, hot: hot.has(player.id) },
    pickedPct: player.pickedPct,
    gain: view.price !== null && initialValue !== null ? round1(view.price - initialValue) : null,
    averages: { games: games.filter((g) => !g.dnp).length, season: averageScore(games), last5: averageScore(games, 5), last10: averageScore(games, 10) },
    games,
    next: clubGames
      .filter((g) => !g.played && g.turnGame?.outcome !== 'CANCELLED' && !waitsForDate.has(g.gameCode) && (g.homeCode === player.teamCode || g.awayCode === player.teamCode))
      .slice(0, NEXT_GAMES)
      .map((g) => ({
        gameCode: g.gameCode,
        round: g.gameday,
        date: (g.tipOffAt ?? g.date).toISOString(),
        confirmed: g.confirmedDate && g.confirmedTime,
        home: g.homeCode === player.teamCode,
        opponent: team(g.homeCode === player.teamCode ? g.away : g.home),
      })),
  };
}

/** The counts of his PIR as the pop-up lists them. */
const cardStats = (line: Parameters<typeof pirFromStats>[0]): CardStats => ({
  points: line.points,
  rebounds: line.totalRebounds,
  assists: line.assistances,
  steals: line.steals,
  blocks: line.blocksFavour,
  foulsDrawn: line.foulsReceived,
  turnovers: line.turnovers,
  blocksAgainst: line.blocksAgainst,
  foulsCommitted: line.foulsCommited,
  missedShots: line.fieldGoalsAttempted2 - line.fieldGoalsMade2 + (line.fieldGoalsAttempted3 - line.fieldGoalsMade3),
  missedFreeThrows: line.freeThrowsAttempted - line.freeThrowsMade,
});

/**
 * His club's game in the locked Turn, once it has tipped off, from the latest live snapshots: scored as on the team
 * page (live-scores.ts: the win bonus and the coach's points follow the score so far). null: no such game.
 */
export async function buildLiveGame(season: string, turnId: number, player: { code: string; teamCode: string; position: string }): Promise<CardGame | null> {
  const rows = await prisma.turnGame.findMany({
    where: { turnId, outcome: 'PLAYED', game: { OR: [{ homeCode: player.teamCode }, { awayCode: player.teamCode }], tipOffAt: { lte: new Date() } } },
    orderBy: { game: { tipOffAt: 'desc' } },
    select: { gameCode: true, finalAt: true, turn: { select: { number: true } }, game: { select: clubGameSelect } },
  });
  // A club can have two games in one Turn (a moved game): the one that is on, else the latest.
  const row = rows.find((r) => r.finalAt === null) ?? rows[0];
  if (!row) return null;
  const { game: g } = row;
  const coach = player.position === 'HC';
  const latest = { where: { gameCode: row.gameCode }, orderBy: { fetchedAt: 'desc' } } as const;
  const [sim, head, line] = await Promise.all([
    loadSimView(season),
    prisma.elgLiveGame.findFirst({ ...latest, select: { homeScore: true, awayScore: true, overtimes: true } }),
    coach ? null : prisma.elgLiveStat.findFirst({ ...latest, where: { gameCode: row.gameCode, playerCode: player.code }, select: { timePlayed: true, ...pirSelect } }),
  ]);
  const playing = row.finalAt === null;
  const home = g.homeCode === player.teamCode;
  const [teamScore, opponentScore] = home ? [head?.homeScore ?? null, head?.awayScore ?? null] : [head?.awayScore ?? null, head?.homeScore ?? null];
  const won = sideWon(home, head?.homeScore ?? null, head?.awayScore ?? null);
  const played = line && line.timePlayed > 0 ? line : null;
  const pir = played ? pirFromStats(played) : null;
  return {
    gameCode: row.gameCode,
    round: g.gameday,
    turn: row.turn.number,
    date: (shownTipOff(g, sim) ?? g.date).toISOString(),
    home,
    team: team(home ? g.home : g.away),
    opponent: team(home ? g.away : g.home),
    teamScore,
    opponentScore,
    won,
    dnp: !coach && !played && !playing,
    score: coach ? coachScore(teamScore, opponentScore, head?.overtimes ?? 0) : pir === null ? 0 : baseScore(pir, won),
    pir,
    seconds: played?.timePlayed ?? 0,
    starter: false,
    stats: played ? cardStats(played) : null,
    price: null,
    priceChange: null,
    playing,
  };
}

/** His live game (f27:live:card:…, 60 s, cleared by every live fetch), unless its final stats are among his games already. */
async function liveGame(card: PlayerCard): Promise<CardGame | null> {
  const settings = await loadGameSettings();
  const turn = settings.currentTurn;
  if (!turn || !card.player.active || !isLockedStatus(effectiveStatus({ status: settings.status, currentTurn: turn }))) return null;
  const live = await cached<CardGame | null>(`live:card:${turn.id}:${card.player.code}`, LIVE_TTL, () => buildLiveGame(settings.seasonCode, turn.id, card.player));
  return live && !card.games.some((g) => g.gameCode === live.gameCode) ? live : null;
}

marketRouter.get('/players/:code/card', async (req, res) => {
  const code = codeParam.safeParse(req.params.code);
  if (!code.success) throw new NotFound('Player not found.');
  const { seasonCode: season } = await loadGameSettings();
  // v3: the shape changed, so a deploy never serves a copy of the old one.
  const card = await cached<PlayerCard | null>(
    `market:card:v4:${season}:${code.data}`,
    CARD_TTL,
    () => buildCard(season, code.data),
    (value) => (value !== null ? true : CARD_MISS_TTL),
  );
  if (!card) throw new NotFound('Player not found.');
  const live = await liveGame(card);
  res.json({ ...card, ...(live && { live }) } satisfies PlayerCard);
});
