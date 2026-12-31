// GET /api/public/rankings: the Global League (season) and the Round rankings. Public, rate-limited, cached 60 s
// (searches aren't cached). The season lists every team, the ones without a rank yet last (Chris, 2026-12-23); so does the
// Round view until a first Round has ranks. Ranks change only at Turn and Round completion (the SQL engine), never live. Rows carry
// the team name, the owner's full name (Chris, 2026-12-12), the favourite club's crest and the score; no account
// data beyond that. Own teams are pinned by the player app from GET /api/userteams (score and rank fields).
// ?country=GR or ?club=PAN: the same lists for one league, with the ranks inside it.
import { Router } from 'express';
import { z } from 'zod';
import { isSeasonTeam } from '../auth/season.js';
import { prisma } from '../db.js';
import type { Prisma } from '../generated/prisma/client.js';
import { DEFAULT_COMPETITION } from '../game/rules.js';
import { loadGameSettings } from '../game/settings-routes.js';
import { cached } from '../lib/cache.js';
import { NotFound, parseOrThrow } from '../lib/errors.js';
import { pageInfo } from '../lib/http.js';
import { COUNTRY_CODES } from '../shared/countries.js';
import { isAllowedImageUrl } from '../shared/images.js';
import { teamTag, type RankingRow, type Rankings } from '../shared/userteams.js';
import { leagueInfo, leagueRanks, leagueWhere, type LeagueKey } from '../userteams/leagues.js';
import { ownerName } from '../userteams/view-routes.js';

export const rankingsRouter = Router();

export const RANKINGS_PAGE_SIZE = 50;
const TTL = 60;

const query = z
  .object({
    // One league: a country's managers, or the teams of one favourite club (src/userteams/leagues.ts).
    country: z.enum(COUNTRY_CODES).optional(),
    club: z
      .string()
      .regex(/^[A-Z0-9]{2,5}$/)
      .optional(),
    scope: z.enum(['season', 'round']).default('season'),
    round: z.coerce.number().int().min(1).max(99).optional(),
    page: z.coerce.number().int().min(1).max(10_000).default(1),
    // LIKE wildcards and the escape character are dropped: names can't contain them, and they would match anything.
    q: z
      .string()
      .max(24)
      .optional()
      .transform((v) => v?.replace(/[%_\\]/g, '').trim() || undefined),
  })
  .refine((v) => v.country === undefined || v.club === undefined, 'Pick a country or a club, not both.');

const teamSelect = {
  id: true,
  name: true,
  user: { select: { firstName: true, lastName: true, name: true } },
  favouriteTeam: { select: { code: true, tvCode: true, crestUrl: true } },
} as const;

type TeamRow = Prisma.UserteamGetPayload<{ select: typeof teamSelect }>;

const row = (t: TeamRow, rank: number | null, score: number | null): RankingRow => ({
  rank,
  teamId: t.id,
  name: t.name,
  ownerName: ownerName(t.user),
  favouriteTeamTag: t.favouriteTeam ? teamTag(t.favouriteTeam) : null,
  crestUrl: isAllowedImageUrl(t.favouriteTeam?.crestUrl ?? null) ? t.favouriteTeam!.crestUrl : null,
  score,
});

/** Team name or the owner's name as shown (`ownerName`: the display name only without a first and last name) contains the search text. */
const search = (q: string | undefined): Prisma.UserteamWhereInput =>
  q
    ? {
        OR: [
          { name: { contains: q, mode: 'insensitive' } },
          { user: { firstName: { contains: q, mode: 'insensitive' } } },
          { user: { lastName: { contains: q, mode: 'insensitive' } } },
          { user: { name: { contains: q, mode: 'insensitive' }, AND: [{ OR: [{ firstName: null }, { firstName: '' }] }, { OR: [{ lastName: null }, { lastName: '' }] }] } },
        ],
      }
    : {};

async function load(key: LeagueKey | null, scope: 'season' | 'round', roundNumber: number | undefined, page: number, q: string | undefined): Promise<Rankings> {
  const settings = await loadGameSettings();
  const season = settings.seasonCode;
  const league = key ? await leagueInfo(key) : null;
  // Inside a league the rank shown is the team's place in it, also in a search.
  const ranksIn = (roundId: number | null, ids: number[]) => (key ? leagueRanks(season, key, roundId, ids) : null);
  const rounds = await prisma.round.findMany({
    where: { competition: DEFAULT_COMPETITION, seasonCode: season, userteamRounds: { some: { rank: { not: null } } } },
    orderBy: { number: 'asc' },
    select: { id: true, number: true, name: true, status: true },
  });
  const ranked = rounds.map((r) => ({ number: r.number, name: r.name }));
  const skip = (page - 1) * RANKINGS_PAGE_SIZE;

  // Round: the one asked for, else the latest with ranks (the current Round's provisional ranks once a Turn is done).
  const round = roundNumber !== undefined ? rounds.find((r) => r.number === roundNumber) : rounds.at(-1);

  if (scope === 'season' || (!round && roundNumber === undefined)) {
    const where: Prisma.UserteamWhereInput = { ...leagueWhere(season, key), ...search(q) };
    const [total, teams] = await prisma.$transaction([
      prisma.userteam.count({ where }),
      prisma.userteam.findMany({ where, orderBy: [{ globalRank: { sort: 'asc', nulls: 'last' } }, { id: 'asc' }], skip, take: RANKINGS_PAGE_SIZE, select: { ...teamSelect, globalRank: true, seasonScore: true } }),
    ]);
    const ranks = scope === 'season' ? await ranksIn(null, teams.filter((t) => t.globalRank !== null).map((t) => t.id)) : null;
    const items = teams.map((t) => (scope === 'season' && t.globalRank !== null ? row(t, ranks ? (ranks.get(t.id) ?? null) : t.globalRank, Number(t.seasonScore)) : row(t, null, null)));
    return { scope, league, round: null, rounds: ranked, items, ...pageInfo(total, page, RANKINGS_PAGE_SIZE) };
  }

  if (!round) return { scope, league, round: null, rounds: ranked, items: [], ...pageInfo(0, page, RANKINGS_PAGE_SIZE) };
  const where: Prisma.UserteamRoundWhereInput = { roundId: round.id, rank: { not: null }, userteam: { ...leagueWhere(season, key), ...search(q) } };
  const [total, rows] = await prisma.$transaction([
    prisma.userteamRound.count({ where }),
    prisma.userteamRound.findMany({ where, orderBy: { rank: 'asc' }, skip, take: RANKINGS_PAGE_SIZE, select: { rank: true, score: true, userteam: { select: teamSelect } } }),
  ]);
  const ranks = await ranksIn(round.id, rows.map((r) => r.userteam.id));
  return {
    scope,
    league,
    round: { number: round.number, name: round.name, provisional: round.status !== 'COMPLETED' },
    rounds: ranked,
    items: rows.map((r) => row(r.userteam, ranks ? (ranks.get(r.userteam.id) ?? null) : r.rank!, Number(r.score ?? 0))),
    ...pageInfo(total, page, RANKINGS_PAGE_SIZE),
  };
}

rankingsRouter.get('/rankings', async (req, res) => {
  const { country, club, scope, round, page, q } = parseOrThrow(query, req.query, 'Invalid rankings query.');
  // Only real leagues, so made-up codes can't fill the cache.
  if (club && !(await isSeasonTeam(club))) throw new NotFound('League not found.');
  const league: LeagueKey | null = country ? { kind: 'country', code: country } : club ? { kind: 'club', code: club } : null;
  if (q) {
    res.json(await load(league, scope, round, page, q));
    return;
  }
  res.json(await cached(`rank:${league ? `${league.kind}:${league.code}` : 'global'}:${scope}:${round ?? 'latest'}:${page}`, TTL, () => load(league, scope, round, page, undefined)));
});
