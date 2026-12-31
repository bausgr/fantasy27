// The compact_lineups migration on a table as it was before: one JSON lineup per row. Every test runs in a transaction
// that is undone at the end, so the rest of the db tests keep the new table.
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { connect, reset, rows, storedLineup, World, type Client, type StoredLineup } from './helpers.js';

const folder = fileURLToPath(new URL('../prisma/migrations/', import.meta.url));
const sql = (name: string, file: string) => readFileSync(`${folder}${readdirSync(folder).find((d) => d.endsWith(name))}/${file}`, 'utf8');
const migration = sql('_compact_lineups', 'migration.sql');
const wayBack = sql('_compact_lineups', 'down.sql');

const POSITIONS = ['G', 'G', 'G', 'G', 'F', 'F', 'F', 'F', 'C', 'C', 'HC'];
const ROLES = ['STARTER', 'STARTER', 'BENCH', 'SIXTH', 'STARTER', 'STARTER', 'BENCH', 'BENCH', 'STARTER', 'BENCH', 'COACH'];

/** Eleven players from `first` on. */
const lineup = (first: number, over: Partial<StoredLineup> = {}): StoredLineup => ({
  slots: POSITIONS.map((position, i) => ({ slot: i + 1, position, role: ROLES[i]!, playerId: first + i })),
  captainPlayerId: first,
  formation: '2-2-1',
  bank: 3.5,
  ...over,
});

let c: Client;
let teams: number[];
let turns: number[];

beforeAll(async () => {
  c = connect();
  await c.connect();
  await reset(c);
});
afterAll(async () => {
  await c.end();
});

/** The table before the migration, with its key, index and foreign keys. */
beforeEach(async () => {
  await c.query('BEGIN');
  const w = new World(c);
  const round = await w.round(1);
  turns = [await w.turn(round, 1, -48), await w.turn(round, 2, -24)];
  teams = [await w.userteam({ squad: [] }), await w.userteam({ squad: [] })];
  await c.query(`
    DROP VIEW IF EXISTS userteam_turn_slots;
    DROP TABLE userteam_turns;
    CREATE TABLE userteam_turns (
      userteam_id integer NOT NULL, turn_id integer NOT NULL, lineup jsonb NOT NULL, score numeric(6,1), scored_at timestamptz(6),
      created_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT userteam_turns_pkey PRIMARY KEY (userteam_id, turn_id),
      CONSTRAINT userteam_turns_userteam_id_fkey FOREIGN KEY (userteam_id) REFERENCES userteams(id) ON DELETE CASCADE ON UPDATE CASCADE,
      CONSTRAINT userteam_turns_turn_id_fkey FOREIGN KEY (turn_id) REFERENCES turns(id) ON DELETE RESTRICT ON UPDATE CASCADE);
    CREATE INDEX userteam_turns_turn_id_idx ON userteam_turns(turn_id);`);
});
afterEach(async () => {
  await c.query('ROLLBACK');
});

const store = (team: number, turn: number, l: StoredLineup, score: number | null) =>
  c.query(
    `INSERT INTO userteam_turns (userteam_id, turn_id, lineup, score, scored_at, created_at)
     VALUES ($1, $2, $3, $4::numeric, CASE WHEN $4::numeric IS NOT NULL THEN '2026-12-30 23:15:01.123456+00'::timestamptz END, '2026-12-29 19:00:02.345')`,
    [team, turn, JSON.stringify(l), score],
  );
const others = (table: string) => rows(c, `SELECT userteam_id, turn_id, score, scored_at::text, created_at::text FROM ${table} ORDER BY 1, 2`);

describe('the compact_lineups migration', () => {
  it('copies every lineup', async () => {
    const other = lineup(200, { captainPlayerId: null, bank: 0, formation: '3-1-1' });
    other.slots[2]!.role = 'STARTER';
    other.slots[4]!.role = 'BENCH';
    const all: [number, number, StoredLineup, number | null][] = [
      [teams[0]!, turns[0]!, lineup(100), 81.5],
      [teams[0]!, turns[1]!, lineup(100, { captainPlayerId: 105, bank: 12.4 }), null],
      [teams[1]!, turns[0]!, other, -4],
      [teams[1]!, turns[1]!, lineup(300), 0],
    ];
    for (const row of all) await store(...row);
    const before = await others('userteam_turns');

    await c.query(migration);
    for (const [team, turn, l] of all) expect(await storedLineup(c, team, turn)).toEqual(l);
    expect(await others('userteam_turns')).toEqual(before);
    // The way back: the old rows, away from the app's tables and with nothing pointing at teams or Turns.
    expect(await others('f27_old.userteam_turns')).toEqual(before);
    const keys = await rows<{ name: string; def: string }>(
      c,
      `SELECT conrelid::regclass::text || ' ' || conname AS name, pg_get_constraintdef(oid) AS def FROM pg_constraint
        WHERE conrelid IN ('userteam_turns'::regclass, 'f27_old.userteam_turns'::regclass) AND contype IN ('p', 'f') ORDER BY 1`,
    );
    expect(keys).toEqual([
      { name: 'f27_old.userteam_turns userteam_turns_pkey', def: 'PRIMARY KEY (userteam_id, turn_id)' },
      { name: 'userteam_turns userteam_turns_pkey', def: 'PRIMARY KEY (userteam_id, turn_id)' },
      { name: 'userteam_turns userteam_turns_turn_id_fkey', def: 'FOREIGN KEY (turn_id) REFERENCES turns(id) ON UPDATE CASCADE ON DELETE RESTRICT' },
      { name: 'userteam_turns userteam_turns_userteam_id_fkey', def: 'FOREIGN KEY (userteam_id) REFERENCES userteams(id) ON UPDATE CASCADE ON DELETE CASCADE' },
    ]);
  });

  it('keeps nothing behind on an empty database', async () => {
    await c.query(migration);
    expect(await rows(c, `SELECT 1 FROM pg_namespace WHERE nspname = 'f27_old'`)).toEqual([]);
    expect(await rows(c, 'SELECT 1 FROM userteam_turns')).toEqual([]);
  });

  describe('the way back (down.sql)', () => {
    const migrated = async () => {
      await store(teams[0]!, turns[0]!, lineup(100), 81.5);
      await store(teams[0]!, turns[1]!, lineup(100, { captainPlayerId: null }), null);
      await store(teams[1]!, turns[0]!, lineup(200), 10);
      await c.query('SAVEPOINT before_migration');
      const before = await rows(c, 'SELECT *, scored_at::text AS exactly FROM userteam_turns ORDER BY userteam_id, turn_id');
      await c.query(migration);
      return before;
    };
    const stored = () => rows(c, 'SELECT *, scored_at::text AS exactly FROM userteam_turns ORDER BY userteam_id, turn_id');

    it('gives the old table, its keys and the old functions back, and the migration can run again', async () => {
      const before = await migrated();
      await c.query(wayBack);
      expect(await stored()).toEqual(before);
      expect(await rows(c, `SELECT 1 FROM pg_namespace WHERE nspname = 'f27_old'`)).toEqual([]);
      const keys = await rows<{ conname: string }>(c, `SELECT conname FROM pg_constraint WHERE conrelid = 'userteam_turns'::regclass AND contype IN ('p', 'f') ORDER BY 1`);
      expect(keys.map((k) => k.conname)).toEqual(['userteam_turns_pkey', 'userteam_turns_turn_id_fkey', 'userteam_turns_userteam_id_fkey']);
      const engineSpeed = sql('_engine_speed', 'migration.sql').replaceAll('\r\n', '\n');
      for (const name of ['f27_store_lineups', 'f27_rescore_round', 'f27_turn_userteam_scores']) {
        const [f] = await rows<{ body: string }>(c, 'SELECT prosrc AS body FROM pg_proc WHERE proname = $1', [name]);
        expect(f!.body).toContain('lineup');
        expect(engineSpeed).toContain(f!.body.replaceAll('\r\n', '\n'));
      }
      await c.query(migration);
      expect(await storedLineup(c, teams[0]!, turns[0]!)).toEqual(lineup(100));
    });

    it('leaves the lineups of a team deleted meanwhile out', async () => {
      const before = await migrated();
      await c.query('DELETE FROM userteams WHERE id = $1', [teams[1]]);
      await c.query(wayBack);
      expect(await stored()).toEqual(before.slice(0, 2));
    });

    it.each([
      ['a new lineup', 'INSERT INTO userteam_turns SELECT $1::int, $2::int, g1, g2, g3, g4, f1, f2, f3, f4, c1, c2, hc, captain_player_id, created_at, scored_at, roles, bank, score FROM userteam_turns LIMIT 1', () => [teams[1], turns[1]]],
      ['a new score', 'UPDATE userteam_turns SET score = 12.5, scored_at = now() WHERE userteam_id = $1 AND turn_id = $2', () => [teams[0], turns[1]]],
    ])('refuses to lose %s', async (_name, change, values) => {
      await migrated();
      await c.query(change, values());
      const now = await rows(c, 'SELECT * FROM userteam_turns ORDER BY userteam_id, turn_id');
      await c.query('SAVEPOINT before_way_back');
      await expect(c.query(wayBack)).rejects.toThrow(/1 lineups were stored or scored after the migration/);
      await c.query('ROLLBACK TO SAVEPOINT before_way_back');
      expect(await rows(c, 'SELECT * FROM userteam_turns ORDER BY userteam_id, turn_id')).toEqual(now);
    });
  });

  const broken: [string, () => StoredLineup, RegExp][] = [
    ['ten slots', () => ({ ...lineup(100), slots: lineup(100).slots.slice(0, 10) }), /null value in column "hc"/],
    ['an unknown role', () => ({ ...lineup(100), slots: lineup(100).slots.map((s) => (s.slot === 3 ? { ...s, role: 'DOCTOR' } : s)) }), /userteam_turns_roles_check/],
    ['slots out of order', () => ({ ...lineup(100), slots: lineup(100).slots.map((s) => (s.slot < 3 ? { ...s, slot: 3 - s.slot } : s)) }), /2 lineups before, 2 copied, 1 identical/],
    ['a formation that differs from its roles', () => lineup(100, { formation: '1-3-1' }), /2 lineups before, 2 copied, 1 identical/],
    ['more than the columns hold', () => ({ ...lineup(100), note: 'x' }) as StoredLineup, /2 lineups before, 2 copied, 1 identical/],
  ];
  it.each(broken)("refuses a lineup it can't copy: %s", async (_name, bad, message) => {
    await store(teams[0]!, turns[0]!, lineup(100), 81.5);
    await store(teams[1]!, turns[0]!, bad(), 10);
    const before = await rows(c, 'SELECT * FROM userteam_turns ORDER BY userteam_id');
    await c.query('SAVEPOINT before_migration');
    await expect(c.query(migration)).rejects.toThrow(message);
    await c.query('ROLLBACK TO SAVEPOINT before_migration');
    expect(await rows(c, 'SELECT * FROM userteam_turns ORDER BY userteam_id')).toEqual(before);
    expect(await rows(c, `SELECT 1 FROM pg_namespace WHERE nspname = 'f27_old'`)).toEqual([]);
  });

  it.each(['SSSSSSSSSSS', 'SSB6SSBBSB', 'SSB6SSBBSBCC', 'ssb6ssbbsbc'])('refuses unknown roles: %s', async (roles) => {
    await c.query(migration);
    await expect(
      c.query(`INSERT INTO userteam_turns (userteam_id, turn_id, g1, g2, g3, g4, f1, f2, f3, f4, c1, c2, hc, captain_player_id, roles, bank)
               VALUES ($1, $2, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 1, $3, 0)`, [teams[0], turns[0], roles]),
    ).rejects.toThrow(/userteam_turns_roles_check/);
  });
});
