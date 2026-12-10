import { XMLParser } from 'fast-xml-parser';
import { HttpError, type HttpClient } from './http.js';
import {
  clubsResponseSchema,
  gameStatsResponseSchema,
  peopleResponseSchema,
  scheduleSchema,
  seasonGamesResponseSchema,
  type ApiClub,
  type ApiGameStats,
  type ApiRosterEntry,
  type ApiScheduleItem,
  type ApiSeasonGame,
} from './schemas.js';

export const EUROLEAGUE_BASE_URL = 'https://api-live.euroleague.net';

export interface EuroleagueApi {
  getClubs(seasonCode: string): Promise<ApiClub[]>;
  getClubPeople(seasonCode: string, clubCode: string): Promise<ApiRosterEntry[]>;
  getSchedule(seasonCode: string): Promise<ApiScheduleItem[]>;
  /** The v2 games list: tip-off (UTC), venue offset, scores and overtimes for every game of the season. */
  getSeasonGames(seasonCode: string): Promise<ApiSeasonGame[]>;
  /** null when the API has no stats for the game yet (HTTP 204 or 404). */
  getGameStats(seasonCode: string, gameNumber: number): Promise<ApiGameStats | null>;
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

export function createEuroleagueApi(http: HttpClient): EuroleagueApi {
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
  };
}
