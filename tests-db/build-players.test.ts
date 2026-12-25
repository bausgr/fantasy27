// Build game players on the real schema: coach changes go through the unique player_code index and the elg_players
// foreign key, which the fake in tests/builders-db.test.ts only imitates.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Db } from '../src/db.js';
import type { ApiRosterEntry } from '../src/euroleague/schemas.js';
import { buildGamePlayers, checkNewPlayers } from '../src/game/builders.js';
import { createFakeApi } from '../tests/fakes.js';
import { connect, pirLine, reset, rows, World, type Client } from './helpers.js';
import { testPrisma } from './prisma.js';

let c: Client;
let db: Db;
let w: World;

beforeAll(async () => {
  c = connect();
  await c.connect();
  db = testPrisma();
});
afterAll(async () => {
  await c.end();
  await db.$disconnect();
});
beforeEach(async () => {
  await reset(c);
  w = new World(c);
});

it('lets two clubs swap coaches and a third take a new one, each row staying with its club', async () => {
  const aaa = await w.player('X', 'AAA', 'HC', 6);
  const bbb = await w.player('Y', 'BBB', 'HC', 7);
  const ccc = await w.player('COLD', 'CCC', 'HC', 5);
  await w.roster('Y', 'AAA', 'E', -100, null);
  await w.roster('X', 'BBB', 'E', -100, null);
  await w.roster('CNEW', 'CCC', 'E', -100, null);
  const result = await buildGamePlayers(db, 'E2026', async () => undefined);
  expect(result).toMatchObject({ created: 0, coachesMoved: 3, deactivated: 0 });
  expect(await rows(c, `SELECT id, player_code, team_code, price::float8 AS price FROM players ORDER BY id`)).toEqual([
    { id: aaa, player_code: 'Y', team_code: 'AAA', price: 6 },
    { id: bbb, player_code: 'X', team_code: 'BBB', price: 7 },
    { id: ccc, player_code: 'CNEW', team_code: 'CCC', price: 5 },
  ]);
  expect(await rows(c, `SELECT code FROM elg_players WHERE code LIKE '~build~%'`)).toEqual([]);
});

describe('Check for new players', () => {
  /** A roster entry as the EuroLeague API sends it. */
  const entry = (externalId: number, code: string, club: string, over: Partial<ApiRosterEntry> = {}): ApiRosterEntry =>
    ({ externalId, person: { code, name: `NAME ${code}` }, club: { code: club }, type: 'J', active: true, startDate: '2026-09-01T00:00:00', endDate: null, position: 1, ...over }) as ApiRosterEntry;
  const api = (people: Record<string, ApiRosterEntry[] | Error>) =>
    createFakeApi({
      getClubPeople: async (_season, club) => {
        const found = people[club] ?? [];
        if (found instanceof Error) throw found;
        return found;
      },
    });
  const guard = async () => undefined;
  const check = async (people: Record<string, ApiRosterEntry[] | Error>, addedRoundId: number | null = null) => {
    await w.clubs(...Object.keys(people));
    return checkNewPlayers(db, api(people), 'E2026', Object.keys(people), async () => undefined, guard, addedRoundId);
  };
  const stored = () => rows(c, `SELECT player_code AS code, team_code AS club, price::float8 AS price, active, added_round_id AS round FROM players ORDER BY player_code`);

  it('adds new players without a price, moves and deactivates the others, and names every change', async () => {
    const round = await w.round(3);
    await w.player('STAY', 'AAA', 'G', 9);
    await w.player('MOVE', 'AAA', 'G', 8);
    await w.player('LEFT', 'AAA', 'G', 7);
    await w.player('COLD', 'BBB', 'HC', 6);
    const result = await check(
      {
        AAA: [entry(1, 'STAY', 'AAA'), entry(2, 'MOVE', 'AAA', { active: false }), entry(3, 'LEFT', 'AAA', { active: false }), entry(4, 'NOPOS', 'AAA', { position: null })],
        BBB: [entry(5, 'MOVE', 'BBB', { startDate: '2026-12-20T00:00:00' }), entry(6, 'NEW', 'BBB'), entry(7, 'CNEW', 'BBB', { type: 'E', position: null })],
      },
      round,
    );
    expect(await stored()).toEqual([
      { code: 'CNEW', club: 'BBB', price: 6, active: true, round: null },
      { code: 'LEFT', club: 'AAA', price: 7, active: false, round: null },
      { code: 'MOVE', club: 'BBB', price: 8, active: true, round: null },
      { code: 'NEW', club: 'BBB', price: null, active: true, round },
      { code: 'STAY', club: 'AAA', price: 9, active: true, round: null },
    ]);
    expect(result).toMatchObject({ newPlayers: 1, clubChanges: 1, playersLeft: 1 });
    expect(result.changes).toMatchObject({
      added: [{ playerCode: 'NEW', name: 'NAME NEW', teamCode: 'BBB' }],
      moved: [{ playerCode: 'MOVE', teamCode: 'BBB', fromTeamCode: 'AAA' }],
      left: [{ playerCode: 'LEFT', teamCode: 'AAA' }],
      returned: [],
      coaches: [{ playerCode: 'CNEW', teamCode: 'BBB' }],
      missingPosition: [{ playerCode: 'NOPOS', teamCode: 'AAA' }],
      lockedMoved: [],
      lockedLeft: [],
      failedClubs: [],
    });
  });

  it('keeps the whole history of a player who changes club', async () => {
    const round = await w.round(1);
    const turn = await w.turn(round, 1, -48);
    const id = await w.player('MOVE', 'AAA', 'G', 8);
    await w.player('CA', 'AAA', 'HC', 5);
    await w.player('CB', 'BBB', 'HC', 5);
    await w.settings(round, turn, 'CHECK_LIVE_SCORES');
    const played = await w.game(turn, 'AAA', 'BBB', { home: 80, away: 70, synced: true });
    await w.line(played, 'MOVE', 'AAA', true, pirLine(20));
    await c.query(`SELECT f27_complete_turn($1)`, [turn]);
    const history = async () => ({
      lines: await rows(c, `SELECT * FROM elg_player_game_stats ORDER BY game_code, player_code`),
      scores: await rows(c, `SELECT * FROM players_performance ORDER BY game_code, player_id`),
      rounds: await rows(c, `SELECT * FROM players_statistics ORDER BY round_id, player_id`),
    });
    const before = await history();
    expect(before.scores).toContainEqual(expect.objectContaining({ player_id: id, team_code: 'AAA' }));
    expect(before.rounds).toContainEqual(expect.objectContaining({ player_id: id }));
    const [{ price }] = (await rows<{ price: string }>(c, `SELECT price FROM players WHERE id = $1`, [id])) as [{ price: string }];

    await check({
      AAA: [entry(1, 'MOVE', 'AAA', { active: false }), entry(2, 'CA', 'AAA', { type: 'E' })],
      BBB: [entry(3, 'MOVE', 'BBB', { startDate: '2026-12-20T00:00:00' }), entry(4, 'CB', 'BBB', { type: 'E' })],
    });
    expect(await rows(c, `SELECT id, team_code, price FROM players WHERE player_code = 'MOVE'`)).toEqual([{ id, team_code: 'BBB', price }]);
    expect(await history()).toEqual(before);
  });

  it('leaves locked players alone and says what changed for them', async () => {
    await w.player('LMOVE', 'AAA', 'G', 8);
    await w.player('LLEFT', 'AAA', 'G', 7);
    await c.query(`UPDATE players SET locked = true`);
    const result = await check({ AAA: [entry(1, 'LLEFT', 'AAA', { active: false })], BBB: [entry(2, 'LMOVE', 'BBB')] });
    expect(await stored()).toMatchObject([{ code: 'LLEFT', club: 'AAA', active: true }, { code: 'LMOVE', club: 'AAA', active: true }]);
    expect(result.changes).toMatchObject({
      moved: [],
      left: [],
      lockedMoved: [{ playerCode: 'LMOVE', teamCode: 'BBB', fromTeamCode: 'AAA' }],
      lockedLeft: [{ playerCode: 'LLEFT', teamCode: 'AAA' }],
    });
  });

  it('keeps the players of a club that could not be fetched, and names it', async () => {
    await w.player('KEEP', 'BBB', 'G', 8);
    await w.roster('KEEP', 'BBB', 'J', -100, null, 1);
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const result = await check({ AAA: [entry(101, 'NEW', 'AAA')], BBB: new Error('HTTP 500') });
    quiet.mockRestore();
    expect(await stored()).toMatchObject([{ code: 'KEEP', active: true }, { code: 'NEW', price: null }]);
    expect(result.changes).toMatchObject({ failedClubs: ['BBB'], left: [] });
  });

  it('changes no game player when no club could be fetched, or when the game moved on meanwhile', async () => {
    await w.player('KEEP', 'AAA', 'G', 8);
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await expect(check({ AAA: new Error('down') })).rejects.toThrow(/no club/i);
    quiet.mockRestore();
    const people = { AAA: [entry(1, 'NEW', 'AAA')] };
    await expect(
      checkNewPlayers(db, api(people), 'E2026', ['AAA'], async () => undefined, async () => { throw new Error('locked now'); }),
    ).rejects.toThrow('locked now');
    expect(await stored()).toMatchObject([{ code: 'KEEP', active: true }]);
  });
});
