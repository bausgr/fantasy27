import { describe, expect, it } from 'vitest';
import { parseScheduleXml } from '../src/euroleague/client.js';
import { clubsResponseSchema, gameStatsResponseSchema, peopleResponseSchema } from '../src/euroleague/schemas.js';
import {
  apiDate,
  apiDateTime,
  mapGame,
  mapPlayer,
  mapRosterEntry,
  mapStatLine,
  mapTeam,
  scheduleDate,
  STORED_ROSTER_TYPES,
  text,
  withoutKeys,
} from '../src/sync/mappers.js';
import { fixtureJson, fixtureText } from './helpers.js';

const people = peopleResponseSchema.parse(fixtureJson('people.json'));

describe('value helpers', () => {
  it('turns blank strings into null', () => {
    expect(text('  ')).toBeNull();
    expect(text(null)).toBeNull();
    expect(text(' A ')).toBe('A');
  });

  it('parses schedule dates as UTC dates', () => {
    expect(scheduleDate('Sep 30, 2025').toISOString()).toBe('2025-09-30T00:00:00.000Z');
    expect(scheduleDate('May 02, 2026').toISOString()).toBe('2026-05-02T00:00:00.000Z');
    expect(() => scheduleDate('30/09/2025')).toThrow();
  });

  it('keeps API wall-clock timestamps', () => {
    expect(apiDateTime('2026-01-05T10:35:47.366')?.toISOString()).toBe('2026-01-05T10:35:47.366Z');
    expect(apiDateTime('')).toBeNull();
    expect(apiDate('1999-06-23T00:00:00')?.toISOString()).toBe('1999-06-23T00:00:00.000Z');
  });

  it('builds upsert updates without key fields', () => {
    expect(withoutKeys({ a: 1, b: 2 }, ['a'])).toEqual({ b: 2 });
  });
});

describe('mapTeam', () => {
  it('flattens country and crest', () => {
    const [club] = clubsResponseSchema.parse(fixtureJson('clubs.json')).data;
    const team = mapTeam(club!);
    expect(team).toMatchObject({ code: 'IST', countryCode: 'TUR', city: 'ISTANBUL' });
    expect(team.crestUrl).toMatch(/^https:/);
  });
});

describe('roster mapping', () => {
  it('stores only players and head coaches', () => {
    expect(people.filter((p) => STORED_ROSTER_TYPES.has(p.type)).map((p) => p.type)).toEqual(['J', 'E']);
  });

  it('maps a player stint', () => {
    const player = people.find((p) => p.type === 'J')!;
    const row = mapRosterEntry(player, 'E2025', 'IST');
    expect(row).toMatchObject({
      externalId: player.externalId,
      seasonCode: 'E2025',
      teamCode: 'IST',
      playerCode: player.person.code,
      type: 'J',
      active: true,
    });
    expect(row.dorsal).toBe(player.dorsal);
    expect(row.position).toBeGreaterThan(0);
  });

  it('stores a coach without dorsal, position, height or weight', () => {
    const coach = people.find((p) => p.type === 'E')!;
    expect(mapRosterEntry(coach, 'E2025', 'IST')).toMatchObject({ dorsal: null, position: null });
    expect(mapPlayer(coach.person)).toMatchObject({ height: null, weight: null });
  });
});

describe('mapGame', () => {
  it('maps a played and an unplayed game', () => {
    const [played, upcoming] = parseScheduleXml(fixtureText('schedule.xml')).map((item) => mapGame(item, 'E2026'));
    expect(played).toMatchObject({
      gameCode: 'E2026_7',
      seasonCode: 'E2026',
      game: 7,
      gameday: 1,
      round: 'RS',
      groupName: 'Regular Season',
      startTime: '20:15',
      homeCode: 'PAN',
      awayCode: 'PRS',
      arenaCapacity: 18500,
      confirmedDate: true,
      played: true,
    });
    expect(played?.date).toEqual(new Date('2026-09-24T00:00:00Z'));
    expect(upcoming?.played).toBe(false);
  });
});

describe('mapStatLine', () => {
  const stats = gameStatsResponseSchema.parse(fixtureJson('stats.json'));

  it('maps a stat line to snake-case fields', () => {
    const line = stats.local.players[0]!;
    const row = mapStatLine(line, 'E2025_406', 'OLY', true);
    expect(row).toMatchObject({
      gameCode: 'E2025_406',
      playerCode: line.player.person.code,
      teamCode: 'OLY',
      isHome: true,
      timePlayed: line.stats.timePlayed,
      points: line.stats.points,
      fieldGoalsMade2: line.stats.fieldGoalsMade2,
      foulsCommited: line.stats.foulsCommited,
      startFive: line.stats.startFive,
    });
    expect(row.dorsal).toBe(Number(line.stats.dorsal));
  });

  it('keeps players who did not play (time_played = 0)', () => {
    const dnp = [...stats.local.players, ...stats.road.players].find((line) => line.stats.timePlayed === 0);
    expect(dnp).toBeDefined();
    expect(mapStatLine(dnp!, 'E2025_406', 'MAD', false).timePlayed).toBe(0);
  });
});
