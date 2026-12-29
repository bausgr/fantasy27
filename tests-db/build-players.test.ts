// Build game players on the real schema: coach changes go through the unique player_code index and the elg_players
// foreign key, which the fake in tests/builders-db.test.ts only imitates.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Db } from '../src/db.js';
import type { ApiRosterEntry } from '../src/euroleague/schemas.js';
import { buildGamePlayers, checkNewPlayers, roundSquadChanges } from '../src/game/builders.js';
import { applyRoundSquads, saveOriginalState } from '../src/sim/world.js';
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

  it('keeps the club of a locked player, but deactivates and unlocks one who left the EuroLeague', async () => {
    await w.player('LMOVE', 'AAA', 'G', 8);
    await w.player('LLEFT', 'AAA', 'G', 7);
    await w.player('LHAND', 'AAA', 'G', 6); // added by hand: never registered
    await c.query(`UPDATE players SET locked = true`);
    const result = await check({ AAA: [entry(1, 'LLEFT', 'AAA', { active: false })], BBB: [entry(2, 'LMOVE', 'BBB')] });
    expect(await rows(c, `SELECT player_code AS code, team_code AS club, price::float8 AS price, active, locked FROM players ORDER BY player_code`)).toEqual([
      { code: 'LHAND', club: 'AAA', price: 6, active: true, locked: true },
      { code: 'LLEFT', club: 'AAA', price: 7, active: false, locked: false },
      { code: 'LMOVE', club: 'AAA', price: 8, active: true, locked: true },
    ]);
    expect(result.changes).toMatchObject({
      moved: [],
      left: [{ playerCode: 'LLEFT', teamCode: 'AAA' }],
      lockedMoved: [{ playerCode: 'LMOVE', teamCode: 'BBB', fromTeamCode: 'AAA' }],
      lockedLeft: [{ playerCode: 'LHAND', teamCode: 'AAA' }],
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

it('compares a Round with the one before, from the roster dates: in a real season, and as a simulation places the squads', async () => {
  // Real locks: Round 1 300 h ago, Round 2 200 h ago, Round 3 100 h ago.
  for (const [n, hours] of [[1, -300], [2, -200], [3, -100]] as const) await w.turn(await w.round(n), 1, hours);
  await w.player('STAY', 'AAA', 'G', 9);
  await w.player('JOIN', 'AAA', 'G', 8.2);
  await w.player('NOPRICE', 'AAA', 'G', null);
  await w.player('LEFT', 'AAA', 'G', null, false);
  await w.player('MOVE', 'BBB', 'F', 7);
  await w.player('HIDDEN', 'AAA', 'G', 4, false);
  await w.player('CNEW', 'AAA', 'HC', 6);
  await c.query(`UPDATE players SET locked = true WHERE player_code IN ('HIDDEN', 'JOIN')`);
  await c.query(`UPDATE players SET initial_value = 8 WHERE player_code = 'JOIN'`);
  await w.roster('STAY', 'AAA', 'J', -5000, null, 1);
  await w.roster('JOIN', 'AAA', 'J', -150, null, 1);
  await w.roster('NOPRICE', 'AAA', 'J', -150, null, 1);
  await w.roster('LEFT', 'AAA', 'J', -5000, -150, 1);
  await w.roster('MOVE', 'AAA', 'J', -5000, -150, 2);
  await w.roster('MOVE', 'BBB', 'J', -150, null, 2);
  await w.roster('HIDDEN', 'AAA', 'J', -150, null, 1);
  await w.roster('COLD', 'AAA', 'E', -5000, -150);
  await w.roster('CNEW', 'AAA', 'E', -150, null);
  await c.query('DROP SCHEMA IF EXISTS f27_sim CASCADE');

  // The real season: the Turns' own lock times. Any Round can be asked for, also one long completed.
  const real = (await roundSquadChanges(db, 'E2026', 3, false))!;
  expect(real.added).toEqual([
    { id: expect.any(Number), playerCode: 'JOIN', name: 'JOIN', teamCode: 'AAA', since: expect.any(Date), initialValue: 8, price: 8.2 },
    { id: expect.any(Number), playerCode: 'NOPRICE', name: 'NOPRICE', teamCode: 'AAA', since: expect.any(Date), initialValue: null, price: null },
  ]);
  // The date he joined, and the date the other one left (150 h ago).
  for (const p of [real.added[0]!, real.left[0]!]) expect(Math.abs(Date.now() - 150 * 3_600_000 - p.since!.getTime())).toBeLessThan(120_000);
  const past = (await roundSquadChanges(db, 'E2026', 2, false))!;
  expect([past.added, past.left, past.moved, past.coaches]).toEqual([[], [], [], []]);
  // Round 4 has no lock time yet: nothing to compare, instead of everyone leaving.
  await w.round(4);
  expect(await roundSquadChanges(db, 'E2026', 4, false)).toBeNull();

  try {
    await saveOriginalState(db, 'E2026');
    await applyRoundSquads(db, 'E2026', 2);
    const squad = () => rows<{ code: string }>(c, `SELECT player_code AS code FROM players WHERE active AND position <> 'HC' ORDER BY 1`);
    const before = (await squad()).map((r) => r.code);
    // JOIN is locked, and inactive in Round 2: the saved originals keep him in the comparison.
    expect((await roundSquadChanges(db, 'E2026', 3, true))!.added.map((p) => p.playerCode)).toEqual(['JOIN', 'NOPRICE']);
    await applyRoundSquads(db, 'E2026', 3);
    const after = (await squad()).map((r) => r.code);
    // The simulation moved the locks: the comparison must use the saved ones.
    await c.query(`UPDATE turns SET lock_at = now() + interval '30 days'`);

    const three = (await roundSquadChanges(db, 'E2026', 3, true))!;
    expect(three).toEqual(real);
    const who = (code: string, teamCode: string) => expect.objectContaining({ playerCode: code, teamCode });
    expect(three.added).toEqual([
      expect.objectContaining({ playerCode: 'JOIN', teamCode: 'AAA', price: 8.2 }),
      expect.objectContaining({ playerCode: 'NOPRICE', teamCode: 'AAA', price: null }),
    ]);
    expect(three.left).toEqual([who('LEFT', 'AAA')]);
    expect(three.moved).toEqual([expect.objectContaining({ playerCode: 'MOVE', fromTeamCode: 'AAA', teamCode: 'BBB' })]);
    expect(three.coaches).toEqual([who('CNEW', 'AAA')]);
    // The same players the simulation itself switched on and off.
    expect(three.added.map((p) => p.playerCode)).toEqual(after.filter((code) => !before.includes(code)));
    expect(three.left.map((p) => p.playerCode)).toEqual(before.filter((code) => !after.includes(code)));

    const two = (await roundSquadChanges(db, 'E2026', 2, true))!;
    expect([two.added, two.left, two.moved, two.coaches]).toEqual([[], [], [], []]);
    expect((await roundSquadChanges(db, 'E2026', 1, true))!.added).toEqual([]);
  } finally {
    await c.query('DROP SCHEMA IF EXISTS f27_sim CASCADE');
  }
});
