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
import { cached } from '../lib/cache.js';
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
    ? await prisma.round.count({ where: { competition: DEFAULT_COMPETITION, seasonCode: settings.seasonCode, number: { lt: round.number } } })
    : 0;
  return { budget: Math.round((Number(settings.budget) + Number(settings.lateJoinPerRound) * roundsPlayed) * 10) / 10, roundsPlayed };
}

export const startBudget = async (settings: Settings) => (await lateJoin(settings)).budget;

/**
 * Clubs that have already played in this Round: their game's Turn is locked or completed, its lock time has
 * passed, or the game has tipped off. Moved games count in the Turn they were moved to (turn_games).
 */
export async function clubsThatPlayed(roundId: number, now: Date = new Date()): Promise<Set<string>> {
  const rows = await prisma.turnGame.findMany({
    where: { turn: { roundId } },
    select: { turn: { select: { status: true, lockAt: true } }, game: { select: { homeCode: true, awayCode: true, tipOffAt: true } } },
  });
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

/** Each player's role and the captain in the team's lineup at the Round's latest lock (empty before the first one). */
async function lineupAtLastLock(userteamId: number, roundId: number): Promise<{ roles: Map<number, Role>; captainId: number | null }> {
  const last = await prisma.userteamTurn.findFirst({
    where: { userteamId, turn: { roundId, status: { in: ['LOCKED', 'COMPLETED'] } } },
    orderBy: { turn: { number: 'desc' } },
    select: { lineup: true },
  });
  const lineup = last?.lineup as unknown as { slots: { playerId: number; role: Role }[]; captainPlayerId?: number | null } | undefined;
  return { roles: new Map((lineup?.slots ?? []).map((s) => [s.playerId, s.role])), captainId: lineup?.captainPlayerId ?? null };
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

/** Game players of the season by id, as the rules see them and as the page shows them. */
export async function loadPlayers(seasonCode: string, ids: Iterable<number>): Promise<{ rules: Map<number, TeamPlayer>; views: TeamPlayerView[] }> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return { rules: new Map(), views: [] };
  const [rows, hot] = await Promise.all([
    prisma.player.findMany({
      where: { id: { in: unique }, competition: DEFAULT_COMPETITION, seasonCode },
      select: playerSelect(seasonCode),
    }),
    hotPlayerIds(seasonCode),
  ]);
  const views = rows.map((row) => ({ ...toPlayerView(row), hot: hot.has(row.id) }));
  return { rules: new Map(views.map((v) => [v.id, { id: v.id, position: v.position, teamCode: v.teamCode, price: v.price, active: v.active }])), views };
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
  const [round, roundRow, budget] = await Promise.all([
    roundId ? prisma.round.findUnique({ where: { id: roundId }, select: { id: true, number: true, name: true, unlimitedTrades: true } }) : null,
    roundId && isSaved(team) ? prisma.userteamRound.findUnique({ where: { userteamId_roundId: { userteamId: team.id, roundId } } }) : null,
    isSaved(team) ? Number(team.budget) : startBudget(settings),
  ]);
  const saved = savedDraft(team);
  const roundBase: RoundBase | null = !isSaved(team)
    ? null
    : roundRow
      ? (roundRow.base as unknown as RoundBase)
      : { slots: saved.slots, captainPlayerId: saved.captainPlayerId, bank: Number(team.bank) };
  const firstRound = !isSaved(team) || (roundId !== null && team.joinedRoundId === roundId);
  const tradesLimit = firstRound || round?.unlimitedTrades ? null : settings.tradesPerRound;
  return { settings, status: effectiveStatus(settings), round, saved, roundBase, tradesLimit, budget };
}

/** The rules context for one check, with the players of the saved team, the Round base and the draft. */
export async function buildContext(team: UserteamRow, setup: TeamSetup, draft: Draft | null) {
  const ids = [...draftPlayerIds(setup.saved), ...draftPlayerIds(setup.roundBase), ...draftPlayerIds(draft)];
  const [{ rules, views }, played] = await Promise.all([
    loadPlayers(setup.settings.seasonCode, ids),
    setup.round && isSaved(team) ? clubsThatPlayed(setup.round.id) : Promise.resolve(new Set<string>()),
  ]);
  const playedIds = new Set(
    draftPlayerIds(setup.saved).filter((id) => {
      const p = rules.get(id);
      return p !== undefined && p.position !== 'HC' && played.has(p.teamCode);
    }),
  );
  const locked = setup.round && isSaved(team) && setup.status === 'SUBS_OPEN' ? await lineupAtLastLock(team.id, setup.round.id) : undefined;
  const ctx: TeamContext = {
    status: setup.status,
    saved: isSaved(team) ? { slots: setup.saved.slots, captainPlayerId: setup.saved.captainPlayerId } : null,
    startBank: isSaved(team) ? Number(team.bank) : setup.budget,
    roundBasePlayerIds: setup.roundBase ? draftPlayerIds(setup.roundBase) : null,
    tradesLimit: setup.tradesLimit,
    maxPerClub: setup.settings.maxPerClub,
    formations: EUROLEAGUE.formations,
    players: rules,
    played: playedIds,
    lockedRoles: locked?.roles,
    lockedCaptainId: locked?.captainId ?? null,
  };
  return { ctx, views };
}
