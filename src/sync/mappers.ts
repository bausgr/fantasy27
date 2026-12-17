import type { Prisma } from '../generated/prisma/client.js';
import type {
  ApiClub,
  ApiPerson,
  ApiRosterEntry,
  ApiScheduleItem,
  ApiSeasonGame,
  ApiStatLine,
} from '../euroleague/schemas.js';

/** Roster types that are stored: J = player, E = head coach. */
export const STORED_ROSTER_TYPES: ReadonlySet<string> = new Set(['J', 'E']);

/** Trims; empty or missing → null. */
export function text(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

/** 0, negative or missing → null (the API sends 0 for unknown height, weight, position). */
export function positiveInt(value: number | null | undefined): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : null;
}

function intOrNull(value: string | number | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  const s = String(value).trim();
  if (!/^-?\d+$/.test(s)) return null;
  return Number(s);
}

function requiredInt(value: string, field: string): number {
  const n = intOrNull(value);
  if (n === null) throw new Error(`Expected an integer for ${field}, got "${value}"`);
  return n;
}

function bool(value: string): boolean {
  return value.trim().toLowerCase() === 'true';
}

/**
 * API timestamps such as "2026-01-05T10:35:47.366" carry no timezone.
 * They are stored as-is (read as UTC) so the database shows the same wall-clock value.
 */
export function apiDateTime(value: string | null | undefined): Date | null {
  const s = text(value);
  if (s === null) return null;
  const hasZone = /(Z|[+-]\d{2}:?\d{2})$/.test(s);
  const date = new Date(hasZone ? s : `${s}Z`);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** "1999-06-23T00:00:00" → 1999-06-23 (UTC midnight, for a DATE column). */
export function apiDate(value: string | null | undefined): Date | null {
  const s = text(value);
  const match = s?.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return null;
  return new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
}

const MONTHS: Record<string, number> = {
  jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11,
};

/** Schedule dates such as "Sep 30, 2025" → 2025-09-30 (UTC midnight, for a DATE column). */
export function scheduleDate(value: string): Date {
  const match = value.trim().match(/^([A-Za-z]{3})[a-z]*\.?\s+(\d{1,2}),\s*(\d{4})$/);
  const month = match ? MONTHS[match[1]!.toLowerCase()] : undefined;
  if (!match || month === undefined) throw new Error(`Unrecognised schedule date "${value}"`);
  return new Date(Date.UTC(Number(match[3]), month, Number(match[2])));
}

export function mapTeam(club: ApiClub): Prisma.ElgTeamCreateInput {
  return {
    code: club.code,
    name: club.name.trim(),
    abbreviatedName: text(club.abbreviatedName),
    editorialName: text(club.editorialName),
    tvCode: text(club.tvCode),
    countryCode: text(club.country?.code),
    countryName: text(club.country?.name),
    city: text(club.city),
    venueCode: text(club.venueCode),
    address: text(club.address),
    website: text(club.website),
    ticketsUrl: text(club.ticketsUrl),
    twitterAccount: text(club.twitterAccount),
    president: text(club.president),
    phone: text(club.phone),
    crestUrl: text(club.images?.crest),
  };
}

export function mapPlayer(person: ApiPerson): Prisma.ElgPlayerCreateInput {
  return {
    code: person.code,
    name: person.name.trim(),
    alias: text(person.alias),
    passportName: text(person.passportName),
    passportSurname: text(person.passportSurname),
    jerseyName: text(person.jerseyName),
    abbreviatedName: text(person.abbreviatedName),
    countryCode: text(person.country?.code),
    countryName: text(person.country?.name),
    height: positiveInt(person.height),
    weight: positiveInt(person.weight),
    birthDate: apiDate(person.birthDate),
    birthCountryCode: text(person.birthCountry?.code),
    birthCountryName: text(person.birthCountry?.name),
    isReferee: person.isReferee ?? false,
  };
}

export function mapRosterEntry(
  entry: ApiRosterEntry,
  seasonCode: string,
  teamCode: string,
): Prisma.ElgSeasonRosterUncheckedCreateInput {
  return {
    externalId: entry.externalId,
    seasonCode,
    teamCode,
    playerCode: entry.person.code,
    type: entry.type,
    typeName: text(entry.typeName),
    active: entry.active,
    startDate: apiDateTime(entry.startDate),
    endDate: apiDateTime(entry.endDate),
    dorsal: entry.dorsal === null || entry.dorsal === undefined ? null : text(String(entry.dorsal)),
    position: positiveInt(entry.position),
    positionName: text(entry.positionName),
    lastTeam: text(entry.lastTeam),
    headshotUrl: text(entry.images?.headshot),
  };
}

export function mapGame(item: ApiScheduleItem, seasonCode: string): Prisma.ElgGameUncheckedCreateInput {
  return {
    gameCode: item.gamecode,
    seasonCode,
    game: requiredInt(item.game, `game (${item.gamecode})`),
    gameday: requiredInt(item.gameday, `gameday (${item.gamecode})`),
    round: item.round,
    groupName: item.group,
    date: scheduleDate(item.date),
    startTime: text(item.startime),
    endTime: text(item.endtime),
    arenaCode: text(item.arenacode),
    arenaName: text(item.arenaname),
    arenaCapacity: positiveInt(intOrNull(item.arenacapacity)),
    homeTeam: item.hometeam,
    homeCode: item.homecode,
    homeTv: text(item.hometv),
    awayTeam: item.awayteam,
    awayCode: item.awaycode,
    awayTv: text(item.awaytv),
    confirmedDate: bool(item.confirmeddate),
    confirmedTime: bool(item.confirmedtime),
    played: bool(item.played),
  };
}

export function mapStatLine(
  line: ApiStatLine,
  gameCode: string,
  teamCode: string,
  isHome: boolean,
): Prisma.ElgPlayerGameStatUncheckedCreateInput {
  const s = line.stats;
  return {
    gameCode,
    playerCode: line.player.person.code,
    teamCode,
    isHome,
    dorsal: intOrNull(s.dorsal),
    startFive: s.startFive,
    startFive2: s.startFive2,
    timePlayed: s.timePlayed,
    valuation: s.valuation,
    points: s.points,
    fieldGoalsMade2: s.fieldGoalsMade2,
    fieldGoalsAttempted2: s.fieldGoalsAttempted2,
    fieldGoalsMade3: s.fieldGoalsMade3,
    fieldGoalsAttempted3: s.fieldGoalsAttempted3,
    freeThrowsMade: s.freeThrowsMade,
    freeThrowsAttempted: s.freeThrowsAttempted,
    fieldGoalsMadeTotal: s.fieldGoalsMadeTotal,
    fieldGoalsAttemptedTotal: s.fieldGoalsAttemptedTotal,
    accuracyMade: s.accuracyMade,
    accuracyAttempted: s.accuracyAttempted,
    totalRebounds: s.totalRebounds,
    defensiveRebounds: s.defensiveRebounds,
    offensiveRebounds: s.offensiveRebounds,
    assistances: s.assistances,
    steals: s.steals,
    turnovers: s.turnovers,
    blocksFavour: s.blocksFavour,
    blocksAgainst: s.blocksAgainst,
    foulsCommited: s.foulsCommited,
    foulsReceived: s.foulsReceived,
    plusMinus: s.plusMinus,
  };
}

/** Upsert update payload: everything except the key fields. */
export function withoutKeys<T extends object, K extends keyof T>(data: T, keys: readonly K[]): Omit<T, K> {
  const copy = { ...data };
  for (const key of keys) delete copy[key];
  return copy;
}

/** The elg_games columns that come from the v2 games list. */
export interface GameResult {
  tipOffAt: Date | null;
  localTimeZone: number | null;
  homeScore: number | null;
  awayScore: number | null;
  overtimes: number;
  homeOtPoints: number;
  awayOtPoints: number;
  gameStatus: string | null;
}

type GameSide = Pick<ApiSeasonGame['local'], 'partials'>;

/** Number of extra periods on either side (both sides list the same periods). */
export function extraPeriodCount(local: GameSide, road: GameSide): number {
  return Math.max(Object.keys(local.partials?.extraPeriods ?? {}).length, Object.keys(road.partials?.extraPeriods ?? {}).length);
}

/** Points one side scored in overtime: the sum of its extra periods (missing or null periods count 0). */
export function overtimePoints(side: GameSide): number {
  return Object.values(side.partials?.extraPeriods ?? {}).reduce<number>(
    (sum, value) => sum + (typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : 0),
    0,
  );
}

/**
 * v2 games list item → result columns. Scores are null until the game is played (the API sends 0).
 * Overtimes = the number of extra periods; OT points = each side's points in them.
 */
export function mapGameResult(item: ApiSeasonGame): GameResult {
  const score = (value: number | null | undefined) =>
    item.played && typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : null;
  const tipOff = text(item.utcDate) === null ? null : new Date(item.utcDate!);
  return {
    tipOffAt: tipOff && !Number.isNaN(tipOff.getTime()) ? tipOff : null,
    localTimeZone: typeof item.localTimeZone === 'number' ? Math.round(item.localTimeZone) : null,
    homeScore: score(item.local.score),
    awayScore: score(item.road.score),
    overtimes: extraPeriodCount(item.local, item.road),
    homeOtPoints: item.played ? overtimePoints(item.local) : 0,
    awayOtPoints: item.played ? overtimePoints(item.road) : 0,
    gameStatus: text(item.gameStatus),
  };
}

/** True when any result column differs (dates compared by instant). */
export function gameResultChanged(stored: GameResult, next: GameResult): boolean {
  const time = (date: Date | null) => (date === null ? null : date.getTime());
  return (
    time(stored.tipOffAt) !== time(next.tipOffAt) ||
    stored.localTimeZone !== next.localTimeZone ||
    stored.homeScore !== next.homeScore ||
    stored.awayScore !== next.awayScore ||
    stored.overtimes !== next.overtimes ||
    stored.homeOtPoints !== next.homeOtPoints ||
    stored.awayOtPoints !== next.awayOtPoints ||
    stored.gameStatus !== next.gameStatus
  );
}
