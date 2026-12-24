// Build Rounds and Turns on the real schema: Turns that have started survive a schedule change with their games. The
// fake in tests/builders-db.test.ts can't check the row lock, the cascades or the (round_id, number) unique index.
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import type { Db } from '../src/db.js';
import { buildRoundsAndTurns } from '../src/game/builders.js';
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

it('keeps completed and locked Turns with their games, and moves only the open ones', async () => {
  // Round 1 (World.game puts every game on gameday 1): T1 completed, T2 locked, T3 open.
  const round = await w.round(1);
  const turns = [await w.turn(round, 1, -72), await w.turn(round, 2, -1), await w.turn(round, 3, 48)];
  const days = ['2026-12-08', '2026-12-09', '2026-12-10'];
  const games: string[] = [];
  for (const [i, turn] of turns.entries()) {
    games.push(await w.game(turn, `H${i}A`, `W${i}A`));
    await c.query(`UPDATE turns SET game_date = $2::text::date, lock_at = ($2::text || 'T18:00:00Z')::timestamptz, status = $3::"TurnStatus" WHERE id = $1`, [
      turn,
      days[i],
      ['COMPLETED', 'LOCKED', 'UPCOMING'][i],
    ]);
  }
  await w.settings(round, turns[1]!, 'GAME_LOCKED');
  // The new schedule: every game a week later.
  for (const [i, code] of games.entries()) {
    await c.query(`UPDATE elg_games SET date = $2::text::date, tip_off_at = ($2::text || 'T19:00:00Z')::timestamptz WHERE game_code = $1`, [code, `2026-12-${15 + i}`]);
  }

  const result = await buildRoundsAndTurns(db, 'E2026', async () => undefined);
  expect(result).toMatchObject({ lockedGamesKept: 2, gamesToAssign: 0, turnsRemoved: 1, gamesAssigned: 1 });
  expect(
    await rows(
      c,
      `SELECT t.number, t.game_date::text AS day, to_char(t.lock_at AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI') AS lock, t.status::text AS status, tg.game_code
         FROM turns t LEFT JOIN turn_games tg ON tg.turn_id = t.id ORDER BY t.number`,
    ),
  ).toEqual([
    { number: 1, day: '2026-12-08', lock: '2026-12-08 18:00', status: 'COMPLETED', game_code: games[0] },
    { number: 2, day: '2026-12-09', lock: '2026-12-09 18:00', status: 'LOCKED', game_code: games[1] },
    { number: 3, day: '2026-12-17', lock: '2026-12-17 19:00', status: 'UPCOMING', game_code: games[2] },
  ]);
});

it('moves the open current Turn on to its games\' new day (deleting its row clears it in the settings)', async () => {
  const round = await w.round(1);
  const done = await w.turn(round, 1, -72);
  const open = await w.turn(round, 2, 48);
  await w.game(done, 'AAA', 'BBB');
  const moved = await w.game(open, 'CCC', 'DDD');
  await c.query(`UPDATE turns SET game_date = '2026-12-08', status = 'COMPLETED' WHERE id = $1`, [done]);
  await c.query(`UPDATE turns SET game_date = '2099-12-09', lock_at = '2099-12-09T18:00:00Z' WHERE id = $1`, [open]);
  await c.query(`UPDATE elg_games SET date = '2099-12-11', tip_off_at = '2099-12-11T19:00:00Z' WHERE game_code = $1`, [moved]);
  await w.settings(round, open, 'SUBS_OPEN');

  const result = await buildRoundsAndTurns(db, 'E2026', async () => undefined);
  expect(result).toMatchObject({ turnsRemoved: 1, currentTurnMoved: 'Round 1, Turn 2' });
  expect(
    await rows(
      c,
      `SELECT t.number, t.game_date::text AS day, s.status::text AS status, tg.game_code
         FROM game_settings s JOIN turns t ON t.id = s.current_turn_id JOIN turn_games tg ON tg.turn_id = t.id`,
    ),
  ).toEqual([{ number: 2, day: '2099-12-11', status: 'SUBS_OPEN', game_code: moved }]);
});
