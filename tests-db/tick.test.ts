// The tick's claims on a real database: in Postgres one failed statement aborts the whole transaction, so each claim
// has its own savepoint. A trigger makes one claim fail; the others must stay, and only what is stored may be acted on.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EuroleagueApi } from '../src/euroleague/client.js';
import { testDatabaseUrl } from './guard.js';
import { connect, one, reset, rows, World, type Client } from './helpers.js';

const sendEmail = vi.hoisted(() => vi.fn(async () => 'sent' as const));
vi.mock('../src/lib/email/index.js', () => ({ sendEmail }));

const url = testDatabaseUrl();
process.env['DATABASE_URL'] = url;
process.env['DATABASE_URL_POOLED'] = '';
process.env['REDIS_URL'] = '';
process.env['KV_URL'] = '';
// The reminder's link needs an address (Vite sets BASE_URL to "/" in tests).
process.env['BASE_URL'] = 'http://localhost:3000';

let c: Client;
let w: World;
let prisma: typeof import('../src/db.js').prisma;
let runTick: typeof import('../src/engine/tick.js').runTick;
const runInjuries = vi.fn(async () => ({ rows: 1, changed: 0 }) as never);
// No network: the tests' Turns have no games, so nothing is fetched.
const api = {} as EuroleagueApi;
const tick = () => runTick(prisma, api, () => new Date(), { runInjuries, startNews: vi.fn() });

const failFunction = () => c.query(`CREATE FUNCTION test_fail() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'test failure'; END $$`);

/** Makes the statement that moves this game_settings column fail. */
async function failOn(column: 'injury_last_run_at' | 'last_live_poll_at') {
  await failFunction();
  await c.query(`CREATE TRIGGER test_fail BEFORE UPDATE OF ${column} ON game_settings FOR EACH ROW EXECUTE FUNCTION test_fail()`);
}

beforeAll(async () => {
  c = connect(url);
  await c.connect();
  ({ prisma } = await import('../src/db.js'));
  ({ runTick } = await import('../src/engine/tick.js'));
});
afterAll(async () => {
  await prisma.$disconnect();
  await c.end();
});
beforeEach(async () => {
  await reset(c);
  sendEmail.mockClear();
  runInjuries.mockClear();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  w = new World(c);
});
afterEach(async () => {
  await c.query('DROP FUNCTION IF EXISTS test_fail() CASCADE');
  vi.restoreAllMocks();
});

/** Round 1, Turn 1 locking `lockInHours` from now, with one saved team whose owner wants reminders. */
async function game(lockInHours: number) {
  const round = await w.round(1);
  const turn = await w.turn(round, 1, lockInHours);
  await w.settings(round, turn, 'TRADES_OPEN');
  await c.query('UPDATE game_settings SET injury_scraper_enabled = true');
  const squad: number[] = [];
  for (const [i, position] of (['G', 'G', 'G', 'G', 'F', 'F', 'F', 'F', 'C', 'C', 'HC'] as const).entries()) squad.push(await w.player(`p${i}`, 'AAA', position));
  await w.userteam({ squad, captain: squad[0]! });
  await c.query('UPDATE users SET email_verified_at = now(), round_reminders = true');
  return turn;
}

describe('one failing claim in a tick', () => {
  it('keeps the stored reminders when the injury claim fails, so each email goes out once', async () => {
    await game(5);
    await failOn('injury_last_run_at');
    const first = await tick();
    expect(first.errors).toEqual([expect.stringMatching(/^injuries: /)]);
    expect(first.reminders).toBe(1);
    expect(runInjuries).not.toHaveBeenCalled();
    expect(await rows(c, 'SELECT * FROM round_reminders_log')).toHaveLength(1);

    const second = await tick();
    expect(second.reminders).toBeUndefined();
    expect(sendEmail).toHaveBeenCalledTimes(1);
  });

  it('keeps the Turn locked with its lineups when the live claim fails', async () => {
    const turn = await game(-0.01);
    await failOn('last_live_poll_at');
    const result = await tick();
    expect(result).toMatchObject({ locked: turn, lineups: 1 });
    expect(result.errors).toEqual([expect.stringMatching(/^live: /)]);
    expect(await one(c, 'SELECT status::text FROM game_settings')).toEqual({ status: 'GAME_LOCKED' });
    expect(await rows(c, 'SELECT * FROM userteam_turns WHERE turn_id = $1', [turn])).toHaveLength(1);
  });
});

describe('private and public leagues', () => {
  it('get their members\' earlier points on the first tick of their first Round', async () => {
    await game(24);
    await c.query(`INSERT INTO leagues (season_code, name, name_key, visibility, owner_user_id, first_round_id, member_count, updated_at)
                   SELECT 'E2026', 'Hoops', 'hoops', 'PUBLIC', u.id, r.id, 1, now() FROM users u, rounds r`);
    await c.query(`INSERT INTO league_members (league_id, userteam_id, user_id) SELECT l.id, t.id, t.user_id FROM leagues l, userteams t`);
    expect(await tick()).toMatchObject({ leagueMembers: 1, errors: [] });
    expect(await one(c, 'SELECT points_before::float8 AS n FROM league_members')).toEqual({ n: 0 });
    expect((await tick()).leagueMembers).toBeUndefined();
  });
});

describe('a lock whose lineups fail', () => {
  it('stays closed, and the next tick stores them', async () => {
    const turn = await game(-0.01);
    await failFunction();
    await c.query('CREATE TRIGGER test_fail BEFORE INSERT ON userteam_turns FOR EACH ROW EXECUTE FUNCTION test_fail()');
    const first = await tick();
    expect(first.locked).toBe(turn);
    expect(first.lineups).toBeUndefined();
    expect(first.errors).toEqual([expect.stringMatching(/^lineups: /)]);
    const state = () => one(c, 'SELECT s.status::text, t.status::text AS turn, t.lineups_at IS NOT NULL AS stored FROM game_settings s JOIN turns t ON t.id = s.current_turn_id');
    expect(await state()).toEqual({ status: 'GAME_LOCKED', turn: 'LOCKED', stored: false });

    await c.query('DROP FUNCTION test_fail() CASCADE');
    const second = await tick();
    expect(second).toMatchObject({ lineups: 1, errors: [] });
    expect(second.locked).toBeUndefined();
    expect(await state()).toEqual({ status: 'GAME_LOCKED', turn: 'LOCKED', stored: true });
    expect((await tick()).lineups).toBeUndefined();
  });
});
