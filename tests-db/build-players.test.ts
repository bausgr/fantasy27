// Build game players on the real schema: coach changes go through the unique player_code index and the elg_players
// foreign key, which the fake in tests/builders-db.test.ts only imitates.
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import type { Db } from '../src/db.js';
import { buildGamePlayers } from '../src/game/builders.js';
import { connect, reset, rows, World, type Client } from './helpers.js';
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
