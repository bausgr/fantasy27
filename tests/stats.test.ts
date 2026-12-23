// Phase 7 public data against a fake Prisma client (vi.mock of src/db.js): the shared stats helpers (same FPT as the
// market's base score), the season payload builder, its ETag / 304, standings and schedule. No database, no network.
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Prisma } from '../src/generated/prisma/client.js';
import { baseScore, coachScore, pirFromStats, sideWon } from '../src/game/scoring.js';
import { clearMemoryCache } from '../src/lib/cache.js';
import { coachPoints, L, LINE_LENGTH, lineClub, lineFpt, linePir, type SeasonStats, type StatLine } from '../src/shared/stats.js';
import { stubFrontend } from './helpers.js';

type Fn = ReturnType<typeof vi.fn>;
const model = () => ({ findUnique: vi.fn(), findFirst: vi.fn(), findMany: vi.fn(), aggregate: vi.fn(), count: vi.fn() });
// $queryRaw answers the simulation check (src/game/sim-view.ts): none in progress.
const db = vi.hoisted(() => ({ $queryRaw: async () => [] }) as unknown as Record<string, ReturnType<typeof model>> & { $transaction?: Fn });
vi.mock('../src/db.js', () => ({ prisma: db }));

let server: Server;
let base: string;
beforeAll(async () => {
  process.env.JWT_SECRET ??= 'test-secret-for-vitest-only-0123456789abcdef';
  process.env.DATABASE_URL ??= 'postgresql://unused:unused@127.0.0.1:1/unused';
  const { createApp } = await import('../src/create-app.js');
  server = createApp({ frontend: stubFrontend }).listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

const settingsRow = {
  id: 1,
  competition: 'E',
  seasonCode: 'E2026',
  currentRoundId: 3,
  currentTurnId: 7,
  status: 'TRADES_OPEN',
  statusChangedAt: null,
  tradesPerRound: 4,
  maxPerClub: 4,
  budget: new Prisma.Decimal(100),
  lateJoinPerRound: new Prisma.Decimal(0.3),
  sponsorText: null,
  sponsorUrl: null,
  injuryScraperEnabled: false,
  injuryScraperMinutes: 60,
  updatedBy: null,
  createdAt: new Date(),
  updatedAt: new Date(),
  currentRound: { id: 3, number: 2, name: 'Round 2' },
  currentTurn: null,
};

const club = (code: string) => ({ code, name: `${code} Club`, abbreviatedName: code, tvCode: `${code}T`, crestUrl: `https://media-cdn.cortextech.io/${code}.png` });
const game = (n: number, home: string, away: string, hs: number | null, as: number | null, over: Record<string, unknown> = {}) => ({
  gameCode: `E2026_${n}`,
  gameday: n,
  round: 'RS',
  game: n,
  homeCode: home,
  awayCode: away,
  homeScore: hs,
  awayScore: as,
  overtimes: 0,
  homeOtPoints: 0,
  awayOtPoints: 0,
  played: hs !== null,
  tipOffAt: new Date(`2026-10-0${n}T18:00:00Z`),
  date: new Date(`2026-10-0${n}T00:00:00Z`),
  confirmedDate: true,
  confirmedTime: true,
  ...over,
});
const gamePlayer = (id: number, code: string, position: string, teamCode: string, price: number, initialValue: number) => ({
  id,
  playerCode: code,
  teamCode,
  position,
  price: new Prisma.Decimal(price),
  initialValue: new Prisma.Decimal(initialValue),
  active: true,
  availabilityStatus: 'READY',
  elgPlayer: { name: `${code}, PLAYER`, rosters: [{ teamCode, headshotUrl: 'https://evil.example.com/x.png' }] },
  team: { name: `${teamCode} Club`, crestUrl: null },
});
const statRow = (gameCode: string, playerCode: string, isHome: boolean, over: Record<string, number> = {}) => ({
  gameCode,
  playerCode,
  isHome,
  timePlayed: 1200,
  points: 12,
  fieldGoalsMade2: 3,
  fieldGoalsAttempted2: 6,
  fieldGoalsMade3: 2,
  fieldGoalsAttempted3: 5,
  freeThrowsMade: 0,
  freeThrowsAttempted: 2,
  offensiveRebounds: 1,
  defensiveRebounds: 4,
  assistances: 3,
  steals: 1,
  turnovers: 2,
  blocksFavour: 1,
  blocksAgainst: 1,
  foulsCommited: 3,
  foulsReceived: 2,
  plusMinus: 5,
  ...over,
});

function seed() {
  db.gameSettings = model();
  db.gameSettings.findUnique.mockResolvedValue(settingsRow);
  db.elgTeam = model();
  db.elgTeam.findMany.mockResolvedValue([club('AAA'), club('BBB')]);
  db.elgGame = model();
  db.elgGame.findMany.mockResolvedValue([game(1, 'AAA', 'BBB', 85, 80, { overtimes: 1, homeOtPoints: 7, awayOtPoints: 2 }), game(2, 'BBB', 'AAA', 90, 60), game(3, 'AAA', 'BBB', null, null)]);
  db.elgGame.aggregate.mockResolvedValue({ _max: { gameday: 2 } });
  db.turnGame = model();
  db.turnGame.findMany.mockResolvedValue([{ gameCode: 'E2026_1', turn: { number: 1 } }]);
  db.round = model();
  db.round.findMany.mockResolvedValue([{ number: 1, name: 'Round 1', phase: 'RS', status: 'COMPLETED', turns: [{ number: 1, gameDate: new Date('2026-10-01T00:00:00Z'), lockAt: null, games: [{ outcome: 'PLAYED', game: { ...game(1, 'AAA', 'BBB', 85, 80) } }] }] }]);
  db.player = model();
  db.player.findMany.mockResolvedValue([gamePlayer(10, 'P1', 'G', 'AAA', 12.5, 10), gamePlayer(11, 'C1', 'HC', 'BBB', 6, 6.2)]);
  db.elgPlayerGameStat = model();
  db.elgPlayerGameStat.findMany.mockResolvedValue([
    statRow('E2026_1', 'P1', true),
    statRow('E2026_1', 'OTHER', false, { points: 20 }),
    statRow('E2026_2', 'P1', false, { points: -0 }),
  ]);
}

beforeEach(() => {
  clearMemoryCache();
  seed();
});

describe('shared stats helpers', () => {
  const sample = statRow('E2026_1', 'P1', true, { points: 7, turnovers: 6, foulsCommited: 5 });
  const asLine = (s: ReturnType<typeof statRow>): StatLine => {
    const l = new Array<number>(LINE_LENGTH).fill(0);
    l[L.home] = s.isHome ? 1 : 0;
    l[L.pts] = s.points;
    l[L.fgm2] = s.fieldGoalsMade2;
    l[L.fga2] = s.fieldGoalsAttempted2;
    l[L.fgm3] = s.fieldGoalsMade3;
    l[L.fga3] = s.fieldGoalsAttempted3;
    l[L.ftm] = s.freeThrowsMade;
    l[L.fta] = s.freeThrowsAttempted;
    l[L.oreb] = s.offensiveRebounds;
    l[L.dreb] = s.defensiveRebounds;
    l[L.ast] = s.assistances;
    l[L.stl] = s.steals;
    l[L.to] = s.turnovers;
    l[L.blk] = s.blocksFavour;
    l[L.blka] = s.blocksAgainst;
    l[L.fc] = s.foulsCommited;
    l[L.fr] = s.foulsReceived;
    return l;
  };
  const asPirStats = (s: ReturnType<typeof statRow>) => ({ ...s, totalRebounds: s.offensiveRebounds + s.defensiveRebounds });

  it('gives the same PIR and FPT as the server scoring, on wins, losses and negative PIR', () => {
    for (const s of [statRow('x', 'p', true), statRow('x', 'p', false), sample, { ...sample, isHome: false }]) {
      const line = asLine(s);
      expect(linePir(line)).toBe(pirFromStats(asPirStats(s)));
      for (const [hs, as] of [[80, 70], [70, 80], [75, 75], [null, null]] as const) {
        expect(lineFpt(line, { homeScore: hs, awayScore: as })).toBe(baseScore(pirFromStats(asPirStats(s)), sideWon(s.isHome, hs, as)));
      }
    }
  });

  it('scores coaches with the same bands as the server', () => {
    for (const [own, opp, ot] of [[80, 70, 0], [90, 70, 0], [100, 70, 0], [70, 80, 0], [70, 90, 0], [60, 90, 0], [101, 70, 1], [70, 101, 2], [70, 70, 0]] as const) {
      expect(coachPoints(own, opp, ot)).toBe(coachScore(own, opp, ot));
    }
    expect(coachPoints(null, 70, 0)).toBe(0);
  });

  it('finds the club of a line from its game', () => {
    expect(lineClub([0, 0, 1], { home: 'AAA', away: 'BBB' })).toBe('AAA');
    expect(lineClub([0, 0, 0], { home: 'AAA', away: 'BBB' })).toBe('BBB');
  });
});

describe('GET /api/public/stats/season', () => {
  it('sends players, games and compact lines; other players keep -1 for the club totals', async () => {
    const res = await fetch(`${base}/api/public/stats/season`);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-cache');
    const body = (await res.json()) as SeasonStats;
    expect(body).toMatchObject({ version: 1, season: 'E2026' });
    expect(body.clubs).toEqual([
      { code: 'AAA', name: 'AAA Club', shortName: 'AAA', tvCode: 'AAAT', crestUrl: 'https://media-cdn.cortextech.io/AAA.png' },
      { code: 'BBB', name: 'BBB Club', shortName: 'BBB', tvCode: 'BBBT', crestUrl: 'https://media-cdn.cortextech.io/BBB.png' },
    ]);
    expect(body.games.map((g) => [g.code, g.turn, g.played, g.overtimes])).toEqual([
      ['E2026_1', 1, true, 1],
      ['E2026_2', null, true, 0],
      ['E2026_3', null, false, 0],
    ]);
    // PLUS = price − initial value; headshots only from allowed hosts.
    expect(body.players[0]).toMatchObject({ id: 10, code: 'P1', position: 'G', club: 'AAA', price: 12.5, initialValue: 10, plus: 2.5, headshotUrl: null });
    expect(body.players[1]).toMatchObject({ code: 'C1', position: 'HC', plus: -0.2 });
    expect(body.lines).toHaveLength(3);
    expect(body.lines.every((l) => l.length === LINE_LENGTH)).toBe(true);
    expect(body.lines[0]!.slice(0, 5)).toEqual([0, 0, 1, 1200, 12]);
    expect(body.lines[1]![L.player]).toBe(-1);
    // Coach of BBB: lost game 1 by 5 in overtime (−5), won game 2 by 30 (+25); game 3 not played.
    expect(body.coachLines).toEqual([
      [0, 1, -5],
      [1, 1, 25],
    ]);
  });

  it('answers 304 without a body when the browser already has this version', async () => {
    const first = await fetch(`${base}/api/public/stats/season`);
    const etag = first.headers.get('etag');
    expect(etag).toMatch(/^"s1-[\w-]+"$/);
    const again = await fetch(`${base}/api/public/stats/season`, { headers: { 'If-None-Match': etag! } });
    expect(again.status).toBe(304);
    expect(await again.text()).toBe('');
    // As a browser sends it from fetch(): with Cache-Control: no-cache, and possibly weak or in a list.
    const browser = await fetch(`${base}/api/public/stats/season`, { headers: { 'If-None-Match': `"s1-old", W/${etag!}`, 'Cache-Control': 'no-cache' } });
    expect(browser.status).toBe(304);
    const other = await fetch(`${base}/api/public/stats/season`, { headers: { 'If-None-Match': '"s1-old"' } });
    expect(other.status).toBe(200);
  });

  it('keeps the same ETag when the payload is rebuilt from the same data', async () => {
    const first = (await fetch(`${base}/api/public/stats/season`)).headers.get('etag');
    await new Promise((resolve) => setTimeout(resolve, 5));
    clearMemoryCache();
    const rebuilt = await fetch(`${base}/api/public/stats/season`);
    expect(db.elgPlayerGameStat!.findMany).toHaveBeenCalledTimes(2);
    expect(rebuilt.headers.get('etag')).toBe(first);
  });

  it('builds once for requests that miss the cache together', async () => {
    const [a, b, c] = await Promise.all([1, 2, 3].map(() => fetch(`${base}/api/public/stats/season`)));
    expect([a!.status, b!.status, c!.status]).toEqual([200, 200, 200]);
    expect(db.elgPlayerGameStat!.findMany).toHaveBeenCalledTimes(1);
  });

  it('is cached: a second request does not read the box scores again', async () => {
    await fetch(`${base}/api/public/stats/season`);
    await fetch(`${base}/api/public/stats/season`);
    expect(db.elgPlayerGameStat!.findMany).toHaveBeenCalledTimes(1);
  });
});

describe('GET /api/public/standings and /schedule', () => {
  it('builds the table from the regular-season games', async () => {
    const res = await fetch(`${base}/api/public/standings`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      afterRound: number;
      rows: { club: string; wins: number; losses: number; pointsFor: number; pointsAgainst: number; overtime: { w: number; l: number } }[];
    };
    expect(body.afterRound).toBe(2);
    expect(body.rows.map((r) => [r.club, r.wins, r.losses])).toEqual([
      ['BBB', 1, 1],
      ['AAA', 1, 1],
    ]);
    expect(body.rows[1]!.overtime).toEqual({ w: 1, l: 0 });
    // The overtime game counts 78–78 for points: AAA 78 + 60 scored, 78 + 90 allowed.
    expect(body.rows[1]).toMatchObject({ pointsFor: 138, pointsAgainst: 168 });
    expect(db.elgGame!.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { seasonCode: 'E2026', round: 'RS' } }));
  });

  it('lists every Round with its Turns and games', async () => {
    const res = await fetch(`${base}/api/public/schedule`);
    const body = (await res.json()) as { currentRound: number; rounds: { turns: { games: { code: string; outcome: string; confirmed: boolean }[] }[] }[] };
    expect(body.currentRound).toBe(2);
    expect(body.rounds[0]!.turns[0]!.games).toEqual([expect.objectContaining({ code: 'E2026_1', outcome: 'PLAYED', confirmed: true })]);
  });
});
