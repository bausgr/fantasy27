// Private and public leagues on the real schema (src/leagues/): create, join, leave, the owner's settings, standings,
// and what deleting a team or an account, the ticker, the Reset and the engine do to them. The app's own code runs on
// the test database (DATABASE_URL is pointed at it before anything imports src/db.ts; no Redis).
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { CreateLeague } from '../src/shared/leagues.js';
import { testDatabaseUrl } from './guard.js';
import { connect, LAYOUT, num, one, pirLine, reset, rows, World, type Client } from './helpers.js';

const url = testDatabaseUrl();
process.env['DATABASE_URL'] = url;
process.env['DATABASE_URL_POOLED'] = '';
process.env['REDIS_URL'] = '';
process.env['KV_URL'] = '';

let c: Client;
let w: World;
let prisma: typeof import('../src/db.js').prisma;
let members: typeof import('../src/leagues/members.js');
let manage: typeof import('../src/leagues/manage.js');
let standings: typeof import('../src/leagues/standings.js');
let fillPointsBefore: typeof import('../src/leagues/rounds.js').fillPointsBefore;
let deactivateTeam: typeof import('../src/userteams/save.js').deactivateTeam;
let resetSeason: typeof import('../src/engine/reset.js').resetSeason;
let clearMemoryCache: typeof import('../src/lib/cache.js').clearMemoryCache;

beforeAll(async () => {
  c = connect(url);
  await c.connect();
  ({ prisma } = await import('../src/db.js'));
  members = await import('../src/leagues/members.js');
  manage = await import('../src/leagues/manage.js');
  standings = await import('../src/leagues/standings.js');
  ({ fillPointsBefore } = await import('../src/leagues/rounds.js'));
  ({ deactivateTeam } = await import('../src/userteams/save.js'));
  ({ resetSeason } = await import('../src/engine/reset.js'));
  ({ clearMemoryCache } = await import('../src/lib/cache.js'));
});
afterAll(async () => {
  await prisma.$disconnect();
  await c.end();
});

interface Team {
  id: number;
  user: number;
}
let round: Record<1 | 2 | 3, number>;
let turn: Record<1 | 2 | 3, number>;

/** Round 1 completed, Round 2 current (locks tomorrow), Round 3 next week. */
beforeEach(async () => {
  await reset(c);
  clearMemoryCache();
  w = new World(c);
  round = { 1: await w.round(1), 2: await w.round(2), 3: await w.round(3) };
  turn = { 1: await w.turn(round[1], 1, -48), 2: await w.turn(round[2], 1, 24), 3: await w.turn(round[3], 1, 168) };
  await c.query(`UPDATE rounds SET status = 'COMPLETED' WHERE id = $1`, [round[1]]);
  await w.settings(round[2], turn[2], 'TRADES_OPEN');
});

/** A saved team without a squad, with its points per Round (Round 1 first) and its Global League rank. */
async function team(points: number[] = [], globalRank: number | null = null, opts: { user?: number; saved?: boolean } = {}): Promise<Team> {
  const id = await w.userteam({ squad: [], saved: opts.saved });
  if (opts.user) await c.query(`UPDATE userteams SET user_id = $1, team_number = 2 WHERE id = $2`, [opts.user, id]);
  for (const [i, score] of points.entries()) {
    await c.query(`INSERT INTO userteam_rounds (userteam_id, round_id, base, score, rank, final, updated_at) VALUES ($1, $2, '{}', $3, $4, true, CURRENT_TIMESTAMP)`, [
      id, round[(i + 1) as 1 | 2 | 3], score, globalRank ?? id,
    ]);
  }
  await c.query(`UPDATE userteams SET season_score = $1, global_rank = $2 WHERE id = $3`, [points.reduce((a, b) => a + b, 0), globalRank, id]);
  return { id, user: (await one<{ user_id: number }>(c, `SELECT user_id FROM userteams WHERE id = $1`, [id])).user_id };
}
const teams = async (n: number): Promise<Team[]> => {
  const all: Team[] = [];
  for (let i = 0; i < n; i++) all.push(await team());
  return all;
};

const create = (t: Team, over: Partial<CreateLeague> = {}) => members.createLeague(t.user, { teamId: t.id, name: 'Friday Hoops', visibility: 'PUBLIC', firstRound: 2, maxTeams: null, ...over });
const join = (t: Team, leagueId: number) => members.joinLeague(t.user, { teamId: t.id, leagueId });
const joinCode = (t: Team, code: string) => members.joinLeague(t.user, { teamId: t.id, code });
const leagueRow = (id: number) =>
  one<{ owner_user_id: number | null; member_count: number; deleted_at: Date | null; first_round_id: number; name: string; max_teams: number | null }>(c, `SELECT * FROM leagues WHERE id = $1`, [id]);
const active = (id: number) =>
  rows<{ id: number; userteam_id: number; points_before: string | null }>(c, `SELECT id, userteam_id, points_before FROM league_members WHERE league_id = $1 AND left_at IS NULL ORDER BY id`, [id]);
const memberId = async (id: number, t: Team) => (await one<{ id: number }>(c, `SELECT id FROM league_members WHERE league_id = $1 AND userteam_id = $2 AND left_at IS NULL`, [id, t.id])).id;
const view = (id: number, userId: number | null, q: Partial<Parameters<typeof standings.leagueView>[2]> = {}) => {
  clearMemoryCache();
  return standings.leagueView(id, userId, { scope: 'total', page: 1, ...q });
};
const list = (q: Partial<Parameters<typeof standings.publicLeagues>[0]> = {}, userId: number | null = null) => standings.publicLeagues({ hideFull: false, page: 1, ...q }, userId);
const outcome = async (all: Promise<unknown>[]) => (await Promise.allSettled(all)).map((r) => r.status).sort();
const NOT_FOUND = { status: 404, message: 'No league found.' };

/** member_count is right and the owner is a member, or the league is deleted and empty. */
async function consistent(): Promise<void> {
  const wrong = await rows(c, `
    SELECT l.id FROM leagues l
     WHERE l.member_count <> (SELECT count(*) FROM league_members m WHERE m.league_id = l.id AND m.left_at IS NULL)
        OR (l.deleted_at IS NULL) <> EXISTS (SELECT 1 FROM league_members m WHERE m.league_id = l.id AND m.left_at IS NULL AND m.user_id = l.owner_user_id)`);
  expect(wrong).toEqual([]);
}

describe('the migration', () => {
  it('adds the Rules section last', async () => {
    // reset() empties the table, so the statement itself is run again.
    const { readFileSync, readdirSync } = await import('node:fs');
    const dir = readdirSync('prisma/migrations').find((d) => d.endsWith('_leagues'))!;
    const sql = readFileSync(`prisma/migrations/${dir}/migration.sql`, 'utf8');
    const insert = sql.slice(sql.indexOf('INSERT INTO content_sections'));
    await c.query(`INSERT INTO content_sections (page, anchor, heading, body, sort_order, updated_at) VALUES ('rules', 'late', 'Late', 'x', 11, now())`);
    await c.query(insert);
    await c.query(insert);
    expect(await rows(c, `SELECT anchor, sort_order FROM content_sections ORDER BY sort_order`)).toEqual([{ anchor: 'late', sort_order: 11 }, { anchor: 'leagues', sort_order: 12 }]);
  });
});

describe('creating', () => {
  it('makes the creator the owner and first member; only a private league has a code', async () => {
    const t = await team([80]);
    const open = await create(t);
    const closed = await create(t, { name: 'Office', visibility: 'PRIVATE', maxTeams: 8 });
    expect(open.code).toBeNull();
    expect(closed.code).toMatch(/^[2-9A-Z]{5}-[2-9A-Z]{5}$/);
    expect(await leagueRow(closed.id)).toMatchObject({ owner_user_id: t.user, member_count: 1, max_teams: 8, first_round_id: round[2] });
    expect((await active(open.id)).map((m) => num(m.points_before))).toEqual([80]);
    await consistent();
  });

  it('refuses a Round that has started, at the second of its lock', async () => {
    const t = await team();
    await expect(create(t, { firstRound: 1 })).rejects.toMatchObject({ status: 400, fields: { firstRound: expect.any(Array) } });
    await expect(create(t, { firstRound: 9 })).rejects.toMatchObject({ status: 400 });
    await c.query(`UPDATE turns SET lock_at = now() WHERE id = $1`, [turn[2]]);
    await expect(create(t, { firstRound: 2 })).rejects.toMatchObject({ status: 400 });
    await create(t, { firstRound: 3 });
  });

  it('needs the user\'s own, saved, active team', async () => {
    const [mine, other] = await teams(2) as [Team, Team];
    await expect(create({ id: other.id, user: mine.user })).rejects.toMatchObject({ status: 404 });
    await expect(create(await team([], null, { saved: false }))).rejects.toMatchObject({ status: 409 });
    await c.query(`UPDATE userteams SET deactivated_at = now() WHERE id = $1`, [mine.id]);
    await expect(create(mine)).rejects.toMatchObject({ status: 404 });
  });

  it('keeps public names unique, look-alikes too; private ones may repeat', async () => {
    const [a, b] = await teams(2) as [Team, Team];
    const first = await create(a);
    await expect(create(b, { name: 'FRIDAY  hoops' })).rejects.toMatchObject({ status: 400, fields: { name: expect.any(Array) } });
    await create(a, { visibility: 'PRIVATE' });
    await create(b, { visibility: 'PRIVATE' });
    await manage.deleteLeague(a.user, first.id);
    await create(b);
  });

  it('gives one of two equal public names created at once', async () => {
    const [a, b] = await teams(2) as [Team, Team];
    const results = await Promise.allSettled([create(a), create(b)]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(results.find((r) => r.status === 'rejected')).toMatchObject({ reason: { status: 400, fields: { name: expect.any(Array) } } });
  });

  it('allows 5 created leagues per team, also at once; leaving one frees a place', async () => {
    const t = await team();
    const made = await Promise.allSettled(Array.from({ length: 7 }, (_, i) => create(t, { name: `League ${i}` })));
    const ok = made.flatMap((r) => (r.status === 'fulfilled' ? [r.value.id] : []));
    expect(ok).toHaveLength(5);
    await expect(create(t, { name: 'Sixth' })).rejects.toMatchObject({ status: 409 });
    await manage.deleteLeague(t.user, ok[0]!);
    await create(t, { name: 'Sixth' });
    await consistent();
  });

  it('is over with the last Round', async () => {
    const t = await team();
    await c.query(`UPDATE rounds SET status = 'COMPLETED'`);
    await expect(create(t)).rejects.toMatchObject({ status: 409, message: 'The season is over.' });
  });
});

describe('joining', () => {
  it('works with the code in any form, and only with it for a private league', async () => {
    const [owner, a, b] = await teams(3) as [Team, Team, Team];
    const { id, code } = await create(owner, { visibility: 'PRIVATE' });
    await joinCode(a, code!.toLowerCase().replace('-', ' '));
    await expect(join(b, id)).rejects.toMatchObject(NOT_FOUND);
    await expect(joinCode(b, 'K7QM2-XB9TR')).rejects.toMatchObject(NOT_FOUND);
    await expect(joinCode(b, 'nonsense')).rejects.toMatchObject(NOT_FOUND);
    expect((await active(id)).map((m) => m.userteam_id)).toEqual([owner.id, a.id]);
    await consistent();
  });

  it('takes one of a user\'s two teams, also when both try at once', async () => {
    const [owner, a] = await teams(2) as [Team, Team];
    const second = await team([], null, { user: a.user });
    const { id } = await create(owner);
    expect(await outcome([join(a, id), join(second, id)])).toEqual(['fulfilled', 'rejected']);
    await expect(join(second, id)).rejects.toMatchObject({ status: 409, message: 'One of your teams is already in this league.' });
    await consistent();
  });

  it('gives the last place to one team', async () => {
    const [owner, ...rest] = await teams(6) as [Team, ...Team[]];
    const { id } = await create(owner, { maxTeams: 2 });
    expect((await outcome(rest.map((t) => join(t, id)))).filter((s) => s === 'fulfilled')).toHaveLength(1);
    expect((await leagueRow(id)).member_count).toBe(2);
    await expect(join(await team(), id)).rejects.toMatchObject({ status: 409, message: 'The league is full.' });
    await consistent();
  });

  it('stops at 20 leagues per team', async () => {
    const t = await team();
    for (let o = 0; o < 4; o++) {
      const owner = await team();
      for (let i = 0; i < 5; i++) await join(t, (await create(owner, { name: `League ${o}${i}` })).id);
    }
    const one_more = await create(await team(), { name: 'One more' });
    await expect(join(t, one_more.id)).rejects.toMatchObject({ status: 409 });
  });

  it('refuses hidden, deleted and unknown leagues alike', async () => {
    const [owner, t] = await teams(2) as [Team, Team];
    const hidden = await create(owner);
    await manage.adminUpdateLeague(hidden.id, { hidden: true });
    const gone = await create(owner, { name: 'Gone' });
    await manage.deleteLeague(owner.user, gone.id);
    for (const id of [hidden.id, gone.id, 999]) await expect(join(t, id)).rejects.toMatchObject(NOT_FOUND);
    await manage.adminUpdateLeague(hidden.id, { hidden: false });
    await join(t, hidden.id);
  });

  it('stops the old code once there is a new one', async () => {
    const [owner, a] = await teams(2) as [Team, Team];
    const { id, code } = await create(owner, { visibility: 'PRIVATE' });
    const next = await manage.newCode(owner.user, id);
    expect(next.code).not.toBe(code);
    await expect(joinCode(a, code!)).rejects.toMatchObject(NOT_FOUND);
    await joinCode(a, next.code);
    await expect(manage.newCode(a.user, id)).rejects.toMatchObject(NOT_FOUND);
  });
});

describe('leaving', () => {
  it('lets a member leave and come back, but not one the owner removed', async () => {
    const [owner, a, b] = await teams(3) as [Team, Team, Team];
    const { id } = await create(owner);
    await join(a, id);
    await join(b, id);
    await members.leaveLeague(a.user, id, await memberId(id, a));
    await join(a, id);
    await members.leaveLeague(owner.user, id, await memberId(id, b));
    await expect(join(b, id)).rejects.toMatchObject({ status: 409, message: 'You can\'t join this league again.' });
    await expect(join(await team([], null, { user: b.user }), id)).rejects.toMatchObject({ status: 409 });
    await consistent();
  });

  it('gives others 404', async () => {
    const [owner, a, b] = await teams(3) as [Team, Team, Team];
    const { id } = await create(owner);
    await join(a, id);
    await expect(members.leaveLeague(b.user, id, await memberId(id, a))).rejects.toMatchObject(NOT_FOUND);
    await expect(members.leaveLeague(a.user, id, await memberId(id, owner))).rejects.toMatchObject(NOT_FOUND);
    const other = await create(b, { name: 'Other' });
    await expect(members.leaveLeague(b.user, other.id, await memberId(id, a))).rejects.toMatchObject(NOT_FOUND);
  });

  it('hands the league to the member who joined first, and ends it with the last one', async () => {
    const [owner, a, b] = await teams(3) as [Team, Team, Team];
    const { id } = await create(owner);
    await join(a, id);
    await join(b, id);
    await members.leaveLeague(owner.user, id, await memberId(id, owner));
    expect((await leagueRow(id)).owner_user_id).toBe(a.user);
    await members.leaveLeague(a.user, id, await memberId(id, a));
    await members.leaveLeague(b.user, id, await memberId(id, b));
    expect(await leagueRow(id)).toMatchObject({ owner_user_id: null, member_count: 0, deleted_at: expect.any(Date) });
    await consistent();
  });

  it('keeps the count and the owner right when members leave while others join', async () => {
    const [owner, ...rest] = await teams(9) as [Team, ...Team[]];
    const { id } = await create(owner);
    for (const t of rest.slice(0, 4)) await join(t, id);
    const leaving = await Promise.all([owner, ...rest.slice(0, 3)].map(async (t) => ({ t, m: await memberId(id, t) })));
    await Promise.all([...leaving.map(({ t, m }) => members.leaveLeague(t.user, id, m)), ...rest.slice(4).map((t) => join(t, id))]);
    expect((await leagueRow(id)).member_count).toBe(5);
    await consistent();
  });
});

describe('a deleted team or account', () => {
  it('leaves its leagues, and they go on with a new owner', async () => {
    const [owner, a] = await teams(2) as [Team, Team];
    const { id } = await create(owner);
    const alone = await create(owner, { name: 'Alone' });
    await join(a, id);
    const { name } = await one<{ name: string }>(c, `SELECT name FROM userteams WHERE id = $1`, [owner.id]);
    await deactivateTeam(owner.user, owner.id, name);
    expect((await leagueRow(id)).owner_user_id).toBe(a.user);
    expect((await leagueRow(alone.id)).deleted_at).not.toBeNull();
    await consistent();
  });

  it('does the same for a user, whose row can then go', async () => {
    const [owner, a] = await teams(2) as [Team, Team];
    const { id } = await create(owner);
    await join(a, id);
    await prisma.$transaction(async (tx) => {
      await members.lockUser(tx, owner.user);
      await members.leaveAllLeagues(tx, { userId: owner.user });
      await tx.user.delete({ where: { id: owner.user } });
    });
    expect(await leagueRow(id)).toMatchObject({ owner_user_id: a.user, member_count: 1 });
    await consistent();
  });

  it('never leaves a team in a league when joining and deleting meet', async () => {
    const [owner, a] = await teams(2) as [Team, Team];
    const { id } = await create(owner);
    const { name } = await one<{ name: string }>(c, `SELECT name FROM userteams WHERE id = $1`, [a.id]);
    await Promise.allSettled([join(a, id), deactivateTeam(a.user, a.id, name)]);
    expect((await active(id)).map((m) => m.userteam_id)).toEqual([owner.id]);
    await consistent();
  });
});

describe('the owner\'s settings', () => {
  it('changes the name and the size, never below the teams it has', async () => {
    const [owner, a] = await teams(2) as [Team, Team];
    const { id } = await create(owner);
    await create(a, { name: 'Taken' });
    await join(a, id);
    await manage.updateLeague(owner.user, id, { name: 'Hoops', maxTeams: 2 });
    expect(await leagueRow(id)).toMatchObject({ name: 'Hoops', max_teams: 2 });
    await manage.updateLeague(owner.user, id, { maxTeams: null });
    await join(await team(), id);
    await expect(manage.updateLeague(owner.user, id, { maxTeams: 2 })).rejects.toMatchObject({ status: 400, fields: { maxTeams: expect.any(Array) } });
    await expect(manage.updateLeague(owner.user, id, { name: 'taken' })).rejects.toMatchObject({ status: 400, fields: { name: expect.any(Array) } });
    await expect(manage.updateLeague(a.user, id, { name: 'Mine' })).rejects.toMatchObject(NOT_FOUND);
    await expect(manage.deleteLeague(a.user, id)).rejects.toMatchObject(NOT_FOUND);
  });

  it('moves the first Round until it starts, and counts the earlier points again', async () => {
    const t = await team([80]);
    const { id } = await create(t);
    await manage.updateLeague(t.user, id, { firstRound: 3 });
    expect((await active(id))[0]!.points_before).toBeNull();
    await manage.updateLeague(t.user, id, { firstRound: 2 });
    expect(num((await active(id))[0]!.points_before)).toBe(80);
    await expect(manage.updateLeague(t.user, id, { firstRound: 1 })).rejects.toMatchObject({ status: 400 });
    await c.query(`UPDATE turns SET lock_at = now() WHERE id = $1`, [turn[2]]);
    await expect(manage.updateLeague(t.user, id, { firstRound: 3 })).rejects.toMatchObject({ status: 409, message: 'The league has started.' });
    // The same Round, sent along with another change, is no change.
    await manage.updateLeague(t.user, id, { firstRound: 2, name: 'Renamed' });
  });
});

describe('points before the first Round', () => {
  it('waits for a later first Round, then the ticker\'s step fills it once', async () => {
    const [a, b] = [await team([80, 50]), await team([70])];
    const { id } = await create(a, { firstRound: 3 });
    await join(b, id);
    expect(await fillPointsBefore(prisma)).toBe(0);
    await w.settings(round[3], turn[3], 'TRADES_OPEN');
    expect(await fillPointsBefore(prisma)).toBe(2);
    expect((await active(id)).map((m) => num(m.points_before))).toEqual([130, 70]);
    expect(await fillPointsBefore(prisma)).toBe(0);
  });

  it('gives a late member all points since the first Round, and a new team 0 before it', async () => {
    const [a, late] = [await team([80]), await team([60])];
    const { id } = await create(a);
    // Round 2 played: 30 points for the first, 45 for the second; Round 3 open.
    for (const [t, score] of [[a, 30], [late, 45]] as const) {
      await c.query(`INSERT INTO userteam_rounds (userteam_id, round_id, base, score, rank, final, updated_at) VALUES ($1, $2, '{}', $3, $1, true, now())`, [t.id, round[2], score]);
      await c.query(`UPDATE userteams SET season_score = season_score + $1 WHERE id = $2`, [score, t.id]);
    }
    await c.query(`UPDATE rounds SET status = 'COMPLETED' WHERE id = $1`, [round[2]]);
    await w.settings(round[3], turn[3], 'TRADES_OPEN');
    await join(late, id);
    await join(await team(), id);
    expect((await view(id, null)).items.map((x) => [x.teamId, x.points])).toEqual([[late.id, 45], [a.id, 30], [expect.any(Number), 0]]);
  });

  it('follows the engine: the scores of a completed Round, and the ranks move on', async () => {
    const g = await w.game(turn[2], 'AAA', 'BBB', { home: 80, away: 70 });
    const made: Team[] = [];
    for (const n of [1, 2]) {
      const star = await w.player(`star${n}`, 'AAA', 'G');
      await w.line(g, `star${n}`, 'AAA', true, pirLine(n * 10));
      const squad = [star];
      for (const [i, pos] of LAYOUT.slice(1).entries()) squad.push(await w.player(`p${n}_${i}`, 'ZZZ', pos, 5));
      const id = await w.userteam({ squad, captain: star });
      made.push({ id, user: (await one<{ user_id: number }>(c, `SELECT user_id FROM userteams WHERE id = $1`, [id])).user_id });
    }
    const [a, b] = made as [Team, Team];
    const { id } = await create(a);
    await join(b, id);
    expect((await view(id, a.user)).you).toMatchObject({ rank: null, points: 0 });
    await w.lockAndComplete(turn[2]);
    const after = await view(id, a.user);
    const score = async (t: Team) => num((await one<{ score: string }>(c, `SELECT score FROM userteam_rounds WHERE userteam_id = $1 AND round_id = $2`, [t.id, round[2]])).score)!;
    const [sa, sb] = [await score(a), await score(b)];
    expect(sb).toBeGreaterThan(sa);
    expect(after.items.map((x) => [x.rank, x.teamId, x.points])).toEqual([[1, b.id, sb], [2, a.id, sa]]);
    expect(after.you).toMatchObject({ rank: 2, points: sa, toFirst: Number((sb - sa).toFixed(1)) });
    expect(after.rounds).toEqual([{ number: 2, name: 'Round 2' }]);
    expect((await view(id, null, { scope: 'round', round: 2 })).items.map((x) => x.teamId)).toEqual([b.id, a.id]);
  });
});

describe('standings', () => {
  it('ranks by points, then the Global League, then the older team; your place says the same', async () => {
    const all = [await team([10], 5), await team([90], 2), await team([10], 4), await team([10]), await team([10])] as [Team, Team, Team, Team, Team];
    await c.query(`UPDATE rounds SET status = 'UPCOMING' WHERE id = $1`, [round[1]]);
    const { id } = await create(all[0]);
    for (const t of all.slice(1)) await join(t, id);
    // As if the league had started with Round 1.
    await c.query(`UPDATE leagues SET first_round_id = $1`, [round[1]]);
    await c.query(`UPDATE league_members SET points_before = 0`);
    const order = [all[1], all[2], all[0], all[3], all[4]].map((t) => t.id);
    expect((await view(id, null)).items.map((x) => x.teamId)).toEqual(order);
    for (const t of all) {
      const seen = await view(id, t.user);
      expect(seen.you?.rank).toBe(order.indexOf(t.id) + 1);
      expect((await standings.teamLeagues(t.id))[0]).toMatchObject({ id, rank: order.indexOf(t.id) + 1, teams: 5, started: true });
    }
    expect((await view(id, all[0].user)).you).toMatchObject({ points: 10, toFirst: 80, owner: true });
  });

  it('pages by 50 and searches by team or owner, with the place in the league', async () => {
    const all = await teams(53);
    const { id } = await create(all[0]!);
    for (const t of all.slice(1)) await join(t, id);
    const first = await view(id, null);
    const second = await view(id, null, { page: 2 });
    expect([first.items.length, second.items.length, first.total, first.pages]).toEqual([50, 3, 53, 2]);
    expect(new Set([...first.items, ...second.items].map((x) => x.teamId)).size).toBe(53);
    expect((await view(id, null, { page: 3 })).total).toBe(53);
    const { name } = await one<{ name: string }>(c, `SELECT name FROM userteams WHERE id = $1`, [all[51]!.id]);
    const found = await view(id, null, { search: name });
    expect(found.items).toMatchObject([{ teamId: all[51]!.id, rank: 52 }]);
    expect(found.total).toBe(1);
    expect((await view(id, null, { search: 'nobody at all' })).total).toBe(0);
  });

  it('finds an owner by the name it shows: the display name only without a first and last name', async () => {
    const [owner, plain, blank, full] = (await teams(4)) as [Team, Team, Team, Team];
    const { id } = await create(owner);
    for (const t of [plain, blank, full]) await join(t, id);
    await c.query(`UPDATE users SET name = 'Hoopmaster', first_name = NULL, last_name = NULL WHERE id = $1`, [plain.user]);
    await c.query(`UPDATE users SET name = 'Hoopmaster', first_name = '', last_name = '' WHERE id = $1`, [blank.user]);
    await c.query(`UPDATE users SET name = 'Hoopmaster', first_name = 'Nikos', last_name = 'Galis' WHERE id = $1`, [full.user]);
    const found = await view(id, null, { search: 'hoopm' });
    expect(found.items.map((x) => x.teamId).sort((x, y) => x - y)).toEqual([plain.id, blank.id]);
    expect(found.items.every((x) => x.ownerName === 'Hoopmaster')).toBe(true);
    expect((await view(id, null, { search: 'nikos galis' })).items.map((x) => x.teamId)).toEqual([full.id]);
  });

  it('shows a private or hidden league to its members only, and the code to its owner only', async () => {
    const [owner, a, b] = await teams(3) as [Team, Team, Team];
    const closed = await create(owner, { visibility: 'PRIVATE' });
    await joinCode(a, closed.code!);
    expect((await view(closed.id, owner.user)).code).toBe(closed.code);
    expect((await view(closed.id, a.user)).code).toBeNull();
    // Cached by a member a moment ago: still 404 for the others.
    for (const who of [b.user, null]) await expect(standings.leagueView(closed.id, who, { scope: 'total', page: 1 })).rejects.toMatchObject(NOT_FOUND);

    const open = await create(owner, { name: 'Open' });
    expect((await view(open.id, null)).you).toBeNull();
    await manage.adminUpdateLeague(open.id, { hidden: true });
    await expect(view(open.id, b.user)).rejects.toMatchObject(NOT_FOUND);
    expect((await view(open.id, owner.user)).teams).toBe(1);
  });

  it('shows a new member at once, without clearing the cache', async () => {
    const [owner, a] = await teams(2) as [Team, Team];
    const { id } = await create(owner);
    const seen = async () => (await standings.leagueView(id, null, { scope: 'total', page: 1 })).items.length;
    expect(await seen()).toBe(1);
    await join(a, id);
    expect(await seen()).toBe(2);
  });

  it('has no Round view before the first Round is played', async () => {
    const t = await team([80]);
    const { id } = await create(t);
    expect(await view(id, null, { scope: 'round' })).toMatchObject({ round: null, items: [], total: 0, rounds: [] });
    await expect(view(id, null, { scope: 'round', round: 1 })).rejects.toMatchObject({ status: 404 });
  });
});

describe('the public list', () => {
  it('has the biggest first, without private, hidden and deleted ones; search, full and mine', async () => {
    const [a, b, d] = await teams(3) as [Team, Team, Team];
    const small = await create(a, { name: 'Small', maxTeams: 2 });
    const big = await create(b, { name: 'Big One' });
    for (const t of [a, d]) await join(t, big.id);
    await create(a, { name: 'Secret', visibility: 'PRIVATE' });
    await manage.adminUpdateLeague((await create(a, { name: 'Hidden' })).id, { hidden: true });
    await manage.adminDeleteLeague((await create(a, { name: 'Deleted' })).id);

    expect((await list({}, a.user)).items).toMatchObject([
      { id: big.id, teams: 3, maxTeams: null, firstRound: 2, started: false, mine: true },
      { id: small.id, teams: 1, maxTeams: 2, mine: true },
    ]);
    expect((await list()).items.some((l) => l.mine)).toBe(false);
    expect((await list({ search: 'big' })).items.map((l) => l.id)).toEqual([big.id]);
    await join(d, small.id);
    expect((await list({ hideFull: true })).items.map((l) => l.id)).toEqual([big.id]);
    await consistent();
  });
});

describe('the Reset', () => {
  it('keeps the leagues with the teams, from Round 1, and deletes them with the teams', async () => {
    const [a, b] = [await team([80]), await team([70])];
    const { id } = await create(a);
    await join(b, id);
    await resetSeason(prisma, { teams: 'empty' });
    expect((await leagueRow(id)).first_round_id).toBe(round[1]);
    expect((await active(id)).map((m) => num(m.points_before))).toEqual([0, 0]);
    await consistent();
    await resetSeason(prisma, { teams: 'delete' });
    expect(await rows(c, `SELECT id FROM leagues`)).toEqual([]);
    expect(await rows(c, `SELECT id FROM league_members`)).toEqual([]);
  });
});
