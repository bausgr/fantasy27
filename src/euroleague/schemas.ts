import { z } from 'zod';

const optionalString = z.string().nullish();

const countrySchema = z
  .object({
    code: optionalString,
    name: optionalString,
  })
  .nullish();

export const clubSchema = z.object({
  code: z.string().min(1),
  name: z.string(),
  abbreviatedName: optionalString,
  editorialName: optionalString,
  tvCode: optionalString,
  country: countrySchema,
  city: optionalString,
  venueCode: optionalString,
  address: optionalString,
  website: optionalString,
  ticketsUrl: optionalString,
  twitterAccount: optionalString,
  president: optionalString,
  phone: optionalString,
  images: z.object({ crest: optionalString }).nullish(),
});
export type ApiClub = z.infer<typeof clubSchema>;

export const clubsResponseSchema = z.object({
  data: z.array(clubSchema),
  total: z.number().optional(),
});

export const personSchema = z.object({
  code: z.string().min(1),
  name: z.string(),
  alias: optionalString,
  passportName: optionalString,
  passportSurname: optionalString,
  jerseyName: optionalString,
  abbreviatedName: optionalString,
  country: countrySchema,
  height: z.number().nullish(),
  weight: z.number().nullish(),
  birthDate: optionalString,
  birthCountry: countrySchema,
  isReferee: z.boolean().nullish(),
});
export type ApiPerson = z.infer<typeof personSchema>;

export const rosterEntrySchema = z.object({
  person: personSchema,
  type: z.string(),
  typeName: optionalString,
  active: z.boolean(),
  startDate: optionalString,
  endDate: optionalString,
  dorsal: z.union([z.string(), z.number()]).nullish(),
  position: z.number().int().nullish(),
  positionName: optionalString,
  lastTeam: optionalString,
  externalId: z.number().int(),
  images: z.object({ headshot: optionalString }).nullish(),
  club: z.object({ code: z.string().min(1) }),
});
export type ApiRosterEntry = z.infer<typeof rosterEntrySchema>;

export const peopleResponseSchema = z.array(rosterEntrySchema);

const int = z.number().int();

export const playerStatsSchema = z.object({
  timePlayed: int,
  valuation: int,
  points: int,
  fieldGoalsMade2: int,
  fieldGoalsAttempted2: int,
  fieldGoalsMade3: int,
  fieldGoalsAttempted3: int,
  freeThrowsMade: int,
  freeThrowsAttempted: int,
  fieldGoalsMadeTotal: int,
  fieldGoalsAttemptedTotal: int,
  accuracyMade: int,
  accuracyAttempted: int,
  totalRebounds: int,
  defensiveRebounds: int,
  offensiveRebounds: int,
  assistances: int,
  steals: int,
  turnovers: int,
  blocksFavour: int,
  blocksAgainst: int,
  foulsCommited: int,
  foulsReceived: int,
  plusMinus: int,
  dorsal: z.union([z.number(), z.string()]).nullish(),
  startFive: z.boolean(),
  startFive2: z.boolean(),
});
export type ApiPlayerStats = z.infer<typeof playerStatsSchema>;

export const statLineSchema = z.object({
  player: z.object({
    person: personSchema,
    club: z.object({ code: z.string() }).nullish(),
  }),
  stats: playerStatsSchema,
});
export type ApiStatLine = z.infer<typeof statLineSchema>;

const statsSideSchema = z.object({
  players: z.array(statLineSchema),
});

export const gameStatsResponseSchema = z.object({
  local: statsSideSchema,
  road: statsSideSchema,
});
export type ApiGameStats = z.infer<typeof gameStatsResponseSchema>;

/** Schedule XML values arrive as strings; empty tags arrive as "". */
const xmlText = z.union([z.string(), z.number(), z.boolean()]).transform((v) => String(v).trim());

export const scheduleItemSchema = z.object({
  gameday: xmlText,
  round: xmlText,
  group: xmlText,
  game: xmlText,
  gamecode: xmlText,
  date: xmlText,
  startime: xmlText.optional(),
  endtime: xmlText.optional(),
  arenacode: xmlText.optional(),
  arenaname: xmlText.optional(),
  arenacapacity: xmlText.optional(),
  hometeam: xmlText,
  homecode: xmlText,
  hometv: xmlText.optional(),
  awayteam: xmlText,
  awaycode: xmlText,
  awaytv: xmlText.optional(),
  confirmeddate: xmlText,
  confirmedtime: xmlText,
  played: xmlText,
});
export type ApiScheduleItem = z.infer<typeof scheduleItemSchema>;

export const scheduleSchema = z.object({
  // An empty <schedule/> parses as "" rather than an object.
  schedule: z.preprocess(
    (value) => (typeof value === "object" && value !== null ? value : {}),
    z.object({
      item: z.array(scheduleItemSchema).default([]),
    }),
  ),
});

const seasonGameSideSchema = z.object({
  club: z.object({ code: z.string().min(1) }).nullish(),
  /** 0 before the game is played. */
  score: z.number().nullish(),
  partials: z
    .object({
      /** One key per overtime ("1", "2", …); {} when there was none. */
      extraPeriods: z.record(z.string(), z.number().nullish()).nullish(),
    })
    .nullish(),
});

/** One game of the v2 season games list (only the fields the sync stores). */
export const seasonGameSchema = z.object({
  /** e.g. "E2026_150" (= elg_games.game_code) */
  identifier: z.string().min(1),
  gameCode: z.number().int(),
  played: z.boolean(),
  /** Tip-off in UTC, e.g. "2026-12-04T19:15:00Z". */
  utcDate: optionalString,
  /** The venue's UTC offset in hours. */
  localTimeZone: z.number().nullish(),
  confirmedHour: z.boolean().nullish(),
  gameStatus: optionalString,
  local: seasonGameSideSchema,
  road: seasonGameSideSchema,
});
export type ApiSeasonGame = z.infer<typeof seasonGameSchema>;

/** "P013506   " (the live site) → "013506" (the other addresses and elg_players). */
const livePlayerCode = z.string().transform((v) => v.trim().replace(/^P/, ''));
/** "12:34" → 754 seconds; "DNP" (not on the court yet) → 0. */
const liveMinutes = z.string().transform((v) => {
  const [, minutes, seconds] = /^(\d+):(\d{2})$/.exec(v.trim()) ?? [];
  return minutes === undefined ? 0 : Number(minutes) * 60 + Number(seconds);
});

/** One player of the live site's box score. */
const livePlayerSchema = z.object({
  Player_ID: livePlayerCode,
  Team: z.string().transform((v) => v.trim()),
  Minutes: liveMinutes,
  Points: int,
  FieldGoalsMade2: int,
  FieldGoalsAttempted2: int,
  FieldGoalsMade3: int,
  FieldGoalsAttempted3: int,
  FreeThrowsMade: int,
  FreeThrowsAttempted: int,
  TotalRebounds: int,
  Assistances: int,
  Steals: int,
  Turnovers: int,
  BlocksFavour: int,
  BlocksAgainst: int,
  FoulsCommited: int,
  FoulsReceived: int,
  Valuation: int,
});

/** The live site's box score (live.euroleague.net/api/Boxscore): home first in both lists. */
export const liveBoxscoreSchema = z.object({
  /** Points per quarter: Quarter1 … Quarter4, then Extra1, Extra2, … */
  ByQuarter: z.array(z.record(z.string(), z.unknown())).length(2),
  Stats: z.array(z.object({ PlayersStats: z.array(livePlayerSchema) })).length(2),
});
export type ApiLiveBoxscore = z.infer<typeof liveBoxscoreSchema>;

export const seasonGamesResponseSchema = z.object({
  data: z.array(seasonGameSchema),
  total: z.number().optional(),
});
