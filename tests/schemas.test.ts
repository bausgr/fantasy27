import { describe, expect, it } from 'vitest';
import { parseScheduleXml } from '../src/euroleague/client.js';
import { clubsResponseSchema, gameStatsResponseSchema, peopleResponseSchema } from '../src/euroleague/schemas.js';
import { fixtureJson, fixtureText } from './helpers.js';

describe('API response schemas (real samples)', () => {
  it('parses clubs', () => {
    const clubs = clubsResponseSchema.parse(fixtureJson('clubs.json')).data;
    expect(clubs).toHaveLength(2);
    expect(clubs[0]?.code).toBe('IST');
    expect(clubs[0]?.images?.crest).toMatch(/^https:/);
  });

  it('parses club people including staff and repeated stints', () => {
    const people = peopleResponseSchema.parse(fixtureJson('people.json'));
    expect(people.map((p) => p.type)).toEqual(['J', 'E', 'A', 'A', 'Z']);
    const stints = people.filter((p) => p.person.code === '010362');
    expect(new Set(stints.map((p) => p.externalId)).size).toBe(stints.length);
  });

  it('parses the schedule XML into string fields', () => {
    const items = parseScheduleXml(fixtureText('schedule.xml'));
    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({ gamecode: 'E2026_7', played: 'true', startime: '20:15' });
    expect(items[1]?.played).toBe('false');
  });

  it('trims trailing spaces in the schedule group', () => {
    const [final] = parseScheduleXml(fixtureText('schedule-final.xml'));
    expect(final?.group).toBe('CHAMPIONSHIP GAME');
  });

  it('returns no items for an empty schedule', () => {
    expect(parseScheduleXml('<schedule></schedule>')).toEqual([]);
  });

  it('parses game stats for both sides', () => {
    const stats = gameStatsResponseSchema.parse(fixtureJson('stats.json'));
    expect(stats.local.players.length).toBeGreaterThan(0);
    expect(stats.road.players.length).toBeGreaterThan(0);
    expect(typeof stats.local.players[0]?.stats.timePlayed).toBe('number');
  });

  it('rejects stats with a missing field', () => {
    const broken = structuredClone(fixtureJson('stats.json')) as {
      local: { players: { stats: Record<string, unknown> }[] };
    };
    delete broken.local.players[0]!.stats['points'];
    expect(() => gameStatsResponseSchema.parse(broken)).toThrow();
  });
});
