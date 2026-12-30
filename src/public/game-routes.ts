// Public, read-only game data for the player app's shell pages (/api/public). No auth, cached for 60 s.
// Saving settings, Rounds/Turns, news, prizes or Rules text invalidates the `public:` keys.
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db.js';
import { AVAILABILITY_LABEL, AVAILABILITY_STATUSES, AVAILABILITY_VALUE, COACH_BANDS, EUROLEAGUE, PIR_ACTIONS } from '../game/rules.js';
import { baseScore, pirFromStats, sideWon } from '../game/scoring.js';
import { loadGameSettings } from '../game/settings-routes.js';
import { asUpcoming, loadSimView, notHidden, shownTipOff } from '../game/sim-view.js';
import { latestSnapshots, liveBase, turnScores } from '../engine/live-scores.js';
import { effectiveStatus, isLockedStatus } from '../engine/status.js';
import { cached } from '../lib/cache.js';
import { NotFound, parseOrThrow } from '../lib/errors.js';
import { pageInfo } from '../lib/http.js';
import { isAllowedImageUrl } from '../shared/images.js';
import { teamTag, type LiveScores } from '../shared/userteams.js';

export const publicGameRouter = Router();

const TTL = 60;
const NEWS_PAGE_SIZE = 9;
const LEADERS = 3;
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

const teamSelect = { select: { code: true, tvCode: true, name: true, abbreviatedName: true, crestUrl: true } } as const;
type TeamRow = { code: string; tvCode: string | null; name: string; abbreviatedName: string | null; crestUrl: string | null };

/** Only https images reach the player app. */
/** Images only from the hosts the app's CSP allows (older rows may hold others). */
const httpsOnly = (url: string | null) => (isAllowedImageUrl(url) ? url : null);
const team = (t: TeamRow) => ({ code: t.code, tag: teamTag(t), name: t.name, shortName: t.abbreviatedName ?? t.name, crestUrl: httpsOnly(t.crestUrl) });
const isoDate = (d: Date | string) => (typeof d === 'string' ? d : d.toISOString()).slice(0, 10);

/** "DORSEY, TYLER" → { surname: 'DORSEY', firstName: 'Tyler' }. */
export function splitName(name: string): { surname: string; firstName: string } {
  const [surname = name, first = ''] = name.split(',').map((part) => part.trim());
  const firstName = first.toLowerCase().replace(/(^|[\s'-])(\p{L})/gu, (_m, sep: string, ch: string) => sep + ch.toUpperCase());
  return { surname: surname.toUpperCase(), firstName };
}

/** Published = has a publish date that has passed (a future date is a scheduled post). */
const published = () => ({ publishedAt: { not: null, lte: new Date() } });

// ---------------------------------------------------------------------------
// GET /game-state: the status strip.
// ---------------------------------------------------------------------------

/**
 * The strip's data. The status is decided at request time from the cached lock time (effectiveStatus), so the
 * strip turns to Live games at the exact second even though the rest is cached for 60 s.
 */
export async function gameState() {
  const state = await cachedGameState();
  return { ...state, status: effectiveStatus({ status: state.status, currentTurn: state.turn }) };
}

function cachedGameState() {
  return cached('public:game-state', TTL, async () => {
    const settings = await loadGameSettings();
    const round = settings.currentRound;
    const turn = settings.currentTurn;
    const [turnCount, first, liveGames, sim] = await Promise.all([
      round ? prisma.turn.count({ where: { roundId: round.id } }) : Promise.resolve(0),
      turn
        ? prisma.elgGame.findFirst({
            where: { turnGame: { turnId: turn.id } },
            orderBy: [{ tipOffAt: { sort: 'asc', nulls: 'last' } }, { game: 'asc' }],
            select: { gameCode: true, tipOffAt: true, confirmedTime: true, home: teamSelect, away: teamSelect },
          })
        : Promise.resolve(null),
      // "3 games on" in the live banner: the Turn's played games that have tipped off and aren't final yet.
      turn
        ? prisma.turnGame.count({ where: { turnId: turn.id, outcome: 'PLAYED', finalAt: null, game: { tipOffAt: { lte: new Date() } } } })
        : Promise.resolve(0),
      loadSimView(settings.seasonCode),
    ]);
    const lockAt = turn?.lockAt ?? null;
    const sponsorUrl = settings.sponsorUrl && /^https?:\/\//i.test(settings.sponsorUrl) ? settings.sponsorUrl : null;
    return {
      status: settings.status,
      statusChangedAt: settings.statusChangedAt,
      round: round ? { number: round.number, name: round.name, turnCount } : null,
      turn: turn ? { number: turn.number, lockAt, confirmed: lockAt !== null && first?.confirmedTime === true } : null,
      liveGames,
      firstGame: first ? { home: team(first.home), away: team(first.away), tipOffAt: shownTipOff(first, sim) } : null,
      sponsor: settings.sponsorText ? { text: settings.sponsorText, url: sponsorUrl } : null,
      // The admin moves it on by hand and looks at once: the pages then ask every 5 s instead of every 60 s.
      ...(sim.active && { simulation: true as const }),
    };
  });
}

publicGameRouter.get('/game-state', async (_req, res) => {
  res.json(await gameState());
});

// ---------------------------------------------------------------------------
// GET /live-scores: the points so far of the locked Turn's players and its games' scores, for the Lineups page (cached per Turn, turnScores).
// ---------------------------------------------------------------------------

publicGameRouter.get('/live-scores', async (_req, res) => {
  const settings = await loadGameSettings();
  const turn = settings.currentTurn;
  if (!turn || !isLockedStatus(effectiveStatus({ status: settings.status, currentTurn: turn }))) {
    res.json({ turn: null, players: {}, games: {} } satisfies LiveScores);
    return;
  }
  const { players, games = {} } = await turnScores(turn.id);
  res.json({ turn: turn.number, players: Object.fromEntries(Object.entries(players).map(([id, p]) => [id, p.base])), games } satisfies LiveScores);
});

// ---------------------------------------------------------------------------
// GET /home: the current Round's games, Leaders and the latest news.
// ---------------------------------------------------------------------------

const gameSelect = {
  gameCode: true,
  date: true,
  statsSyncedAt: true,
  tipOffAt: true,
  confirmedDate: true,
  confirmedTime: true,
  played: true,
  homeScore: true,
  awayScore: true,
  home: teamSelect,
  away: teamSelect,
} as const;

const statSelect = {
  gameCode: true,
  playerCode: true,
  teamCode: true,
  isHome: true,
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
  player: { select: { name: true } },
  team: { select: { code: true, tvCode: true } },
  game: { select: { homeScore: true, awayScore: true } },
} as const;

export interface Leader {
  playerCode: string;
  surname: string;
  firstName: string;
  /** The club's key, for the jersey's colours. */
  teamCode: string;
  teamTag: string;
  /** His number with that club, when known. */
  jerseyNumber?: string;
  /** The fantasy score, points, rebounds or assists, depending on the list. */
  value: number;
}

/** The top 3 of each category. */
export interface LeaderLists {
  score: Leader[];
  points: Leader[];
  /** Offensive and defensive together. */
  rebounds: Leader[];
  assists: Leader[];
}

/** One player's numbers in one game, final or so far. */
interface LeaderLine {
  gameCode: string;
  playerCode: string;
  name: string;
  team: { code: string; tvCode: string | null };
  score: number;
  points: number;
  rebounds: number;
  assists: number;
}

/** The final box scores of these games. */
async function finalLines(gameCodes: string[]): Promise<LeaderLine[]> {
  if (gameCodes.length === 0) return [];
  const lines = await prisma.elgPlayerGameStat.findMany({ where: { gameCode: { in: gameCodes } }, select: statSelect });
  return lines.map((line) => ({
    gameCode: line.gameCode,
    playerCode: line.playerCode,
    name: line.player.name,
    team: line.team,
    score: baseScore(pirFromStats(line), sideWon(line.isHome, line.game.homeScore, line.game.awayScore)),
    points: line.points,
    rebounds: line.totalRebounds,
    assists: line.assistances,
  }));
}

type Snapshots = Awaited<ReturnType<typeof latestSnapshots>>;

/** The numbers so far of the games without final stats, from their latest live snapshots: only players who have played. */
async function liveLines(games: GameRow[], snapshots: Snapshots): Promise<LeaderLine[]> {
  const lines = snapshots.lines.filter((line) => line.time_played > 0);
  if (lines.length === 0) return [];
  const names = await prisma.elgPlayer.findMany({ where: { code: { in: lines.map((line) => line.player_code) } }, select: { code: true, name: true } });
  const nameOf = new Map(names.map((p) => [p.code, p.name]));
  return lines.flatMap((line) => {
    const game = games.find((g) => g.gameCode === line.game_code);
    const name = nameOf.get(line.player_code);
    // A new signing the sync doesn't know yet has no name to show.
    if (!game || name === undefined) return [];
    const head = snapshots.heads.find((h) => h.game_code === line.game_code) ?? { home_score: null, away_score: null };
    return [{
      gameCode: line.game_code,
      playerCode: line.player_code,
      name,
      team: line.is_home ? game.home : game.away,
      score: liveBase(line, head),
      points: line.points,
      rebounds: line.total_rebounds,
      assists: line.assistances,
    }];
  });
}

/** The top players of each category (base score, points, rebounds, assists), summed over the given lines. */
async function leaders(season: string, lines: LeaderLine[]): Promise<LeaderLists> {
  if (lines.length === 0) return { score: [], points: [], rebounds: [], assists: [] };
  const totals = new Map<string, Omit<Leader, 'value' | 'jerseyNumber'> & Record<keyof LeaderLists, number>>();
  for (const line of lines) {
    const entry = totals.get(line.playerCode) ?? { playerCode: line.playerCode, ...splitName(line.name), teamTag: teamTag(line.team), teamCode: line.team.code, score: 0, points: 0, rebounds: 0, assists: 0 };
    entry.score = Math.round((entry.score + line.score) * 10) / 10;
    entry.points += line.points;
    entry.rebounds += line.rebounds;
    entry.assists += line.assists;
    totals.set(line.playerCode, entry);
  }
  // Equal numbers: the better fantasy score first.
  const top = (key: keyof LeaderLists) =>
    [...totals.values()].sort((a, b) => b[key] - a[key] || b.score - a.score || a.surname.localeCompare(b.surname)).slice(0, LEADERS);
  const lists = { score: top('score'), points: top('points'), rebounds: top('rebounds'), assists: top('assists') };

  // His number with the club he played for.
  const rosters = await prisma.elgSeasonRoster.findMany({
    where: { seasonCode: season, dorsal: { not: null }, playerCode: { in: [...new Set(Object.values(lists).flatMap((l) => l.map((p) => p.playerCode)))] } },
    orderBy: { externalId: 'desc' },
    select: { playerCode: true, teamCode: true, dorsal: true },
  });
  const list = (key: keyof LeaderLists): Leader[] =>
    lists[key].map(({ playerCode, surname, firstName, teamTag: tag, teamCode, [key]: value }) => {
      const number = rosters.find((r) => r.playerCode === playerCode && r.teamCode === teamCode && r.dorsal && /^\d{1,2}$/.test(r.dorsal))?.dorsal;
      return { playerCode, surname, firstName, teamCode, teamTag: tag, ...(number && { jerseyNumber: number }), value };
    });
  return { score: list('score'), points: list('points'), rebounds: list('rebounds'), assists: list('assists') };
}

type GameRow = {
  gameCode: string;
  date: Date;
  statsSyncedAt: Date | null;
  tipOffAt: Date | null;
  confirmedDate: boolean;
  confirmedTime: boolean;
  played: boolean;
  homeScore: number | null;
  awayScore: number | null;
  home: TeamRow;
  away: TeamRow;
};
/** A game not over yet with a live snapshot is on: its score so far. */
const gameDto = (g: GameRow, heads: Snapshots['heads']) => {
  const head = g.played ? undefined : heads.find((h) => h.game_code === g.gameCode && h.home_score !== null && h.away_score !== null);
  return { ...finalGameDto(g), live: head !== undefined, ...(head && { homeScore: head.home_score, awayScore: head.away_score }) };
};
const finalGameDto = (g: GameRow) => ({
  gameCode: g.gameCode,
  home: team(g.home),
  away: team(g.away),
  tipOffAt: g.tipOffAt,
  confirmed: g.confirmedDate && g.confirmedTime,
  played: g.played,
  homeScore: g.homeScore,
  awayScore: g.awayScore,
});

const newsListSelect = { slug: true, title: true, summary: true, body: true, imageUrl: true, publishedAt: true } as const;
type NewsRow = { slug: string; title: string; summary: string | null; body: string; imageUrl: string | null; publishedAt: Date | null };
/** The summary, or the start of the body. Never the whole body in lists. */
const newsCard = (n: NewsRow) => ({
  slug: n.slug,
  title: n.title,
  summary: n.summary ?? (n.body.length > 220 ? `${n.body.slice(0, 217).trimEnd()}…` : n.body),
  imageUrl: httpsOnly(n.imageUrl),
  publishedAt: n.publishedAt,
});

export async function homeData() {
  return cached('public:home', TTL, async () => {
    const settings = await loadGameSettings();
    const season = settings.seasonCode;
    const roundId = settings.currentRound?.id ?? null;
    const sim = await loadSimView(season);

    const [turns, lastPlayed, news] = await Promise.all([
      roundId
        ? prisma.turn.findMany({
            where: { roundId },
            orderBy: { number: 'asc' },
            select: { number: true, gameDate: true, games: { select: { outcome: true, game: { select: gameSelect } } } },
          })
        : Promise.resolve([]),
      prisma.elgGame.findFirst({
        where: { seasonCode: season, played: true, statsSyncedAt: { not: null }, ...notHidden(sim) },
        orderBy: [{ date: 'desc' }, { game: 'desc' }],
        select: { date: true, gameday: true },
      }),
      prisma.news.findMany({ where: published(), orderBy: { publishedAt: 'desc' }, take: 3, select: newsListSelect }),
    ]);

    // The current Round's games: those with final stats, and the rest with their numbers so far (a simulation has none).
    const ownGames = asUpcoming(turns.flatMap((t) => t.games.filter((tg) => tg.outcome === 'PLAYED').map((tg) => tg.game)), sim);
    const isFinal = (g: GameRow) => g.played && g.statsSyncedAt !== null;
    const open = sim.active ? [] : ownGames.filter((g) => !isFinal(g));
    const snapshots: Snapshots = open.length > 0 ? await latestSnapshots(open.map((g) => g.gameCode)) : { heads: [], lines: [] };
    const live = await liveLines(open, snapshots);
    const liveGames = ownGames.filter((g) => live.some((line) => line.gameCode === g.gameCode));

    // The latest day with numbers, and the current Round from its first numbers on (until then the last one played).
    const dates = [...liveGames.map((g) => g.date), ...(lastPlayed ? [lastPlayed.date] : [])].map(isoDate).sort();
    const nightDate = dates.at(-1);
    let night: ({ date: string } & LeaderLists) | null = null;
    let round: ({ number: number } & LeaderLists) | null = null;
    if (nightDate !== undefined) {
      const playedWhere = { seasonCode: season, played: true, statsSyncedAt: { not: null }, ...notHidden(sim) };
      const ownFinal = ownGames.filter(isFinal).map((g) => g.gameCode);
      const started = settings.currentRound !== null && (ownFinal.length > 0 || live.length > 0);
      const codes = (games: { gameCode: string }[]) => games.map((g) => g.gameCode);
      const [nightCodes, roundCodes] = await Promise.all([
        prisma.elgGame.findMany({ where: { ...playedWhere, date: new Date(nightDate) }, select: { gameCode: true } }).then(codes),
        started || !lastPlayed ? ownFinal : prisma.elgGame.findMany({ where: { ...playedWhere, gameday: lastPlayed.gameday }, select: { gameCode: true } }).then(codes),
      ]);
      const final = await finalLines([...new Set([...nightCodes, ...roundCodes])]);
      const liveTonight = new Set(liveGames.filter((g) => isoDate(g.date) === nightDate).map((g) => g.gameCode));
      const [nightLeaders, roundLeaders] = await Promise.all([
        leaders(season, [...final.filter((l) => nightCodes.includes(l.gameCode)), ...live.filter((l) => liveTonight.has(l.gameCode))]),
        leaders(season, [...final.filter((l) => roundCodes.includes(l.gameCode)), ...(started ? live : [])]),
      ]);
      night = { date: nightDate, ...nightLeaders };
      const number = started ? settings.currentRound!.number : lastPlayed?.gameday;
      if (number !== undefined) round = { number, ...roundLeaders };
    }

    const byTipOff = (a: GameRow, b: GameRow) =>
      (a.tipOffAt?.getTime() ?? Infinity) - (b.tipOffAt?.getTime() ?? Infinity) || a.gameCode.localeCompare(b.gameCode);
    return {
      round: settings.currentRound
        ? {
            number: settings.currentRound.number,
            name: settings.currentRound.name,
            turns: turns.map((t) => ({
              number: t.number,
              gameDate: isoDate(t.gameDate),
              games: asUpcoming(t.games.map((tg) => tg.game), sim).sort(byTipOff).map((g) => gameDto(g, snapshots.heads)),
            })),
          }
        : null,
      leaders: { night, round },
      news: news.map(newsCard),
    };
  });
}

publicGameRouter.get('/home', async (_req, res) => {
  res.json(await homeData());
});

// ---------------------------------------------------------------------------
// News (published only), prizes, rules.
// ---------------------------------------------------------------------------

const newsQuery = z.object({ page: z.coerce.number().int().min(1).max(1000).default(1) });

publicGameRouter.get('/news', async (req, res) => {
  const { page } = parseOrThrow(newsQuery, req.query, 'Invalid page.');
  res.json(
    await cached(`public:news:list:${page}`, TTL, async () => {
      const where = published();
      const [total, items] = await prisma.$transaction([
        prisma.news.count({ where }),
        prisma.news.findMany({
          where,
          orderBy: [{ publishedAt: 'desc' }, { id: 'desc' }],
          skip: (page - 1) * NEWS_PAGE_SIZE,
          take: NEWS_PAGE_SIZE,
          select: newsListSelect,
        }),
      ]);
      return { items: items.map(newsCard), ...pageInfo(total, page, NEWS_PAGE_SIZE) };
    }, (result) => page === 1 || result.items.length > 0),
  );
});

publicGameRouter.get('/news/:slug', async (req, res) => {
  const slug = String(req.params.slug);
  if (slug.length > 80 || !SLUG.test(slug)) throw new NotFound('News item not found.');
  const item = await cached(`public:news:item:${slug}`, TTL, async () => {
    const row = await prisma.news.findFirst({ where: { slug, ...published() }, select: newsListSelect });
    return row ? { ...newsCard(row), body: row.body } : null;
    // Misses aren't cached, so made-up slugs don't fill the cache.
  }, (found) => found !== null);
  if (!item) throw new NotFound('News item not found.');
  res.json(item);
});

publicGameRouter.get('/prizes', async (_req, res) => {
  res.json(
    await cached('public:prizes', TTL, async () => {
      const { seasonCode } = await loadGameSettings();
      const items = await prisma.prize.findMany({
        where: { seasonCode },
        orderBy: [{ rankFrom: 'asc' }, { sortOrder: 'asc' }, { id: 'asc' }],
        select: { id: true, title: true, description: true, rankFrom: true, rankTo: true, imageUrl: true },
      });
      return { season: seasonCode, items: items.map((p) => ({ ...p, imageUrl: httpsOnly(p.imageUrl) })) };
    }),
  );
});

/** Numbers as people write them: 100 → "100", 0.3 → "0.3". */
const plain = (value: number | null) => (value === null ? '' : String(value));

export async function rulesData() {
  return cached('public:rules', TTL, async () => {
    const [settings, sections] = await Promise.all([
      loadGameSettings(),
      prisma.contentSection.findMany({
        where: { page: 'rules' },
        orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
        select: { anchor: true, heading: true, body: true },
      }),
    ]);
    return {
      sections,
      values: {
        budget: plain(settings.budget),
        maxPerClub: String(settings.maxPerClub),
        tradesPerRound: String(settings.tradesPerRound),
        lateJoinPerRound: plain(settings.lateJoinPerRound),
        formations: EUROLEAGUE.formations.join(', '),
      },
      tables: {
        pir: PIR_ACTIONS,
        coach: COACH_BANDS,
        availability: AVAILABILITY_STATUSES.map((status) => ({ status, label: AVAILABILITY_LABEL[status], value: AVAILABILITY_VALUE[status] })),
      },
    };
  });
}

publicGameRouter.get('/rules', async (_req, res) => {
  res.json(await rulesData());
});
