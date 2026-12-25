// Public, read-only game data for the player app's shell pages (/api/public). No auth, cached for 60 s.
// Saving settings, Rounds/Turns, news, prizes or Rules text invalidates the `public:` keys.
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db.js';
import { AVAILABILITY_LABEL, AVAILABILITY_STATUSES, AVAILABILITY_VALUE, COACH_BANDS, EUROLEAGUE, PIR_ACTIONS } from '../game/rules.js';
import { baseScore, pirFromStats, sideWon } from '../game/scoring.js';
import { loadGameSettings } from '../game/settings-routes.js';
import { asUpcoming, loadSimView, notHidden, shownTipOff } from '../game/sim-view.js';
import { effectiveStatus } from '../engine/status.js';
import { cached } from '../lib/cache.js';
import { NotFound, parseOrThrow } from '../lib/errors.js';
import { pageInfo } from '../lib/http.js';
import { isAllowedImageUrl } from '../shared/images.js';
import { teamTag } from '../shared/userteams.js';

export const publicGameRouter = Router();

const TTL = 60;
const NEWS_PAGE_SIZE = 9;
const LEADERS = 5;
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
// GET /home: the current Round's games, Leaders and the latest news.
// ---------------------------------------------------------------------------

const gameSelect = {
  gameCode: true,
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
  teamTag: string;
  headshotUrl: string | null;
  /** The fantasy score, points, rebounds or assists, depending on the list. */
  value: number;
}

/** The top 5 of each category. */
export interface LeaderLists {
  score: Leader[];
  points: Leader[];
  /** Offensive and defensive together. */
  rebounds: Leader[];
  assists: Leader[];
}

/** The top players of each category (base score, points, rebounds, assists), summed over the given played games. */
async function leaders(season: string, gameCodes: string[]): Promise<LeaderLists> {
  if (gameCodes.length === 0) return { score: [], points: [], rebounds: [], assists: [] };
  const lines = await prisma.elgPlayerGameStat.findMany({ where: { gameCode: { in: gameCodes } }, select: statSelect });
  const totals = new Map<string, Omit<Leader, 'value' | 'headshotUrl'> & { teamCode: string } & Record<keyof LeaderLists, number>>();
  for (const line of lines) {
    const score = baseScore(pirFromStats(line), sideWon(line.isHome, line.game.homeScore, line.game.awayScore));
    const entry = totals.get(line.playerCode) ?? { playerCode: line.playerCode, ...splitName(line.player.name), teamTag: teamTag(line.team), teamCode: line.teamCode, score: 0, points: 0, rebounds: 0, assists: 0 };
    entry.score = Math.round((entry.score + score) * 10) / 10;
    entry.points += line.points;
    entry.rebounds += line.totalRebounds;
    entry.assists += line.assistances;
    totals.set(line.playerCode, entry);
  }
  // Equal numbers: the better fantasy score first.
  const top = (key: keyof LeaderLists) =>
    [...totals.values()].sort((a, b) => b[key] - a[key] || b.score - a.score || a.surname.localeCompare(b.surname)).slice(0, LEADERS);
  const lists = { score: top('score'), points: top('points'), rebounds: top('rebounds'), assists: top('assists') };

  // The photo with the club he played for, else his latest one of the season.
  const photos = await prisma.elgSeasonRoster.findMany({
    where: { seasonCode: season, headshotUrl: { not: null }, playerCode: { in: [...new Set(Object.values(lists).flatMap((l) => l.map((p) => p.playerCode)))] } },
    orderBy: { externalId: 'desc' },
    select: { playerCode: true, teamCode: true, headshotUrl: true },
  });
  const list = (key: keyof LeaderLists): Leader[] =>
    lists[key].map(({ playerCode, surname, firstName, teamTag: tag, teamCode, [key]: value }) => {
      const own = photos.filter((r) => r.playerCode === playerCode);
      const url = (own.find((r) => r.teamCode === teamCode) ?? own[0])?.headshotUrl ?? null;
      return { playerCode, surname, firstName, teamTag: tag, headshotUrl: httpsOnly(url), value };
    });
  return { score: list('score'), points: list('points'), rebounds: list('rebounds'), assists: list('assists') };
}

type GameRow = {
  gameCode: string;
  tipOffAt: Date | null;
  confirmedDate: boolean;
  confirmedTime: boolean;
  played: boolean;
  homeScore: number | null;
  awayScore: number | null;
  home: TeamRow;
  away: TeamRow;
};
const gameDto = (g: GameRow) => ({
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
            select: { number: true, gameDate: true, games: { select: { game: { select: gameSelect } } } },
          })
        : Promise.resolve([]),
      prisma.elgGame.findFirst({
        where: { seasonCode: season, played: true, statsSyncedAt: { not: null }, ...notHidden(sim) },
        orderBy: [{ date: 'desc' }, { game: 'desc' }],
        select: { date: true, gameday: true },
      }),
      prisma.news.findMany({ where: published(), orderBy: { publishedAt: 'desc' }, take: 3, select: newsListSelect }),
    ]);

    let night: ({ date: string } & LeaderLists) | null = null;
    let round: ({ number: number } & LeaderLists) | null = null;
    if (lastPlayed) {
      const playedWhere = { seasonCode: season, played: true, statsSyncedAt: { not: null }, ...notHidden(sim) };
      const [nightGames, roundGames] = await Promise.all([
        prisma.elgGame.findMany({ where: { ...playedWhere, date: lastPlayed.date }, select: { gameCode: true } }),
        prisma.elgGame.findMany({ where: { ...playedWhere, gameday: lastPlayed.gameday }, select: { gameCode: true } }),
      ]);
      const [nightLeaders, roundLeaders] = await Promise.all([
        leaders(season, nightGames.map((g) => g.gameCode)),
        leaders(season, roundGames.map((g) => g.gameCode)),
      ]);
      night = { date: isoDate(lastPlayed.date), ...nightLeaders };
      round = { number: lastPlayed.gameday, ...roundLeaders };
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
              games: asUpcoming(t.games.map((tg) => tg.game), sim).sort(byTipOff).map(gameDto),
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
