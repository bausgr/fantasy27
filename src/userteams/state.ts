// Loads a userteam and everything the rules need (src/shared/team-rules.ts): the status, the current Round,
// the Round base, today's prices and which players have already played this Round.
import { prisma } from '../db.js';
import type { Prisma } from '../generated/prisma/client.js';
import { ACTIVE_TEAM, AVAILABILITY_LABEL, DEFAULT_COMPETITION, EUROLEAGUE } from '../game/rules.js';
import { num } from '../game/fields.js';
import { loadGameSettings } from '../game/settings-routes.js';
import { splitName } from '../public/game-routes.js';
import { isAllowedImageUrl } from '../shared/images.js';
import { emptyDraft, SLOT_LAYOUT, type Draft, type Role, type Slot, type TeamContext, type TeamPlayer, type TeamStatus } from '../shared/team-rules.js';
import { teamTag, type PlayedRound, type TeamPlayerView } from '../shared/userteams.js';
import { NotFound } from '../lib/errors.js';
import { cached, shared } from '../lib/cache.js';
import { effectiveStatus } from '../engine/status.js';

export type Settings = Awaited<ReturnType<typeof loadGameSettings>>;

export const userteamInclude = {
  slots: { orderBy: { slot: 'asc' } },
} as const satisfies Prisma.UserteamInclude;

export type UserteamRow = Prisma.UserteamGetPayload<{ include: typeof userteamInclude }>;

/** The stored Round base: the saved team before the Round's first change. */
export interface RoundBase {
  slots: Slot[];
  captainPlayerId: number | null;
  bank: number;
}

/** The user's own team, or 404 (another player's team is never revealed, a deactivated one is gone). */
export async function findOwnTeam(userId: number, teamId: number): Promise<UserteamRow> {
  const team = await prisma.userteam.findFirst({ where: { id: teamId, userId, ...ACTIVE_TEAM }, include: userteamInclude });
  if (!team) throw new NotFound('Team not found.');
  return team;
}

export const isSaved = (team: Pick<UserteamRow, 'firstSavedAt'>) => team.firstSavedAt !== null;

/** The saved team as a draft (an empty one for a team never saved). */
export function savedDraft(team: UserteamRow): Draft {
  if (!isSaved(team)) return emptyDraft(team.version);
  const bySlot = new Map(team.slots.map((s) => [s.slot, s]));
  const fallback = emptyDraft(team.version);
  return {
    slots: SLOT_LAYOUT.map((layout, i) => {
      const row = bySlot.get(layout.slot);
      return row ? { slot: row.slot, position: row.position, role: row.role, playerId: row.playerId } : fallback.slots[i]!;
    }),
    captainPlayerId: team.captainPlayerId,
    baseVersion: team.version,
  };
}

/**
 * Late join: the start budget plus the late-join credits for every Round before the current one. A team joins
 * in the Round of its first save, so a team never saved always gets today's figure.
 */
export async function lateJoin(settings: Settings): Promise<{ budget: number; roundsPlayed: number }> {
  const round = settings.currentRound;
  const roundsPlayed = round
    ? await shared(`public:shared-rounds-before:${settings.seasonCode}:${round.number}`, () =>
        prisma.round.count({ where: { competition: DEFAULT_COMPETITION, seasonCode: settings.seasonCode, number: { lt: round.number } } }),
      )
    : 0;
  return { budget: Math.round((Number(settings.budget) + Number(settings.lateJoinPerRound) * roundsPlayed) * 10) / 10, roundsPlayed };
}

export const startBudget = async (settings: Settings) => (await lateJoin(settings)).budget;

/** A Round as the team pages need it, one copy for all requests (see `shared`). */
export const roundInfo = (id: number): Promise<TeamSetup['round']> =>
  shared(`public:shared-round:${id}`, () => prisma.round.findUnique({ where: { id }, select: { id: true, number: true, name: true, unlimitedTrades: true } }));

/**
 * Clubs that have already played in this Round: their game's Turn is locked or completed, its lock time has
 * passed, or the game has tipped off. Moved games count in the Turn they were moved to (turn_games). The games come
 * from the shared copy, the clock doesn't: a lock time passes to the second.
 */
export async function clubsThatPlayed(roundId: number, now: Date = new Date()): Promise<Set<string>> {
  const rows = await shared(`public:shared-turn-games:${roundId}`, () =>
    prisma.turnGame.findMany({
      where: { turn: { roundId } },
      select: { turn: { select: { status: true, lockAt: true } }, game: { select: { homeCode: true, awayCode: true, tipOffAt: true } } },
    }),
  );
  const clubs = new Set<string>();
  for (const row of rows) {
    const started =
      row.turn.status !== 'UPCOMING' ||
      (row.turn.lockAt !== null && new Date(row.turn.lockAt) <= now) ||
      (row.game.tipOffAt !== null && new Date(row.game.tipOffAt) <= now);
    if (started) {
      clubs.add(row.game.homeCode);
      clubs.add(row.game.awayCode);
    }
  }
  return clubs;
}

/** Each player's role and the captain in a team's lineup at the Round's latest lock (empty before the first one). */
export interface LockedLineup {
  roles: Map<number, Role>;
  captainId: number | null;
}

/** From the lineup stored at a lock (`userteam_turns.lineup`). */
export function lockedLineup(stored: unknown): LockedLineup {
  const lineup = stored as { slots: { playerId: number; role: Role }[]; captainPlayerId?: number | null } | null | undefined;
  return { roles: new Map((lineup?.slots ?? []).map((s) => [s.playerId, s.role])), captainId: lineup?.captainPlayerId ?? null };
}

async function lineupAtLastLock(userteamId: number, roundId: number): Promise<LockedLineup> {
  const last = await prisma.userteamTurn.findFirst({
    where: { userteamId, turn: { roundId, status: { in: ['LOCKED', 'COMPLETED'] } } },
    orderBy: { turn: { number: 'desc' } },
    select: { lineup: true },
  });
  return lockedLineup(last?.lineup);
}

/**
 * How much the team's total credits (bank + squad) changed with the last Round's new prices: the price changes of the
 * squad at that Round's last lock (trades move credits between the bank and the squad, never the total). Null in the
 * team's first Round, and outside Trades open, the only time the credits are shown.
 */
export async function creditsChange(userteamId: number, setup: TeamSetup): Promise<number | null> {
  if (setup.status !== 'TRADES_OPEN' || !setup.round || setup.round.number < 2) return null;
  const last = await prisma.userteamTurn.findFirst({
    where: { userteamId, turn: { status: 'COMPLETED', round: { seasonCode: setup.settings.seasonCode, number: setup.round.number - 1 } } },
    orderBy: { turn: { number: 'desc' } },
    select: { lineup: true, turn: { select: { roundId: true } } },
  });
  if (!last) return null;
  const lineup = last.lineup as unknown as { slots: { playerId: number }[] };
  return squadPriceChange(last.turn.roundId, lineup.slots.map((s) => s.playerId));
}

/** The sum of a squad's price changes in a completed Round; null when that Round kept no prices for it. */
export async function squadPriceChange(roundId: number, playerIds: number[]): Promise<number | null> {
  const rows = await prisma.playerStatistic.findMany({ where: { roundId, playerId: { in: playerIds } }, select: { priceChange: true } });
  if (!rows.length) return null;
  return Math.round(rows.reduce((sum, r) => sum + Number(r.priceChange ?? 0), 0) * 10) / 10;
}

/** The team's completed Rounds with its points and rank, newest first. */
export async function playedRounds(userteamId: number, seasonCode: string): Promise<PlayedRound[]> {
  const rows = await prisma.userteamRound.findMany({
    where: { userteamId, final: true, score: { not: null }, round: { seasonCode } },
    orderBy: { round: { number: 'desc' } },
    select: { score: true, rank: true, round: { select: { number: true } } },
  });
  return rows.map((r) => ({ number: r.round.number, points: Number(r.score), rank: r.rank }));
}

const playerSelect = (seasonCode: string) =>
  ({
    id: true,
    playerCode: true,
    teamCode: true,
    position: true,
    price: true,
    active: true,
    availabilityStatus: true,
    availabilitySource: true,
    injuryRows: { where: { comments: { not: null } }, select: { status: true, comments: true }, orderBy: { id: 'asc' } },
    elgPlayer: { select: { name: true, rosters: { where: { seasonCode }, select: { teamCode: true, headshotUrl: true, dorsal: true }, orderBy: { externalId: 'desc' } } } },
    team: { select: { name: true, tvCode: true, crestUrl: true } },
  }) as const satisfies Prisma.PlayerSelect;

type PlayerRow = Prisma.PlayerGetPayload<{ select: ReturnType<typeof playerSelect> }>;

/** The status is the stored, current one, also during a season simulation (older injury reports aren't kept). */
export function toPlayerView(row: PlayerRow): TeamPlayerView {
  const headshot = row.elgPlayer.rosters.find((r) => r.teamCode === row.teamCode && r.headshotUrl)?.headshotUrl ?? row.elgPlayer.rosters.find((r) => r.headshotUrl)?.headshotUrl ?? null;
  // Only from his club's own rows: a number he wore elsewhere would be wrong on this jersey.
  const jerseyNumber = row.elgPlayer.rosters.find((r) => r.teamCode === row.teamCode && r.dorsal && /^\d{1,2}$/.test(r.dorsal))?.dorsal;
  // Listed twice: the row his status came from. A status set by hand has nothing to do with the report.
  const note = row.availabilitySource === 'SCRAPER' && row.availabilityStatus !== 'READY' ? row.injuryRows.find((r) => r.status === row.availabilityStatus)?.comments : null;
  return {
    id: row.id,
    code: row.playerCode,
    ...splitName(row.elgPlayer.name),
    position: row.position,
    teamCode: row.teamCode,
    teamTag: teamTag({ code: row.teamCode, tvCode: row.team.tvCode }),
    teamName: row.team.name,
    crestUrl: isAllowedImageUrl(row.team.crestUrl) ? row.team.crestUrl : null,
    headshotUrl: isAllowedImageUrl(headshot) ? headshot : null,
    ...(jerseyNumber && { jerseyNumber }),
    price: num(row.price),
    active: row.active,
    availabilityStatus: row.availabilityStatus,
    availability: AVAILABILITY_LABEL[row.availabilityStatus],
    ...(note && { availabilityNote: note }),
  };
}

/**
 * Hot badge (Phase 6): players whose Round score beat their own price (the price the Round was played at) in
 * each of the season's last 3 completed Rounds. A Round without a game breaks the run (its score is 0). Cached
 * 10 min under market: (cleared by every completion and admin price change).
 */
export async function hotPlayerIds(seasonCode: string): Promise<Set<number>> {
  const ids = await cached(`market:hot:${seasonCode}`, 600, async () => {
    const rows = await prisma.$queryRaw<{ player_id: number }[]>`
      WITH last3 AS (
        SELECT id FROM rounds
         WHERE competition = ${DEFAULT_COMPETITION} AND season_code = ${seasonCode} AND status = 'COMPLETED'
         ORDER BY number DESC LIMIT 3
      )
      SELECT ps.player_id FROM players_statistics ps JOIN last3 ON last3.id = ps.round_id
       WHERE ps.price_before IS NOT NULL AND ps.round_score > ps.price_before
       GROUP BY ps.player_id
      HAVING count(*) = 3 AND (SELECT count(*) FROM last3) = 3`;
    return rows.map((r) => Number(r.player_id));
  });
  return new Set(ids);
}

type PlayerMaps = { rules: Map<number, TeamPlayer>; views: Map<number, TeamPlayerView> };

/**
 * Every game player of the season (about 370), one copy for all requests: a page that opens a team, or a change to
 * one, needs a dozen or two of them, and reading them for each request was most of its cost. Under market:, which
 * every price, status and player change clears. The objects are frozen, since everybody gets the same ones.
 */
export function seasonPlayers(seasonCode: string): Promise<PlayerMaps> {
  return shared(`market:shared-players:${seasonCode}`, async () => {
    const [rows, hot] = await Promise.all([
      prisma.player.findMany({ where: { competition: DEFAULT_COMPETITION, seasonCode }, select: playerSelect(seasonCode) }),
      hotPlayerIds(seasonCode),
    ]);
    const maps: PlayerMaps = { rules: new Map(), views: new Map() };
    for (const row of rows) {
      const v = Object.freeze({ ...toPlayerView(row), hot: hot.has(row.id) });
      maps.views.set(v.id, v);
      maps.rules.set(v.id, Object.freeze({ id: v.id, position: v.position, teamCode: v.teamCode, price: v.price, active: v.active }));
    }
    return maps;
  });
}

function pick<T>(map: Map<number, T>, ids: Iterable<number>): Map<number, T> {
  const picked = new Map<number, T>();
  for (const id of ids) {
    const value = map.get(id);
    if (value !== undefined) picked.set(id, value);
  }
  return picked;
}

/** Game players of the season by id, as the rules see them and as the page shows them. */
export async function loadPlayers(seasonCode: string, ids: Iterable<number>): Promise<{ rules: Map<number, TeamPlayer>; views: TeamPlayerView[] }> {
  const unique = new Set(ids);
  if (unique.size === 0) return { rules: new Map(), views: [] };
  const all = await seasonPlayers(seasonCode);
  return { rules: pick(all.rules, unique), views: [...pick(all.views, unique).values()] };
}

/** The same players for the rules, read from the database now: a save charges today's prices, never a copy's. */
async function currentPlayers(seasonCode: string, ids: Iterable<number>): Promise<Map<number, TeamPlayer>> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return new Map();
  const rows = await prisma.player.findMany({
    where: { id: { in: unique }, competition: DEFAULT_COMPETITION, seasonCode },
    select: { id: true, position: true, teamCode: true, price: true, active: true },
  });
  return new Map(rows.map((r) => [r.id, { id: r.id, position: r.position, teamCode: r.teamCode, price: num(r.price), active: r.active }]));
}

export { playerSelect };

export const draftPlayerIds = (d: Pick<Draft, 'slots'> | null | undefined) =>
  (d?.slots ?? []).map((s) => s.playerId).filter((id): id is number => id !== null);

export interface TeamSetup {
  settings: Settings;
  status: TeamStatus;
  round: { id: number; number: number; name: string; unlimitedTrades: boolean } | null;
  saved: Draft;
  roundBase: RoundBase | null;
  tradesLimit: number | null;
  /** The stored budget once saved; before that, the late-join budget of the current Round. */
  budget: number;
}

/** Everything about the team and the Round except the players (those depend on the draft being checked). */
export async function teamSetup(team: UserteamRow): Promise<TeamSetup> {
  const settings = await loadGameSettings();
  const roundId = settings.currentRound?.id ?? null;
  const [round, roundRow, joinBudget] = await Promise.all([
    roundId ? roundInfo(roundId) : null,
    roundId && isSaved(team) ? prisma.userteamRound.findUnique({ where: { userteamId_roundId: { userteamId: team.id, roundId } }, select: { base: true } }) : null,
    isSaved(team) ? 0 : startBudget(settings),
  ]);
  return setupOf(team, settings, round, (roundRow?.base as unknown as RoundBase | undefined) ?? null, joinBudget);
}

/**
 * The setup from rows already read (the season simulation reads many teams at once). `storedBase` is the team's
 * userteam_rounds row for the Round, if it has one; `joinBudget` is what a team never saved starts with today.
 */
export function setupOf(team: UserteamRow, settings: Settings, round: TeamSetup['round'], storedBase: RoundBase | null, joinBudget: number): TeamSetup {
  const saved = savedDraft(team);
  const roundBase = !isSaved(team) ? null : (storedBase ?? { slots: saved.slots, captainPlayerId: saved.captainPlayerId, bank: Number(team.bank) });
  const roundId = settings.currentRound?.id ?? null;
  const firstRound = !isSaved(team) || (roundId !== null && team.joinedRoundId === roundId);
  const tradesLimit = firstRound || round?.unlimitedTrades ? null : settings.tradesPerRound;
  return { settings, status: effectiveStatus(settings), round, saved, roundBase, tradesLimit, budget: isSaved(team) ? Number(team.budget) : joinBudget };
}

const needsLastLock = (team: UserteamRow, setup: TeamSetup) => setup.round !== null && isSaved(team) && setup.status === 'SUBS_OPEN';

/**
 * The rules context for one check, with the players of the saved team, the Round base and the draft. `fresh` (a
 * save) reads those players from the database instead of the shared copy, and returns no views.
 */
export async function buildContext(team: UserteamRow, setup: TeamSetup, draft: Draft | null, { fresh = false } = {}) {
  const ids = [...draftPlayerIds(setup.saved), ...draftPlayerIds(setup.roundBase), ...draftPlayerIds(draft)];
  const [{ rules, views }, played, locked] = await Promise.all([
    fresh ? currentPlayers(setup.settings.seasonCode, ids).then((rules) => ({ rules, views: [] as TeamPlayerView[] })) : loadPlayers(setup.settings.seasonCode, ids),
    setup.round && isSaved(team) ? clubsThatPlayed(setup.round.id) : new Set<string>(),
    needsLastLock(team, setup) ? lineupAtLastLock(team.id, setup.round!.id) : undefined,
  ]);
  return { ctx: contextOf(team, setup, rules, played, locked), views };
}

/** The rules context from data already read: `rules` holds at least the players of the team, its Round base and the draft. */
export function contextOf(team: UserteamRow, setup: TeamSetup, rules: Map<number, TeamPlayer>, playedClubs: Set<string>, locked?: LockedLineup): TeamContext {
  const played = new Set(
    draftPlayerIds(setup.saved).filter((id) => {
      const p = rules.get(id);
      return p !== undefined && p.position !== 'HC' && playedClubs.has(p.teamCode);
    }),
  );
  return {
    status: setup.status,
    saved: isSaved(team) ? { slots: setup.saved.slots, captainPlayerId: setup.saved.captainPlayerId } : null,
    startBank: isSaved(team) ? Number(team.bank) : setup.budget,
    roundBasePlayerIds: setup.roundBase ? draftPlayerIds(setup.roundBase) : null,
    tradesLimit: setup.tradesLimit,
    maxPerClub: setup.settings.maxPerClub,
    formations: EUROLEAGUE.formations,
    players: rules,
    played,
    lockedRoles: locked?.roles,
    lockedCaptainId: locked?.captainId ?? null,
  };
}
