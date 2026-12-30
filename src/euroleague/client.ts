import { XMLParser } from 'fast-xml-parser';
import { HttpError, type HttpClient } from './http.js';
import {
  clubsResponseSchema,
  gameStatsResponseSchema,
  liveBoxscoreSchema,
  peopleResponseSchema,
  scheduleSchema,
  seasonGameSchema,
  seasonGamesResponseSchema,
  type ApiClub,
  type ApiGameStats,
  type ApiLiveBoxscore,
  type ApiRosterEntry,
  type ApiScheduleItem,
  type ApiSeasonGame,
} from './schemas.js';

export const EUROLEAGUE_BASE_URL = 'https://api-live.euroleague.net';
/** The live site: the only address with the score and the stats while a game is on (the other one stays at 0-0 until the end). */
export const EUROLEAGUE_LIVE_URL = 'https://live.euroleague.net';

export interface EuroleagueApi {
  getClubs(seasonCode: string): Promise<ApiClub[]>;
  getClubPeople(seasonCode: string, clubCode: string): Promise<ApiRosterEntry[]>;
  getSchedule(seasonCode: string): Promise<ApiScheduleItem[]>;
  /** The v2 games list: tip-off (UTC), venue offset, scores and overtimes for every game of the season. */
  getSeasonGames(seasonCode: string): Promise<ApiSeasonGame[]>;
  /**
   * One game's header from the v2 API (score, status, overtimes; ~2 KB), for the live poller. Same item shape as
   * the season games list. null when the API doesn't know the game (204 or 404).
   */
  getGame(seasonCode: string, gameNumber: number): Promise<ApiSeasonGame | null>;
  /** null when the API has no stats for the game yet (HTTP 204 or 404). */
  getGameStats(seasonCode: string, gameNumber: number): Promise<ApiGameStats | null>;
  /** The live site's box score, from tip-off on. null before it, or without a client for the live site. */
  getLiveBoxscore(seasonCode: string, gameNumber: number): Promise<ApiLiveBoxscore | null>;
}

/** "E2026" → competition "E". */
function competitionOf(seasonCode: string): string {
  return seasonCode.slice(0, 1);
}

const xmlParser = new XMLParser({
  ignoreAttributes: true,
  parseTagValue: false,
  trimValues: false,
  isArray: (name) => name === 'item',
});

export function parseScheduleXml(xml: string): ApiScheduleItem[] {
  return scheduleSchema.parse(xmlParser.parse(xml)).schedule.item;
}

/** `live`: the client for EUROLEAGUE_LIVE_URL (only the engine needs it). */
export function createEuroleagueApi(http: HttpClient, live?: HttpClient): EuroleagueApi {
  const seasonPath = (seasonCode: string) =>
    `/v2/competitions/${encodeURIComponent(competitionOf(seasonCode))}/seasons/${encodeURIComponent(seasonCode)}`;

  return {
    async getClubs(seasonCode) {
      const json = await http.getJson(`${seasonPath(seasonCode)}/clubs`);
      return json === null ? [] : clubsResponseSchema.parse(json).data;
    },

    async getClubPeople(seasonCode, clubCode) {
      const json = await http.getJson(`${seasonPath(seasonCode)}/clubs/${encodeURIComponent(clubCode)}/people`);
      return json === null ? [] : peopleResponseSchema.parse(json);
    },

    async getSchedule(seasonCode) {
      const xml = await http.getText(`/v1/schedules?seasonCode=${encodeURIComponent(seasonCode)}`);
      return xml === null ? [] : parseScheduleXml(xml);
    },

    async getSeasonGames(seasonCode) {
      const json = await http.getJson(`${seasonPath(seasonCode)}/games`);
      return json === null ? [] : seasonGamesResponseSchema.parse(json).data;
    },

    async getGame(seasonCode, gameNumber) {
      let json: unknown;
      try {
        json = await http.getJson(`${seasonPath(seasonCode)}/games/${gameNumber}`);
      } catch (error) {
        if (error instanceof HttpError && error.status === 404) return null;
        throw error;
      }
      if (json === null) return null;
      // The item itself, or (defensively) wrapped in { data } like the list.
      const item = typeof json === 'object' && json !== null && 'data' in json && !('identifier' in json) ? (json as { data: unknown }).data : json;
      return seasonGameSchema.parse(item);
    },

    async getGameStats(seasonCode, gameNumber) {
      const path =
        `/v3/competitions/${encodeURIComponent(competitionOf(seasonCode))}` +
        `/seasons/${encodeURIComponent(seasonCode)}/games/${gameNumber}/stats`;
      let json: unknown;
      try {
        json = await http.getJson(path);
      } catch (error) {
        // A game the schedule marks played but the stats service does not know yet.
        if (error instanceof HttpError && error.status === 404) return null;
        throw error;
      }
      return json === null ? null : gameStatsResponseSchema.parse(json);
    },

    async getLiveBoxscore(seasonCode, gameNumber) {
      if (!live) return null;
      let json: unknown;
      try {
        json = await live.getJson(`/api/Boxscore?gamecode=${gameNumber}&seasoncode=${encodeURIComponent(seasonCode)}`);
      } catch (error) {
        if (error instanceof HttpError && error.status === 404) return null;
        throw error;
      }
      return json === null ? null : liveBoxscoreSchema.parse(json);
    },
  };
}
