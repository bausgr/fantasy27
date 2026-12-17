// v2 games list → elg_games tip-off, scores, OT and status (no database, no network).
import { describe, expect, it } from 'vitest';
import { createEuroleagueApi } from '../src/euroleague/client.js';
import type { HttpClient } from '../src/euroleague/http.js';
import { seasonGamesResponseSchema, type ApiSeasonGame } from '../src/euroleague/schemas.js';
import { syncGameResults } from '../src/sync/game-results.js';
import { gameResultChanged, mapGameResult, type GameResult } from '../src/sync/mappers.js';
import { createFakeApi, createFakeDb } from './fakes.js';
import { fixtureJson } from './helpers.js';

const games = seasonGamesResponseSchema.parse(fixtureJson('games-v2.json')).data;
const byCode = (code: string) => games.find((game) => game.identifier === code)!;

describe('v2 games list', () => {
  it('parses the fixture (three games)', () => {
    expect(games.map((game) => game.identifier).sort()).toEqual(['E2026_129', 'E2026_150', 'E2026_379']);
  });

  it('maps a played overtime game, with the overtime points of each side', () => {
    expect(mapGameResult(byCode('E2026_129'))).toMatchObject({ homeScore: 91, awayScore: 87, overtimes: 1, homeOtPoints: 14, awayOtPoints: 10 });
  });

  it('maps a played regular game: tip-off from utcDate, venue offset, no overtime', () => {
    const result = mapGameResult(byCode('E2026_150'));
    expect(result.tipOffAt?.toISOString()).toBe('2026-12-04T19:15:00.000Z');
    expect(result).toMatchObject({ localTimeZone: 2, homeScore: 97, awayScore: 81, overtimes: 0, homeOtPoints: 0, awayOtPoints: 0, gameStatus: 'Confirmed' });
  });

  it('stores no score before the game is played (the API sends 0)', () => {
    expect(mapGameResult(byCode('E2026_379'))).toMatchObject({ homeScore: null, awayScore: null, overtimes: 0 });
  });

  it('counts extra periods and their points, and treats a missing or bad utcDate as no tip-off', () => {
    const base = byCode('E2026_150');
    const twoOt: ApiSeasonGame = {
      ...base,
      utcDate: 'not a date',
      local: { ...base.local, partials: { extraPeriods: { '1': 10, '2': 8 } } },
      road: { ...base.road, partials: { extraPeriods: { '1': 10, '2': null } } },
    };
    expect(mapGameResult(twoOt)).toMatchObject({ overtimes: 2, homeOtPoints: 18, awayOtPoints: 10, tipOffAt: null });
    expect(mapGameResult({ ...base, utcDate: null }).tipOffAt).toBeNull();
  });

  it('compares results by value (dates by instant)', () => {
    const stored: GameResult = mapGameResult(byCode('E2026_150'));
    expect(gameResultChanged(stored, { ...stored, tipOffAt: new Date(stored.tipOffAt!.getTime()) })).toBe(false);
    expect(gameResultChanged(stored, { ...stored, overtimes: 1 })).toBe(true);
    expect(gameResultChanged(stored, { ...stored, awayOtPoints: 5 })).toBe(true);
    expect(gameResultChanged(stored, { ...stored, tipOffAt: null })).toBe(true);
  });

  it('getSeasonGames calls the v2 season games path', async () => {
    const paths: string[] = [];
    const http: HttpClient = {
      getJson: async (path: string) => {
        paths.push(path);
        return fixtureJson('games-v2.json');
      },
      getText: async () => null,
      requestCount: 0,
    } as unknown as HttpClient;
    const result = await createEuroleagueApi(http).getSeasonGames('E2026');
    expect(paths).toEqual(['/v2/competitions/E/seasons/E2026/games']);
    expect(result).toHaveLength(3);
  });
});

describe('syncGameResults', () => {
  const stored = (gameCode: string, overrides: Partial<GameResult> & { locked?: boolean } = {}) => ({
    gameCode,
    locked: false,
    tipOffAt: null,
    localTimeZone: null,
    homeScore: null,
    awayScore: null,
    overtimes: 0,
    homeOtPoints: 0,
    awayOtPoints: 0,
    gameStatus: null,
    ...overrides,
  });

  it('updates changed rows, leaves locked rows and unchanged rows alone, reports unknown games', async () => {
    const unchanged = mapGameResult(byCode('E2026_379'));
    const { db, committed } = createFakeDb({
      gameResults: [stored('E2026_129'), stored('E2026_150', { locked: true }), stored('E2026_379', unchanged)],
    });
    const api = createFakeApi({ getSeasonGames: async () => [...games, { ...byCode('E2026_150'), identifier: 'E2026_999' }] });

    const result = await syncGameResults(db, api, 'E2026');

    expect(result).toEqual({ total: 4, updated: 1, locked: 1, unknown: ['E2026_999'] });
    const updates = committed.filter((op) => op.model === 'elgGame' && op.action === 'update');
    expect(updates).toHaveLength(1);
    expect(updates[0]!.args).toMatchObject({ where: { gameCode: 'E2026_129' }, data: { homeScore: 91, awayScore: 87, overtimes: 1, homeOtPoints: 14, awayOtPoints: 10 } });
  });

  it('writes nothing when nothing changed', async () => {
    const { db, committed } = createFakeDb({ gameResults: [stored('E2026_379', mapGameResult(byCode('E2026_379')))] });
    const result = await syncGameResults(db, createFakeApi({ getSeasonGames: async () => [byCode('E2026_379')] }), 'E2026');
    expect(result.updated).toBe(0);
    expect(committed).toHaveLength(0);
  });
});
