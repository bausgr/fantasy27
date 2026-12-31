// Phase 7 injury scraper against fakes (no database, no network): the parser on a hand-written copy of the
// basketnews markup (tests/fixtures/injury-report.html), club and name matching, the run (the "too few clubs" stop,
// ADMIN players untouched, unlisted players back to Ready, worst status wins), the fetch guard, the tick step and
// the admin routes (auth, Zod, alias, hand back), and the panel PATCH that makes a status stick.
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { tickClaims, runTick } from '../src/engine/tick.js';
import { createFetchHtml } from '../src/injuries/fetch.js';
import { matchClub, matchPlayer, normalizeName } from '../src/injuries/match.js';
import { parseInjuryReport } from '../src/injuries/parse.js';
import { MIN_CLUBS, runInjuries } from '../src/injuries/run.js';
import { clearMemoryCache } from '../src/lib/cache.js';
import { createFakeApi } from './fakes.js';
import { fixtureText, stubFrontend } from './helpers.js';

type Fn = ReturnType<typeof vi.fn>;
const model = () => ({
  findUnique: vi.fn(),
  findFirst: vi.fn(),
  findMany: vi.fn(),
  count: vi.fn(),
  create: vi.fn(),
  createMany: vi.fn(),
  update: vi.fn(),
  updateMany: vi.fn(),
  upsert: vi.fn(),
  deleteMany: vi.fn(),
});
const MODELS = ['user', 'gameSettings', 'elgTeam', 'player', 'injuryReport', 'injuryAlias', 'job', 'turnGame', 'roundReminderLog', 'turn'] as const;
type Fake = Record<(typeof MODELS)[number], ReturnType<typeof model>> & { $transaction: Fn; $queryRaw: Fn; $executeRaw: Fn };
const db = vi.hoisted(() => ({}) as Record<string, unknown>);
vi.mock('../src/db.js', () => ({ prisma: db }));
const fake = () => db as unknown as Fake;
const asDb = () => db as never;

function resetDb() {
  for (const key of Object.keys(db)) delete db[key];
  const f = db as unknown as Fake;
  for (const name of MODELS) f[name] = model();
  f.$queryRaw = vi.fn(async () => [{ locked: true }]);
  f.$executeRaw = vi.fn(async () => 0); // the tick's savepoints
  f.$transaction = vi.fn(async (arg: unknown, _opts?: unknown) =>
    typeof arg === 'function' ? (arg as (tx: unknown) => unknown)(db) : Promise.all(arg as unknown[]),
  );
}

beforeEach(() => {
  resetDb();
  clearMemoryCache();
});

// ---------------------------------------------------------------------------
// The parser
// ---------------------------------------------------------------------------

describe('parseInjuryReport', () => {
  const page = parseInjuryReport(fixtureText('injury-report.html'));

  it('reads clubs in order with their slug and heading, and the update time', () => {
    expect(page.updatedAt?.toISOString()).toBe('2026-12-17T06:26:59.000Z');
    expect(page.clubs.map((c) => [c.slug, c.name, c.rows.length])).toEqual([
      ['anadolu-efes-istanbul', 'Anadolu Efes Istanbul', 2],
      ['barça', 'Barça', 2],
      // The row with an unknown status word is skipped.
      ['fenerbahce-beko-istanbul', 'Fenerbahce Beko Istanbul', 1],
    ]);
  });

  it('maps the five cells and the status ids', () => {
    expect(page.clubs[0]!.rows[0]).toEqual({
      position: 'SG',
      playerName: 'Isaia Cordinier',
      status: 'OUT',
      statusText: 'Out',
      roundText: 'Round 18',
      comments: 'Knee, back in a few weeks (test text)',
    });
    expect(page.clubs[0]!.rows[1]).toMatchObject({ status: 'UNCERTAIN', comments: "Coach's decision (test text) more" });
    expect(page.clubs[1]!.rows.map((r) => [r.playerName, r.status, r.roundText, r.comments])).toEqual([
      ['J. Vesely', 'GAME_TIME', null, null],
      ['Nick Smith Jr.', 'EXPECTED', 'Round 18', 'Ankle (test text)'],
    ]);
    expect(page.clubs[2]!.rows[0]!.status).toBe('DOUBTFUL');
  });

  it('finds nothing on a page without the table', () => {
    expect(parseInjuryReport('<html><body><p>Moved</p></body></html>')).toEqual({ updatedAt: null, clubs: [] });
  });
});

// ---------------------------------------------------------------------------
// Matching
// ---------------------------------------------------------------------------

describe('matching', () => {
  const clubs = [
    { code: 'ULK', name: 'Fenerbahce Tarfin Istanbul', shortName: 'Fenerbahce' },
    { code: 'BAR', name: 'FC Barcelona', shortName: 'FC Barcelona' },
    { code: 'OLY', name: 'Olympiacos Piraeus', shortName: 'Olympiacos' },
  ];
  it('normalises names: accents, punctuation, Jr/II suffixes', () => {
    expect(normalizeName('Nick Smith Jr.')).toBe('nick smith');
    expect(normalizeName('SMITH JR, NICK')).toBe('smith nick');
    expect(normalizeName('Mathis Dossou-Yovo')).toBe('mathis dossou yovo');
    expect(normalizeName('Šarūnas Jasikevičius II')).toBe('sarunas jasikevicius');
  });

  it('matches clubs by slug, then by heading', () => {
    expect(matchClub('barça', 'Barça', clubs)).toBe('BAR');
    expect(matchClub('fenerbahce-new-sponsor', 'Fenerbahce Beko Istanbul', clubs)).toBe('ULK');
    expect(matchClub('olympiacos-bc', 'Olympiacos Piraeus', clubs)).toBe('OLY');
    expect(matchClub('unknown', 'Some Other Club', clubs)).toBeNull();
    // A slug whose club is not in the season falls back to the heading.
    expect(matchClub('real-madrid', 'Real Madrid', clubs)).toBeNull();
  });

  const players = [
    { id: 1, club: 'BAR', name: 'VESELY, JAN' },
    { id: 2, club: 'BAR', name: 'SMITH JR, NICK' },
    { id: 3, club: 'BAR', name: 'HERNANGOMEZ, WILLY' },
    { id: 4, club: 'BAR', name: 'HERNANGOMEZ, JUANCHO' },
    { id: 5, club: 'OLY', name: 'VESELY, JOHN' },
  ];
  it('matches players within the club: full name, then surname with the same initial, or a bare surname', () => {
    expect(matchPlayer('Jan Vesely', 'BAR', players)).toEqual({ playerId: 1, by: 'name' });
    expect(matchPlayer('J. Vesely', 'BAR', players)).toEqual({ playerId: 1, by: 'initial' });
    expect(matchPlayer('Nick Smith Jr.', 'BAR', players)).toEqual({ playerId: 2, by: 'name' });
    // A bare surname matches when only one club player has it.
    expect(matchPlayer('Vesely', 'OLY', players)).toEqual({ playerId: 5, by: 'surname' });
    expect(matchPlayer('W. Hernangomez', 'BAR', players)).toEqual({ playerId: 3, by: 'initial' });
  });

  it('leaves ambiguous or unknown names unmatched, and uses aliases first', () => {
    expect(matchPlayer('Hernangomez', 'BAR', players)).toBeNull();
    expect(matchPlayer('X. Hernangomez', 'BAR', players)).toBeNull();
    // Chris (2026-12-17): a first name or initial that disagrees with ours is never matched on the surname alone.
    expect(matchPlayer('Kevin Vesely', 'BAR', players)).toBeNull();
    expect(matchPlayer('Somebody Unknown', 'BAR', players)).toBeNull();
    expect(matchPlayer('Juancho H.', 'BAR', players, new Map([['juancho h', 4]]))).toEqual({ playerId: 4, by: 'alias' });
  });

  // Chris (2026-12-17): names may be spelled a little differently on the page; compare like SQL LIKE '%…%',
  // per club, with the first initial telling two fits in one club apart.
  const loose = [
    { id: 11, club: 'ASV', name: 'DOSSOU-YOVO, MATHIS' },
    { id: 12, club: 'OLY', name: 'MCKISSIC, SHAQUIELLE' },
    { id: 13, club: 'PAN', name: 'PAPAPETROU, IOANNIS' },
    { id: 14, club: 'OLY', name: 'PAPAPETROU, KOSTAS' },
    { id: 15, club: 'MAD', name: 'HERNANDEZ GARCIA, DARIO' },
    { id: 16, club: 'MAD', name: 'HERNANDEZ GARCIA, DIEGO' },
    { id: 17, club: 'MAD', name: 'HERNANDEZ LOPEZ, PABLO' },
    { id: 18, club: 'TEL', name: 'LI, WEI' },
  ];
  it('matches a surname contained in ours, or ours in theirs, like LIKE %…%', () => {
    expect(matchPlayer('Mathis Yovo', 'ASV', loose)).toEqual({ playerId: 11, by: 'contains' });
    expect(matchPlayer('Shaquielle Mc Kissic', 'OLY', loose)).toEqual({ playerId: 12, by: 'contains' });
    expect(matchPlayer('Pablo Hernandez Lopez Jr.', 'MAD', loose)).toEqual({ playerId: 17, by: 'name' });
  });
  it('keeps the same surname at two clubs apart by the club', () => {
    expect(matchPlayer('I. Papapetrou', 'PAN', loose)).toEqual({ playerId: 13, by: 'initial' });
    expect(matchPlayer('Kostas Papapetrou', 'OLY', loose)).toEqual({ playerId: 14, by: 'name' });
    // PAN has only Ioannis Papapetrou: "K." does not fit him.
    expect(matchPlayer('K. Papapetrou', 'PAN', loose)).toBeNull();
    expect(matchPlayer('Papapetrou', 'PAN', loose)).toEqual({ playerId: 13, by: 'surname' });
  });
  it('needs the same initial in the contains step too, and one fit only', () => {
    // "Hernandez" fits all three MAD players; only Pablo starts with P.
    expect(matchPlayer('P. Hernandez', 'MAD', loose)).toEqual({ playerId: 17, by: 'contains' });
    // Dario and Diego both start with D: nobody is guessed.
    expect(matchPlayer('D. Hernandez', 'MAD', loose)).toBeNull();
    expect(matchPlayer('X. Yovo', 'ASV', loose)).toBeNull();
    // Too short to compare loosely.
    expect(matchPlayer('Wei Lin', 'TEL', loose)).toBeNull();
  });

  // Chris (2026-12-17): the report's given names for players the feed lists under a nickname.
  const nicknames = [
    { id: 21, club: 'OLY', name: 'VEZENKOV, SASHA' },
    { id: 22, club: 'TEL', name: 'LUNDBERG, IFFE' },
    { id: 23, club: 'TEL', name: 'SMITH, GABRIEL' },
  ];
  it('knows Aleksandr is Sasha and Gabriel is Iffe', () => {
    expect(matchPlayer('Aleksandr Vezenkov', 'OLY', nicknames)).toEqual({ playerId: 21, by: 'name' });
    expect(matchPlayer('Gabriel Lundberg', 'TEL', nicknames)).toEqual({ playerId: 22, by: 'name' });
    expect(matchPlayer('A. Vezenkov', 'OLY', nicknames)).toEqual({ playerId: 21, by: 'initial' });
    expect(matchPlayer('G. Lundberg', 'TEL', nicknames)).toEqual({ playerId: 22, by: 'initial' });
    // Still per club and per surname: Gabriel Smith is not Lundberg, and Vezenkov is not at TEL.
    expect(matchPlayer('Gabriel Smith', 'TEL', nicknames)).toEqual({ playerId: 23, by: 'name' });
    expect(matchPlayer('Aleksandr Vezenkov', 'TEL', nicknames)).toBeNull();
    expect(matchPlayer('Boris Vezenkov', 'OLY', nicknames)).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// The run
// ---------------------------------------------------------------------------

const NOW = new Date('2026-12-17T10:00:00Z');
const CLUB_CODES = ['IST', 'MIL', 'BAR', 'BES', 'RED', 'DUB', 'MUN', 'ULK', 'HTA', 'BAS', 'ASV', 'TEL', 'OLY', 'PAN', 'PRS', 'PAR', 'MAD', 'PAM', 'VIR', 'ZAL'];
const SLUG: Record<string, string> = { IST: 'anadolu-efes-istanbul', BAR: 'barça', OLY: 'olympiacos', PAN: 'panathinaikos', MAD: 'real-madrid' };

/** A report page in the source's markup: `rows` per club code, plus empty clubs up to `clubCount`. */
function reportHtml(rows: Record<string, [string, number][]>, clubCount = 20): string {
  const clubs = CLUB_CODES.slice(0, clubCount);
  const body = clubs
    .map((code) => {
      const head = `<tr class="injury_reports__team-row" id="${SLUG[code] ?? `club-${code.toLowerCase()}`}"><td colspan="5"><a href="#">${code} Club</a></td></tr>`;
      const lines = (rows[code] ?? []).map(
        ([name, id]) =>
          `<tr><td>PG</td><td><a href="#">${name}</a></td><td><span class="player-status player-status__id-${id}">x</span></td><td>Round 18</td><td>test</td></tr>`,
      );
      return head + lines.join('');
    })
    .join('');
  return `<html><head><script type="application/ld+json">{"dateModified":"2026-12-17T08:00:00+02:00"}</script></head><body><table><tbody>${body}</tbody></table></body></html>`;
}

function seedRun(players: { id: number; teamCode: string; name: string; status?: string; source?: string }[]) {
  const f = fake();
  f.gameSettings.findUnique.mockResolvedValue({ seasonCode: 'E2026' });
  f.gameSettings.update.mockResolvedValue({});
  f.gameSettings.updateMany.mockResolvedValue({ count: 1 });
  f.elgTeam.findMany.mockResolvedValue(CLUB_CODES.map((code) => ({ code, name: `${code} Club`, abbreviatedName: code })));
  f.player.findMany.mockResolvedValue(
    players.map((p) => ({
      id: p.id,
      teamCode: p.teamCode,
      availabilityStatus: p.status ?? 'READY',
      availabilitySource: p.source ?? 'SCRAPER',
      elgPlayer: { name: p.name },
    })),
  );
  f.injuryAlias.findMany.mockResolvedValue([]);
  f.player.updateMany.mockResolvedValue({ count: 1 });
}

describe('runInjuries', () => {
  it('stops before writing anything when the page has too few clubs', async () => {
    seedRun([{ id: 1, teamCode: 'IST', name: 'CORDINIER, ISAIA', status: 'OUT' }]);
    const html = reportHtml({ IST: [['Isaia Cordinier', 6]] }, MIN_CLUBS - 1);
    await expect(runInjuries(asDb(), { fetchHtml: async () => html, now: NOW })).rejects.toThrow(/looks broken \(14 clubs, 1 rows\)/);
    expect(fake().$transaction).not.toHaveBeenCalled();
    expect(fake().player.updateMany).not.toHaveBeenCalled();
    expect(fake().gameSettings.updateMany).toHaveBeenCalledWith({
      where: { competition: 'E' },
      data: { injuryLastRunAt: NOW, injuryError: expect.stringMatching(/looks broken/) },
    });
  });

  it('stops when no rows are parsed, and records a fetch failure', async () => {
    seedRun([]);
    await expect(runInjuries(asDb(), { fetchHtml: async () => reportHtml({}), now: NOW })).rejects.toThrow(/0 rows/);
    await expect(runInjuries(asDb(), { fetchHtml: async () => Promise.reject(new Error('HTTP 503\nmore')), now: NOW })).rejects.toThrow('HTTP 503');
    expect(fake().gameSettings.updateMany).toHaveBeenLastCalledWith({ where: { competition: 'E' }, data: { injuryLastRunAt: NOW, injuryError: 'HTTP 503' } });
  });

  it('replaces the report, sets listed players, sends unlisted ones back to Ready and leaves ADMIN players alone', async () => {
    seedRun([
      { id: 1, teamCode: 'IST', name: 'CORDINIER, ISAIA' }, // listed Out (and Doubtful): Out wins
      { id: 2, teamCode: 'IST', name: 'JAMES, MIKE', status: 'OUT' }, // no longer listed → Ready
      { id: 3, teamCode: 'BAR', name: 'VESELY, JAN', status: 'GAME_TIME' }, // listed Game-time: unchanged
      { id: 4, teamCode: 'BAR', name: 'PUNTER, KEVIN', status: 'OUT', source: 'ADMIN' }, // ADMIN: untouched
      { id: 5, teamCode: 'OLY', name: 'VEZENKOV, SASHA', source: 'ADMIN' }, // ADMIN, listed: untouched
      { id: 6, teamCode: 'OLY', name: 'FOURNIER, EVAN', status: 'DOUBTFUL' }, // unlisted → Ready
    ]);
    const html = reportHtml({
      IST: [
        ['Isaia Cordinier', 5],
        ['Isaia Cordinier', 6],
      ],
      BAR: [
        ['J. Vesely', 4],
        ['Somebody Unknown', 6],
      ],
      OLY: [['Sasha Vezenkov', 6]],
    });
    const result = await runInjuries(asDb(), { fetchHtml: async () => html, now: NOW });
    expect(result).toEqual({ clubs: 20, rows: 5, matched: 4, unmatched: 1, changed: 3, sourceUpdatedAt: '2026-12-17T06:00:00.000Z' });

    const f = fake();
    expect(f.injuryReport.deleteMany).toHaveBeenCalledWith({ where: { competition: 'E', seasonCode: 'E2026' } });
    const created = (f.injuryReport.createMany.mock.calls[0]![0] as { data: Record<string, unknown>[] }).data;
    expect(created.map((r) => [r.teamCode, r.playerName, r.status, r.playerId])).toEqual([
      ['IST', 'Isaia Cordinier', 'DOUBTFUL', 1],
      ['IST', 'Isaia Cordinier', 'OUT', 1],
      ['BAR', 'J. Vesely', 'GAME_TIME', 3],
      ['BAR', 'Somebody Unknown', 'OUT', null],
      ['OLY', 'Sasha Vezenkov', 'OUT', 5],
    ]);
    // One write per (old, new) pair, guarded by source and old status.
    const writes = f.player.updateMany.mock.calls.map((c) => c[0] as { where: { id: { in: number[] }; availabilitySource: string; availabilityStatus: string }; data: Record<string, unknown> });
    expect(writes.map((w) => [w.where.id.in, w.where.availabilityStatus, w.data.availabilityStatus])).toEqual([
      [[1], 'READY', 'OUT'],
      [[2], 'OUT', 'READY'],
      [[6], 'DOUBTFUL', 'READY'],
    ]);
    expect(writes.every((w) => w.where.availabilitySource === 'SCRAPER' && w.data.availabilityUpdatedAt === NOW)).toBe(true);
    expect(f.gameSettings.update).toHaveBeenCalledWith({
      where: { competition: 'E' },
      data: { injuryLastRunAt: NOW, injuryError: null, injurySourceUpdatedAt: new Date('2026-12-17T06:00:00.000Z') },
    });
    // The settings row is written (and so locked) before the report is replaced: overlapping runs queue up.
    expect(f.gameSettings.update.mock.invocationCallOrder[0]!).toBeLessThan(f.injuryReport.deleteMany.mock.invocationCallOrder[0]!);
  });

  it('uses a hand-made alias', async () => {
    seedRun([{ id: 7, teamCode: 'MAD', name: 'LLULL, SERGIO' }]);
    fake().injuryAlias.findMany.mockResolvedValue([{ teamCode: 'MAD', nameKey: 'el chacho', playerId: 7 }]);
    const result = await runInjuries(asDb(), { fetchHtml: async () => reportHtml({ MAD: [['El Chacho', 3]] }), now: NOW });
    expect(result.matched).toBe(1);
    expect(fake().player.updateMany.mock.calls[0]![0]).toMatchObject({ data: { availabilityStatus: 'QUESTIONABLE' } });
  });
});

describe('createFetchHtml', () => {
  const response = (status = 200, body = '<html></html>', location?: string) =>
    new Response(status >= 300 && status < 400 ? null : body, { status, headers: { 'content-type': 'text/html', ...(location ? { location } : {}) } });
  it('sends a generic user agent and returns the page', async () => {
    const fetchImpl = vi.fn(async (_url: string, _init?: RequestInit) => response());
    expect(await createFetchHtml('https://basketnews.com/x.html', fetchImpl as never)()).toBe('<html></html>');
    const init = fetchImpl.mock.calls[0]![1] as unknown as { headers: Record<string, string>; redirect: string };
    expect(init.headers['User-Agent']).toBe('Mozilla/5.0 (compatible; Fantasy27/1.0)');
    expect(init.redirect).toBe('manual');
  });
  it('follows a redirect on the same site', async () => {
    const fetchImpl = vi.fn(async (url: string) => (url.endsWith('/old.html') ? response(301, '', '/new.html') : response(200, '<html>new</html>')));
    expect(await createFetchHtml('https://basketnews.com/old.html', fetchImpl as never)()).toBe('<html>new</html>');
    expect(fetchImpl.mock.calls.map((c) => c[0])).toEqual(['https://basketnews.com/old.html', 'https://basketnews.com/new.html']);
  });
  it('refuses a redirect to another host without requesting it, endless redirects, and HTTP errors', async () => {
    const away = vi.fn(async () => response(302, '', 'http://169.254.169.254/latest'));
    await expect(createFetchHtml('https://basketnews.com/x.html', away as never)()).rejects.toThrow(/another site \(169\.254\.169\.254\)/);
    expect(away).toHaveBeenCalledTimes(1);
    const loop = vi.fn(async () => response(302, '', '/x.html'));
    await expect(createFetchHtml('https://basketnews.com/x.html', loop as never)()).rejects.toThrow(/too many times/);
    expect(loop).toHaveBeenCalledTimes(4);
    await expect(createFetchHtml('https://basketnews.com/x.html', (async () => response(503)) as never)()).rejects.toThrow('HTTP 503');
  });
});

// ---------------------------------------------------------------------------
// The tick step
// ---------------------------------------------------------------------------

describe('the tick: injuries', () => {
  let settings: Record<string, unknown>;
  beforeEach(() => {
    settings = {
      status: 'TRADES_OPEN',
      liveEnabled: true,
      livePollMinutes: 5,
      lastLivePollAt: null,
      injuryScraperEnabled: true,
      injuryScraperMinutes: 60,
      currentTurn: { id: 7, lockAt: new Date(NOW.getTime() + 3_600_000) },
    };
    const f = fake();
    f.gameSettings.findUnique.mockImplementation(async ({ select }: { select: Record<string, unknown> }) => ('currentRound' in select ? null : settings));
    f.gameSettings.updateMany.mockResolvedValue({ count: 1 });
  });

  it('claims a run in an open status when the interval has passed', async () => {
    const result = await tickClaims(asDb(), NOW);
    expect(result.injuryDue).toBe(true);
    const claim = fake().gameSettings.updateMany.mock.calls.at(-1)![0] as { where: { OR: unknown[] }; data: unknown };
    expect(claim.data).toEqual({ injuryLastRunAt: NOW });
    expect(claim.where.OR).toEqual([{ injuryLastRunAt: null }, { injuryLastRunAt: { lte: new Date(NOW.getTime() - 3_600_000 + 5_000) } }]);
  });

  it('claims nothing when another server already ran it, when off, when locked or past the lock time', async () => {
    fake().gameSettings.updateMany.mockResolvedValue({ count: 0 });
    expect((await tickClaims(asDb(), NOW)).injuryDue).toBeUndefined();
    fake().gameSettings.updateMany.mockResolvedValue({ count: 1 });
    settings = { ...settings, injuryScraperEnabled: false };
    expect((await tickClaims(asDb(), NOW)).injuryDue).toBeUndefined();
    settings = { ...settings, injuryScraperEnabled: true, status: 'CHECK_LIVE_SCORES', liveEnabled: false };
    expect((await tickClaims(asDb(), NOW)).injuryDue).toBeUndefined();
    settings = { ...settings, status: 'SUBS_OPEN', currentTurn: { id: 7, lockAt: NOW } };
    fake().$queryRaw.mockResolvedValue([{ n: 0 }]);
    expect((await tickClaims(asDb(), NOW)).injuryDue).toBeUndefined();
  });

  it('runs the claimed run after the advisory lock and reports it', async () => {
    const run = vi.fn(async () => ({ clubs: 20, rows: 100, matched: 90, unmatched: 10, changed: 4, sourceUpdatedAt: null }));
    const result = await runTick(asDb(), createFakeApi({}), () => NOW, { runInjuries: run, startNews: vi.fn() });
    expect(run).toHaveBeenCalledTimes(1);
    expect(result.injuries).toMatchObject({ changed: 4 });
    expect('injuryDue' in result).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Admin routes and the panel PATCH
// ---------------------------------------------------------------------------

const ADMIN = { id: 1, role: 'ADMIN', status: 'ACTIVE', emailVerifiedAt: new Date('2026-01-01') };
const PLAYER = { id: 5, role: 'USER', status: 'ACTIVE', emailVerifiedAt: new Date('2026-01-01') };
const TOKEN = 'a'.repeat(43);
let server: Server;
let base: string;
let adminCookie: string;
let playerCookie: string;

beforeAll(async () => {
  process.env.JWT_SECRET ??= 'test-secret-for-vitest-only-0123456789abcdef';
  process.env.DATABASE_URL ??= 'postgresql://unused:unused@127.0.0.1:1/unused';
  const tokens = await import('../src/auth/tokens.js');
  adminCookie = `access_token=${tokens.signAccessToken(ADMIN)}`;
  playerCookie = `access_token=${tokens.signAccessToken(PLAYER)}`;
  const { createApp } = await import('../src/create-app.js');
  server = createApp({ frontend: stubFrontend }).listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

function call(method: string, path: string, body?: unknown, cookie = adminCookie) {
  return fetch(base + path, {
    method,
    headers: {
      cookie: [`csrf_token=${TOKEN}`, cookie].join('; '),
      'X-CSRF-Token': TOKEN,
      ...(body !== undefined && { 'Content-Type': 'application/json' }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

describe('/api/injuries', () => {
  beforeEach(() => {
    fake().user.findUnique.mockImplementation(async ({ where }: { where: { id: number } }) => (where.id === 1 ? ADMIN : where.id === 5 ? PLAYER : null));
  });
  const brief = (over: Record<string, unknown> = {}) => ({
    id: 3,
    playerCode: 'P3',
    teamCode: 'BAR',
    position: 'C',
    availabilityStatus: 'GAME_TIME',
    availabilitySource: 'SCRAPER',
    elgPlayer: { name: 'VESELY, JAN' },
    ...over,
  });

  it('needs an admin', async () => {
    expect((await call('GET', '/api/injuries', undefined, '')).status).toBe(401);
    expect((await call('GET', '/api/injuries', undefined, playerCookie)).status).toBe(403);
    expect((await call('POST', '/api/injuries/run', undefined, playerCookie)).status).toBe(403);
  });

  it('lists the state, the report with matches and the players set by hand', async () => {
    const f = fake();
    f.gameSettings.findUnique.mockResolvedValue({ seasonCode: 'E2026', injuryScraperEnabled: true, injuryScraperMinutes: 60, injuryLastRunAt: NOW, injuryError: null, injurySourceUpdatedAt: NOW });
    f.injuryReport.findMany.mockResolvedValue([{ id: 9, playerName: 'J. Vesely', status: 'GAME_TIME', player: brief() }, { id: 10, playerName: 'Somebody', status: 'OUT', player: null }]);
    f.player.findMany.mockResolvedValue([brief({ id: 4, availabilitySource: 'ADMIN', availabilityStatus: 'OUT', elgPlayer: { name: 'PUNTER, KEVIN' } })]);
    const res = await call('GET', '/api/injuries');
    expect(res.status).toBe(200);
    const body = (await res.json()) as { rows: { player: unknown }[]; manual: unknown[] };
    expect(body.rows[0]!.player).toEqual({ id: 3, code: 'P3', name: 'VESELY, JAN', teamCode: 'BAR', position: 'C', availabilityStatus: 'GAME_TIME', availability: 'Game-time decision', source: 'SCRAPER' });
    expect(body.rows[1]!.player).toBeNull();
    expect(body.manual).toEqual([expect.objectContaining({ id: 4, source: 'ADMIN', availability: 'Out' })]);
    expect(f.player.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { competition: 'E', seasonCode: 'E2026', availabilitySource: 'ADMIN' } }));
  });

  it('starts the run as a job', async () => {
    fake().job.updateMany.mockResolvedValue({ count: 0 });
    fake().job.create.mockResolvedValue({ id: 42, type: 'injury-run', status: 'RUNNING' });
    fake().job.update.mockResolvedValue({});
    fake().gameSettings.findUnique.mockResolvedValue(null);
    const res = await call('POST', '/api/injuries/run');
    expect(res.status).toBe(202);
    expect(fake().job.create.mock.calls[0]![0]).toMatchObject({ data: { type: 'injury-run', status: 'RUNNING' } });
  });

  it('matches a row by hand: alias under the club, row matched, status applied to a scraper player', async () => {
    const f = fake();
    f.injuryReport.findUnique
      .mockResolvedValueOnce({ id: 10, competition: 'E', seasonCode: 'E2026', teamCode: 'BAR', playerName: 'Willy H.', status: 'OUT' })
      .mockResolvedValueOnce({ id: 10, playerName: 'Willy H.', status: 'OUT', player: brief({ id: 8, availabilityStatus: 'OUT' }) });
    f.player.findFirst.mockResolvedValue({ id: 8, teamCode: 'BAR', availabilitySource: 'SCRAPER', availabilityStatus: 'READY' });
    f.injuryReport.findMany.mockResolvedValue([]);
    const res = await call('POST', '/api/injuries/rows/10/match', { playerId: 8 });
    expect(res.status).toBe(200);
    expect(f.injuryAlias.upsert).toHaveBeenCalledWith({
      where: { competition_teamCode_nameKey: { competition: 'E', teamCode: 'BAR', nameKey: 'willy h' } },
      create: { competition: 'E', teamCode: 'BAR', nameKey: 'willy h', playerId: 8 },
      update: { playerId: 8 },
    });
    expect(f.injuryReport.update).toHaveBeenCalledWith({ where: { id: 10 }, data: { playerId: 8 } });
    expect(f.player.update).toHaveBeenCalledWith({ where: { id: 8 }, data: { availabilityStatus: 'OUT', availabilityUpdatedAt: expect.any(Date) } });
  });

  it('applies the worst status of the rows matched to the player, as a run would', async () => {
    const f = fake();
    f.injuryReport.findUnique
      .mockResolvedValueOnce({ id: 10, competition: 'E', seasonCode: 'E2026', teamCode: 'BAR', playerName: 'Willy H.', status: 'DOUBTFUL' })
      .mockResolvedValueOnce({ id: 10, playerName: 'Willy H.', status: 'DOUBTFUL', player: brief({ id: 8, availabilityStatus: 'OUT' }) });
    f.player.findFirst.mockResolvedValue({ id: 8, teamCode: 'BAR', availabilitySource: 'SCRAPER', availabilityStatus: 'READY' });
    f.injuryReport.findMany.mockResolvedValue([{ status: 'OUT' }, { status: 'EXPECTED' }]);
    expect((await call('POST', '/api/injuries/rows/10/match', { playerId: 8 })).status).toBe(200);
    expect(f.injuryReport.findMany.mock.calls[0]![0]).toMatchObject({ where: { competition: 'E', seasonCode: 'E2026', playerId: 8, id: { not: 10 } } });
    expect(f.player.update).toHaveBeenCalledWith({ where: { id: 8 }, data: { availabilityStatus: 'OUT', availabilityUpdatedAt: expect.any(Date) } });
  });

  it('refuses a bad body or a player of another season', async () => {
    const f = fake();
    f.injuryReport.findUnique.mockResolvedValue({ id: 10, competition: 'E', seasonCode: 'E2026', teamCode: 'BAR', playerName: 'X', status: 'OUT' });
    expect((await call('POST', '/api/injuries/rows/10/match', { playerId: 'abc' })).status).toBe(400);
    f.player.findFirst.mockResolvedValue(null);
    expect((await call('POST', '/api/injuries/rows/10/match', { playerId: 99 })).status).toBe(400);
    f.injuryReport.findUnique.mockResolvedValue(null);
    expect((await call('POST', '/api/injuries/rows/11/match', { playerId: 8 })).status).toBe(404);
  });

  it('hands a player back: SCRAPER, status from the latest report or Ready', async () => {
    const f = fake();
    f.player.findUnique.mockResolvedValue({ id: 4, seasonCode: 'E2026', competition: 'E', availabilityStatus: 'OUT' });
    f.injuryReport.findMany.mockResolvedValue([{ status: 'DOUBTFUL' }, { status: 'QUESTIONABLE' }]);
    f.player.update.mockResolvedValue(brief({ id: 4, availabilityStatus: 'DOUBTFUL' }));
    expect((await call('POST', '/api/injuries/players/4/hand-back')).status).toBe(200);
    expect(f.player.update.mock.calls[0]![0]).toMatchObject({ where: { id: 4 }, data: { availabilitySource: 'SCRAPER', availabilityStatus: 'DOUBTFUL', availabilityUpdatedAt: expect.any(Date) } });
    f.injuryReport.findMany.mockResolvedValue([]);
    f.player.findUnique.mockResolvedValue({ id: 4, seasonCode: 'E2026', competition: 'E', availabilityStatus: 'READY' });
    await call('POST', '/api/injuries/players/4/hand-back');
    expect(f.player.update.mock.calls[1]![0]).toMatchObject({ data: { availabilitySource: 'SCRAPER', availabilityStatus: 'READY' } });
    expect((f.player.update.mock.calls[1]![0] as { data: Record<string, unknown> }).data).not.toHaveProperty('availabilityUpdatedAt');
  });

  it('a panel edit of the status makes it stick (source ADMIN); other edits leave the source alone', async () => {
    const f = fake();
    const row = { ...brief(), id: 3, competition: 'E', seasonCode: 'E2026', price: null, initialValue: null, active: true, locked: true, team: { name: 'BAR Club' }, addedRound: null };
    f.player.findUnique.mockResolvedValue({ availabilityStatus: 'READY' });
    f.player.update.mockResolvedValue(row);
    expect((await call('PATCH', '/api/game-players/3', { availabilityStatus: 'OUT' })).status).toBe(200);
    expect(f.player.update.mock.calls[0]![0]).toMatchObject({ data: { availabilityStatus: 'OUT', availabilitySource: 'ADMIN', locked: true } });
    await call('PATCH', '/api/game-players/3', { availabilityStatus: 'READY', active: true });
    expect((f.player.update.mock.calls[1]![0] as { data: Record<string, unknown> }).data).not.toHaveProperty('availabilitySource');
  });

  it('a status picked when adding a player sticks (source ADMIN); Ready or none stays with the scraper', async () => {
    const f = fake();
    const row = { ...brief(), competition: 'E', seasonCode: 'E2026', price: null, initialValue: null, active: true, locked: true, team: { name: 'BAR Club' }, addedRound: null };
    f.player.create.mockResolvedValue(row);
    const added = { seasonCode: 'E2026', playerCode: 'P3', teamCode: 'BAR', position: 'C', price: '', initialValue: '' };
    expect((await call('POST', '/api/game-players', { ...added, availabilityStatus: 'OUT' })).status).toBe(201);
    expect(f.player.create.mock.calls[0]![0]).toMatchObject({ data: { availabilityStatus: 'OUT', availabilitySource: 'ADMIN', locked: true } });
    for (const body of [{ ...added, availabilityStatus: 'READY' }, added]) {
      f.player.create.mockClear();
      expect((await call('POST', '/api/game-players', body)).status).toBe(201);
      const { data } = f.player.create.mock.calls[0]![0] as { data: Record<string, unknown> };
      expect(data.availabilityStatus).toBe('READY');
      expect(data).not.toHaveProperty('availabilitySource');
    }
  });
});
