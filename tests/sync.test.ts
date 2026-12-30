import { describe, expect, it, vi } from 'vitest';
import { createEuroleagueApi, parseScheduleXml } from '../src/euroleague/client.js';
import { HttpError, type HttpClient } from '../src/euroleague/http.js';
import { clubsResponseSchema, gameStatsResponseSchema, peopleResponseSchema } from '../src/euroleague/schemas.js';
import { syncGames } from '../src/sync/games.js';
import { syncRosters } from '../src/sync/rosters.js';
import { syncStats } from '../src/sync/stats.js';
import { syncTeams } from '../src/sync/teams.js';
import { createFakeApi, createFakeDb } from './fakes.js';
import { fixtureJson, fixtureText } from './helpers.js';

const stats = gameStatsResponseSchema.parse(fixtureJson('stats.json'));
const statsLineCount = stats.local.players.length + stats.road.players.length;

const pendingGames = [
  { gameCode: 'E2026_1', game: 1, homeCode: 'OLY', awayCode: 'MAD' },
  { gameCode: 'E2026_2', game: 2, homeCode: 'PAN', awayCode: 'PRS' },
  { gameCode: 'E2026_3', game: 3, homeCode: 'OLY', awayCode: 'MAD' },
];

describe('syncStats', () => {
  it('stores both sides, assigns home/road teams and marks the game synced', async () => {
    const { db, committed } = createFakeDb({ pendingGames: pendingGames.slice(0, 1) });
    const api = createFakeApi({ getGameStats: async () => stats });

    const result = await syncStats(db, api, 'E2026');

    expect(result).toMatchObject({ pending: 1, stored: 1, rows: statsLineCount, skipped: [], failed: [] });
    const rows = committed.filter((op) => op.model === 'elgPlayerGameStat').map((op) => op.args['create'] as Record<string, unknown>);
    expect(rows).toHaveLength(statsLineCount);
    expect(rows.filter((row) => row['isHome'] === true).every((row) => row['teamCode'] === 'OLY')).toBe(true);
    expect(rows.filter((row) => row['isHome'] === false).every((row) => row['teamCode'] === 'MAD')).toBe(true);
    const update = committed.find((op) => op.model === 'elgGame' && op.action === 'update');
    expect(update?.args).toMatchObject({ where: { gameCode: 'E2026_1' } });
    expect((update?.args['data'] as { statsSyncedAt: unknown }).statsSyncedAt).toBeInstanceOf(Date);
  });

  it('leaves a game without stats for the next run', async () => {
    const { db, committed } = createFakeDb({ pendingGames: pendingGames.slice(0, 1) });
    const api = createFakeApi({ getGameStats: async () => null });

    const result = await syncStats(db, api, 'E2026');

    expect(result).toMatchObject({ stored: 0, skipped: ['E2026_1'], failed: [] });
    expect(committed).toEqual([]);
  });

  it('keeps going after a failing request or write and reports both', async () => {
    const { db } = createFakeDb({ pendingGames, failTransactionFor: 'E2026_3' });
    const getGameStats = vi.fn(async (_season: string, game: number) => {
      if (game === 1) throw new HttpError(500, 'https://x.test/1');
      return stats;
    });
    vi.spyOn(console, 'error').mockImplementation(() => {});

    const result = await syncStats(db, createFakeApi({ getGameStats }), 'E2026');

    expect(getGameStats).toHaveBeenCalledTimes(3);
    expect(result.stored).toBe(1);
    expect(result.failed.map((failure) => failure.item)).toEqual(['game E2026_1', 'game E2026_3']);
  });
});

describe('syncGames', () => {
  it('adds teams missing from the clubs list and skips malformed rows', async () => {
    const [good] = parseScheduleXml(fixtureText('schedule.xml'));
    const bad = { ...good!, gamecode: 'E2026_999', date: 'someday' };
    const { db, committed, direct } = createFakeDb({ teams: ['PAN'] });
    vi.spyOn(console, 'warn').mockImplementation(() => {});

    const result = await syncGames(db, createFakeApi({ getSchedule: async () => [good!, bad] }), 'E2026');

    expect(result.total).toBe(1);
    expect(result.invalid.map((failure) => failure.item)).toEqual(['schedule row E2026_999']);
    expect(direct[0]?.args).toMatchObject({ data: [{ code: 'PRS', name: 'PARIS BASKETBALL' }] });
    const upsert = committed.find((op) => op.model === 'elgGame');
    expect(upsert?.args).toMatchObject({ where: { gameCode: 'E2026_7' } });
    expect(upsert?.args['update']).not.toHaveProperty('statsSyncedAt');
  });
});

describe('syncRosters', () => {
  it('stores players and head coaches only, and continues after a failing club', async () => {
    const people = peopleResponseSchema.parse(fixtureJson('people.json'));
    const { db, committed } = createFakeDb();
    const getClubPeople = vi.fn(async (_season: string, club: string) => {
      if (club === 'BAD') throw new HttpError(404, 'https://x.test/BAD');
      return people;
    });
    vi.spyOn(console, 'error').mockImplementation(() => {});

    const result = await syncRosters(db, createFakeApi({ getClubPeople }), 'E2025', ['BAD', 'IST']);

    expect(result.rows).toBe(2);
    expect(result.failed).toEqual([{ item: 'club BAD roster', message: 'HTTP 404 for https://x.test/BAD' }]);
    const types = committed.filter((op) => op.model === 'elgSeasonRoster').map((op) => (op.args['create'] as { type: string }).type);
    expect(types).toEqual(['J', 'E']);
  });
});

// Rows edited in the admin panel are locked: the sync still creates missing rows, but never updates locked ones.
describe('locked rows', () => {
  const upserts = (committed: { model: string; args: Record<string, unknown> }[], model: string) =>
    committed.filter((op) => op.model === model).map((op) => op.args);
  const keyOf = (args: Record<string, unknown>) => Object.values(args['where'] as Record<string, unknown>)[0];

  it('syncTeams leaves locked teams unchanged', async () => {
    const clubs = clubsResponseSchema.parse(fixtureJson('clubs.json')).data;
    const lockedCode = clubs[0]!.code;
    const { db, committed } = createFakeDb({ locks: { teams: [lockedCode] } });

    await syncTeams(db, createFakeApi({ getClubs: async () => clubs }), 'E2026');

    for (const args of upserts(committed, 'elgTeam')) {
      if (keyOf(args) === lockedCode) expect(args['update']).toEqual({});
      else expect(args['update']).toHaveProperty('name');
      expect(args['create']).toHaveProperty('name');
    }
  });

  it('syncRosters leaves locked players and stints unchanged', async () => {
    const people = peopleResponseSchema.parse(fixtureJson('people.json'));
    const player = people.find((entry) => entry.type === 'J')!;
    const coach = people.find((entry) => entry.type === 'E')!;
    const { db, committed } = createFakeDb({ locks: { players: [player.person.code], stints: [coach.externalId] } });

    await syncRosters(db, createFakeApi({ getClubPeople: async () => people }), 'E2025', ['IST']);

    const players = upserts(committed, 'elgPlayer');
    expect(players.find((args) => keyOf(args) === player.person.code)?.['update']).toEqual({});
    expect(players.find((args) => keyOf(args) === coach.person.code)?.['update']).toHaveProperty('name');
    const stints = upserts(committed, 'elgSeasonRoster');
    expect(stints.find((args) => keyOf(args) === coach.externalId)?.['update']).toEqual({});
    expect(stints.find((args) => keyOf(args) === player.externalId)?.['update']).toHaveProperty('teamCode');
  });

  it('syncGames leaves a locked game unchanged', async () => {
    const [game] = parseScheduleXml(fixtureText('schedule.xml'));
    const { db, committed } = createFakeDb({ teams: ['PAN', 'PRS'], locks: { games: [game!.gamecode] } });

    await syncGames(db, createFakeApi({ getSchedule: async () => [game!] }), 'E2026');

    const [args] = upserts(committed, 'elgGame');
    expect(args?.['update']).toEqual({});
    expect(args?.['create']).toHaveProperty('gameCode', game!.gamecode);
  });

  it('syncStats leaves locked stat lines and players unchanged but still marks the game synced', async () => {
    const lockedCode = stats.local.players[0]!.player.person.code;
    const { db, committed } = createFakeDb({
      pendingGames: pendingGames.slice(0, 1),
      locks: { lines: [lockedCode], players: [lockedCode] },
    });

    const result = await syncStats(db, createFakeApi({ getGameStats: async () => stats }), 'E2026');

    expect(result.stored).toBe(1);
    const lines = upserts(committed, 'elgPlayerGameStat');
    const locked = lines.find((args) => (args['where'] as { gameCode_playerCode: { playerCode: string } }).gameCode_playerCode.playerCode === lockedCode);
    expect(locked?.['update']).toEqual({});
    expect(lines.filter((args) => args !== locked).every((args) => 'points' in (args['update'] as object))).toBe(true);
    expect(upserts(committed, 'elgPlayer').find((args) => keyOf(args) === lockedCode)?.['update']).toEqual({});
    expect(committed.some((op) => op.model === 'elgGame' && op.action === 'update')).toBe(true);
  });
});

describe('createEuroleagueApi', () => {
  function fakeHttp(getJson: HttpClient['getJson']): HttpClient {
    return { getJson, getText: async () => null, requestCount: 0 };
  }

  it('builds the stats URL from the season code', async () => {
    const getJson = vi.fn(async () => fixtureJson('stats.json'));
    await createEuroleagueApi(fakeHttp(getJson)).getGameStats('E2026', 7);
    expect(getJson).toHaveBeenCalledWith('/v3/competitions/E/seasons/E2026/games/7/stats');
  });

  it('treats a 404 for game stats as "no stats yet"', async () => {
    const api = createEuroleagueApi(
      fakeHttp(async () => {
        throw new HttpError(404, 'https://x.test');
      }),
    );
    expect(await api.getGameStats('E2026', 7)).toBeNull();
  });

  it('asks the live site for the box score, and only when it has a client for it', async () => {
    const getJson = vi.fn(async () => null);
    const main = vi.fn(async () => null);
    expect(await createEuroleagueApi(fakeHttp(main), fakeHttp(getJson)).getLiveBoxscore('E2026', 7)).toBeNull(); // not started: an empty answer
    expect(getJson).toHaveBeenCalledWith('/api/Boxscore?gamecode=7&seasoncode=E2026');
    expect(await createEuroleagueApi(fakeHttp(main)).getLiveBoxscore('E2026', 7)).toBeNull();
    expect(main).not.toHaveBeenCalled();
  });

  it('still throws other HTTP errors', async () => {
    const api = createEuroleagueApi(
      fakeHttp(async () => {
        throw new HttpError(500, 'https://x.test');
      }),
    );
    await expect(api.getGameStats('E2026', 7)).rejects.toThrow('HTTP 500');
  });

  it('returns no people for an empty roster response', async () => {
    const api = createEuroleagueApi(fakeHttp(async () => null));
    expect(await api.getClubPeople('E2026', 'IST')).toEqual([]);
  });
});
