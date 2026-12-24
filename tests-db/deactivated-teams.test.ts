// Deleted (deactivated) teams and the leagues inside the Global League, on the real schema: the partial unique
// indexes, f27_lock_turn and f27_rank, and the app's own deactivateTeam and leagueRanks (DATABASE_URL is pointed at
// the test database before anything imports src/db.ts; no Redis).
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { testDatabaseUrl } from './guard.js';
import { connect, LAYOUT, num, one, pirLine, reset, rows, World, type Client } from './helpers.js';

const url = testDatabaseUrl();
process.env['DATABASE_URL'] = url;
process.env['DATABASE_URL_POOLED'] = '';
process.env['REDIS_URL'] = '';
process.env['KV_URL'] = '';

let c: Client;
let w: World;
let deactivateTeam: typeof import('../src/userteams/save.js').deactivateTeam;
let leagueRanks: typeof import('../src/userteams/leagues.js').leagueRanks;
let resetSeason: typeof import('../src/engine/reset.js').resetSeason;
let clearMemoryCache: typeof import('../src/lib/cache.js').clearMemoryCache;
let prisma: typeof import('../src/db.js').prisma;

beforeAll(async () => {
  c = connect(url);
  await c.connect();
  ({ prisma } = await import('../src/db.js'));
  ({ deactivateTeam } = await import('../src/userteams/save.js'));
  ({ leagueRanks } = await import('../src/userteams/leagues.js'));
  ({ resetSeason } = await import('../src/engine/reset.js'));
  ({ clearMemoryCache } = await import('../src/lib/cache.js'));
});
afterAll(async () => {
  await prisma.$disconnect();
  await c.end();
});
beforeEach(async () => {
  await reset(c);
  clearMemoryCache();
  w = new World(c);
});

type TeamRow = { id: number; user_id: number; name: string; global_rank: number | null; deactivated_at: Date | null };
const team = (id: number) => one<TeamRow>(c, `SELECT id, user_id, name, global_rank, deactivated_at FROM userteams WHERE id = $1`, [id]);
const ranks = async () =>
  (await rows<TeamRow>(c, `SELECT id, global_rank FROM userteams WHERE global_rank IS NOT NULL ORDER BY global_rank`)).map((t) => [t.id, t.global_rank]);
const remove = async (id: number) => {
  const t = await team(id);
  await deactivateTeam(t.user_id, id, t.name);
};

/** Round 1 played, Round 2 open: four saved teams, ranked 1–4 by the points of their captain. */
async function season() {
  const r1 = await w.round(1);
  const t1 = await w.turn(r1, 1, -2);
  const r2 = await w.round(2);
  const t2 = await w.turn(r2, 1, 24);
  const g1 = await w.game(t1, 'AAA', 'BBB', { home: 80, away: 70 });
  await w.game(t2, 'AAA', 'BBB', { home: 80, away: 70 });
  const ids: number[] = [];
  for (const n of [1, 2, 3, 4]) {
    const star = await w.player(`star${n}`, 'AAA', 'G');
    await w.line(g1, `star${n}`, 'AAA', true, pirLine(50 - n * 10));
    const squad = [star];
    for (const [i, pos] of LAYOUT.slice(1).entries()) squad.push(await w.player(`p${n}_${i}`, 'ZZZ', pos, 5));
    ids.push(await w.userteam({ squad, captain: star }));
  }
  await w.settings(r1, t1, 'TRADES_OPEN');
  expect(await w.lockAndComplete(t1)).toBe('TRADES_OPEN');
  return { r1, r2, t2, ids: ids as [number, number, number, number] };
}

describe('a deleted team', () => {
  it('keeps its row and past Round, and the ranks below it close the gap', async () => {
    const { r1, ids } = await season();
    expect(await ranks()).toEqual(ids.map((id, i) => [id, i + 1]));

    await remove(ids[1]);

    expect(await team(ids[1])).toMatchObject({ global_rank: null, deactivated_at: expect.any(Date) });
    expect(await ranks()).toEqual([[ids[0], 1], [ids[2], 2], [ids[3], 3]]);
    const past = await one<{ rank: number; score: string }>(c, `SELECT rank, score FROM userteam_rounds WHERE round_id = $1 AND userteam_id = $2`, [r1, ids[1]]);
    expect(past.rank).toBe(2);
    expect(num(past.score)).toBeGreaterThan(0);
  });

  it('is not locked, scored or ranked any more', async () => {
    const { r2, t2, ids } = await season();
    await remove(ids[1]);
    await w.lockAndComplete(t2);

    const locked = await rows<{ userteam_id: number }>(c, `SELECT userteam_id FROM userteam_turns WHERE turn_id = $1 ORDER BY userteam_id`, [t2]);
    expect(locked.map((x) => x.userteam_id)).toEqual([ids[0], ids[2], ids[3]]);
    const round = await rows<{ userteam_id: number; rank: number }>(c, `SELECT userteam_id, rank FROM userteam_rounds WHERE round_id = $1 AND rank IS NOT NULL ORDER BY rank`, [r2]);
    expect(round.map((x) => x.rank)).toEqual([1, 2, 3]);
    expect(round.map((x) => x.userteam_id)).not.toContain(ids[1]);
    expect(await ranks()).toEqual([[ids[0], 1], [ids[2], 2], [ids[3], 3]]);
  });

  it('frees its name and its place, which stay unique among active teams', async () => {
    const { ids } = await season();
    const copy = () =>
      c.query(
        `INSERT INTO userteams (user_id, competition, season_code, team_number, name, name_key, budget, bank, formation, updated_at)
         SELECT user_id, competition, season_code, team_number, name, name_key, budget, bank, formation, CURRENT_TIMESTAMP FROM userteams WHERE id = $1`,
        [ids[1]],
      );
    await expect(copy()).rejects.toThrow(/unique/);
    await remove(ids[1]);
    await copy();
    await expect(copy()).rejects.toThrow(/unique/);
  });

  it('is left alone by the Reset that empties every team', async () => {
    const { ids } = await season();
    await remove(ids[1]);
    expect((await resetSeason(prisma, { teams: 'empty' })).teamsEmptied).toBe(3);
    expect((await team(ids[1])).deactivated_at).not.toBeNull();
  });
});

describe('leagueRanks', () => {
  it('ranks a country and a club among their own active teams, by season and by Round', async () => {
    const { r1, ids } = await season();
    await c.query(`UPDATE users SET country_code = 'GR' WHERE id IN (SELECT user_id FROM userteams WHERE id = ANY($1::int[]))`, [[ids[1], ids[2], ids[3]]]);
    await c.query(`UPDATE userteams SET favourite_team_code = 'BBB' WHERE id = ANY($1::int[])`, [[ids[0], ids[3]]]);
    const greece = { kind: 'country', code: 'GR' } as const;
    const club = { kind: 'club', code: 'BBB' } as const;

    expect([...(await leagueRanks('E2026', greece, null, ids))].sort((x, y) => x[1] - y[1])).toEqual([[ids[1], 1], [ids[2], 2], [ids[3], 3]]);
    // Only the asked teams come back, with their rank among all of the league.
    expect([...(await leagueRanks('E2026', club, r1, [ids[3]]))]).toEqual([[ids[3], 2]]);

    await remove(ids[1]);
    expect((await leagueRanks('E2026', greece, null, ids)).get(ids[3])).toBe(2);
    expect((await leagueRanks('E2026', greece, r1, ids)).get(ids[3])).toBe(2);
  });
});
