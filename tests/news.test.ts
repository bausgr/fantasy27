// EuroLeague news (src/news/) against a hand-written page and a fake Prisma client: the parsers, the run (only new
// items, EuroCup left out, all or nothing) and the panel's route. No database, no network.
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cached, clearMemoryCache } from '../src/lib/cache.js';
import { createFetchPage } from '../src/lib/fetch-page.js';
import { newsSlug, parseNewsArticle, parseNewsList } from '../src/news/parse.js';
import { newsPageUrl, runNews, startNewsRun } from '../src/news/run.js';
import { tickAfterClaims, tickClaims } from '../src/engine/tick.js';
import { createFakeApi } from './fakes.js';
import { fixtureText, stubFrontend } from './helpers.js';

const db = vi.hoisted(() => ({}) as Record<string, Record<string, ReturnType<typeof vi.fn>>>);
vi.mock('../src/db.js', () => ({ prisma: db }));
const asDb = () => db as never;

beforeEach(() => {
  clearMemoryCache();
  db.gameSettings = { findUnique: vi.fn(async () => ({ seasonCode: 'E2026' })), updateMany: vi.fn(async () => ({ count: 1 })) };
  db.news = {
    findMany: vi.fn(async () => []),
    createMany: vi.fn(async ({ data }: { data: unknown[] }) => ({ count: data.length })),
    update: vi.fn(),
    updateMany: vi.fn(),
    upsert: vi.fn(),
    deleteMany: vi.fn(),
  };
  db.job = {
    updateMany: vi.fn(async () => ({ count: 0 })),
    create: vi.fn(async () => ({ id: 42, type: 'news-fetch', status: 'RUNNING' })),
    update: vi.fn(async () => ({})),
  };
});

const LIST = fixtureText('euroleague-news.html');
const LONG = 'a-made-up-story-with-a-very-long-name-that-goes-on-and-on-until-it-passes-eighty-characters';
const url = (name: string) => `https://www.euroleaguebasketball.com/en/news/${name}`;
const articlePage = (article: Record<string, unknown>, metaDescription = 'From the page itself.') => `<!DOCTYPE html><html><head>
<meta property="og:description" content="${metaDescription}">
<script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"WebSite"}]}</script>
<script type="application/ld+json">not json</script>
<script type="application/ld+json">${JSON.stringify({ '@context': 'https://schema.org', '@type': 'NewsArticle', ...article })}</script>
</head><body><p>The article text, which is never saved.</p></body></html>`;
const PAGES: Record<string, string> = {
  [url('season/2026-27')]: LIST,
  [url('guard-out-for-two-weeks')]: articlePage({ headline: 'Guard out for two weeks', description: 'He <b>hurt</b> his ankle & rests.', datePublished: '2026-12-25T10:00:00.000Z' }),
  [url('new-tv-deal')]: articlePage({ headline: 'New TV deal', datePublished: '2026-12-24T00:00:00.000Z' }),
  [url(LONG)]: articlePage({ headline: 'Long name', datePublished: '2026-12-24T13:00:00+02:00' }, 'News, video, live scores, schedules, standings and statistics from the EuroLeague.'),
};
const site = (pages = PAGES) =>
  vi.fn(async (address: string) => {
    const html = pages[address];
    if (html === undefined) throw new Error(`The news page answered HTTP 404 (${address}).`);
    return html;
  });

describe('parseNewsList', () => {
  it('reads each item once, in order, with its marker, and nothing outside the list', () => {
    expect(parseNewsList(LIST).map((i) => [i.url, i.competition])).toEqual([
      [url('guard-out-for-two-weeks'), 'euroLeague'],
      [url('top-plays-eurocup'), 'euroCup'],
      [url('new-tv-deal'), null],
      [url(LONG), 'euroLeague'],
    ]);
  });
  it('refuses a page without items, or with an item whose link is gone or leads elsewhere', () => {
    expect(() => parseNewsList('<html><body>Down for maintenance</body></html>')).toThrow(/no items found/);
    const withLink = (href: string) => `<article data-testid="news-list__card-0"><a href="${href}">x</a></article>`;
    expect(() => parseNewsList(withLink('https://evil.example/en/news/x'))).toThrow(/without its link/);
    expect(() => parseNewsList(withLink('/en/news/season/2026-27'))).toThrow(/without its link/);
    expect(() => parseNewsList(withLink('javascript:alert(1)'))).toThrow(/without its link/);
  });
});

describe('newsSlug', () => {
  const OURS = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
  it('is the address name when it fits, and otherwise cut with a hash that keeps long names apart', () => {
    expect(newsSlug(new URL(url('new-tv-deal')))).toBe('new-tv-deal');
    const [a, b] = [newsSlug(new URL(url(`${LONG}-1`))), newsSlug(new URL(url(`${LONG}-2`)))];
    expect(a).not.toBe(b);
    expect(newsSlug(new URL(url(`${LONG}-1`)))).toBe(a);
    for (const slug of [a, b, newsSlug(new URL(url('Odd__Name--x'))), newsSlug(new URL(url('%CE%B1')))]) {
      expect(slug).toMatch(OURS);
      expect(slug.length).toBeLessThanOrEqual(80);
    }
  });
});

describe('parseNewsArticle', () => {
  it('takes headline, teaser and time from the page description, as plain text', () => {
    expect(parseNewsArticle(PAGES[url('guard-out-for-two-weeks')]!)).toEqual({
      title: 'Guard out for two weeks',
      teaser: 'He <b>hurt</b> his ankle & rests.',
      publishedAt: new Date('2026-12-25T10:00:00.000Z'),
    });
  });
  it("falls back to the meta description, but not to the site's own one", () => {
    expect(parseNewsArticle(PAGES[url('new-tv-deal')]!).teaser).toBe('From the page itself.');
    expect(parseNewsArticle(PAGES[url(LONG)]!).teaser).toBeNull();
  });
  it('keeps to the lengths the panel accepts', () => {
    const { title, teaser } = parseNewsArticle(articlePage({ headline: 'T'.repeat(200), description: 'd'.repeat(400), datePublished: '2026-12-24T00:00:00Z' }));
    expect([title.length, teaser!.length]).toEqual([160, 300]);
  });
  it('refuses a page without a headline or a real date', () => {
    expect(() => parseNewsArticle('<html></html>')).toThrow(/looks different/);
    expect(() => parseNewsArticle(articlePage({ headline: 'x', datePublished: 'yesterday' }))).toThrow(/looks different/);
  });
});

describe('runNews', () => {
  it('builds the page address from the season', () => {
    expect(newsPageUrl('E2026')).toBe(url('season/2026-27'));
    expect(newsPageUrl('E2099')).toBe(url('season/2099-00'));
    expect(() => newsPageUrl('nonsense')).toThrow();
  });

  it('adds the new items without EuroCup, and clears the public cache', async () => {
    let reads = 0;
    const list = () => cached('public:news:list:1', 60, async () => ++reads);
    await list();
    expect(await runNews(asDb(), { fetchPage: site() })).toEqual({ found: 4, skipped: 1, added: 3 });
    expect(await list()).toBe(2);
    const { data, skipDuplicates } = db.news!.createMany!.mock.calls[0]![0] as { data: Record<string, unknown>[]; skipDuplicates: boolean };
    expect(skipDuplicates).toBe(true);
    expect(data[0]).toEqual({
      slug: 'guard-out-for-two-weeks',
      title: 'Guard out for two weeks',
      summary: 'He <b>hurt</b> his ankle & rests.',
      body: `Source: EuroLeague Basketball\n\nFull story: ${url('guard-out-for-two-weeks')}`,
      publishedAt: new Date('2026-12-25T10:00:00.000Z'),
    });
    expect(data.map((d) => d.title)).toEqual(['Guard out for two weeks', 'New TV deal', 'Long name']);
    expect(data[2]!.summary).toBe('See it on euroleaguebasketball.com.');
  });

  it('a second run opens no article, adds nothing and never touches an item that is here', async () => {
    db.news!.findMany!.mockImplementation(async ({ where }: { where: { slug: { in: string[] } } }) => where.slug.in.map((slug) => ({ slug })));
    const fetchPage = site();
    expect(await runNews(asDb(), { fetchPage })).toEqual({ found: 4, skipped: 1, added: 0 });
    expect(fetchPage).toHaveBeenCalledTimes(1);
    for (const write of ['createMany', 'update', 'updateMany', 'upsert', 'deleteMany']) expect(db.news![write]).not.toHaveBeenCalled();
  });

  it.each([
    ['the list looks different', { ...PAGES, [url('season/2026-27')]: '<html></html>' }],
    ['one article is missing', { ...PAGES, [url(LONG)]: undefined as never }],
    ['one article looks different', { ...PAGES, [url(LONG)]: '<html></html>' }],
  ])('saves nothing when %s', async (_name, pages) => {
    await expect(runNews(asDb(), { fetchPage: site(pages) })).rejects.toThrow();
    expect(db.news!.createMany).not.toHaveBeenCalled();
  });

  it('refuses a redirect to another site', async () => {
    const away = vi.fn(async () => new Response(null, { status: 302, headers: { location: 'http://127.0.0.1/' } }));
    const fetchPage = createFetchPage('www.euroleaguebasketball.com', 'The news page', away as never);
    await expect(runNews(asDb(), { fetchPage })).rejects.toThrow('The news page moved to another site (127.0.0.1).');
    expect(away).toHaveBeenCalledTimes(1);
  });
});

describe('the last run on the News page', () => {
  const NOW = new Date('2026-12-31T12:00:00Z');
  it('stores the time and clears the error after a good run', async () => {
    await runNews(asDb(), { fetchPage: site(), now: NOW });
    expect(db.gameSettings!.updateMany).toHaveBeenCalledExactlyOnceWith({ where: { competition: 'E' }, data: { newsLastRunAt: NOW, newsError: null } });
  });
  it('stores the error of a failed run, and still fails', async () => {
    await expect(runNews(asDb(), { fetchPage: async () => Promise.reject(new Error('HTTP 503\nmore')), now: NOW })).rejects.toThrow('HTTP 503');
    expect(db.gameSettings!.updateMany).toHaveBeenCalledExactlyOnceWith({ where: { competition: 'E' }, data: { newsLastRunAt: NOW, newsError: 'HTTP 503' } });
  });
});

describe('the tick: EuroLeague news', () => {
  const NOW = new Date('2026-12-31T12:00:00Z');
  let settings: Record<string, unknown>;
  beforeEach(() => {
    settings = {
      status: 'TRADES_OPEN',
      liveEnabled: false,
      injuryScraperEnabled: false,
      newsFetchEnabled: true,
      newsFetchMinutes: 240,
      currentTurn: { id: 7, lockAt: new Date(NOW.getTime() + 3_600_000), lineupsAt: null },
    };
    db.gameSettings!.findUnique!.mockImplementation(async ({ select }: { select: Record<string, unknown> }) => ('currentRound' in select ? null : settings));
    const raw = db as unknown as Record<string, unknown>;
    raw['$executeRaw'] = vi.fn(async () => 0);
    raw['$queryRaw'] = vi.fn(async () => [{ n: 0 }]);
  });

  it('claims a run when the interval has passed', async () => {
    expect((await tickClaims(asDb(), NOW)).newsDue).toBe(true);
    expect(db.gameSettings!.updateMany).toHaveBeenCalledExactlyOnceWith({
      where: { competition: 'E', newsFetchEnabled: true, OR: [{ newsLastRunAt: null }, { newsLastRunAt: { lte: new Date(NOW.getTime() - 240 * 60_000 + 5_000) } }] },
      data: { newsLastRunAt: NOW },
    });
  });
  it.each(['GAME_LOCKED', 'CHECK_LIVE_SCORES', 'SUBS_OPEN'])('claims it in %s too', async (status) => {
    settings = { ...settings, status, currentTurn: { id: 7, lockAt: new Date(NOW.getTime() + 3_600_000), lineupsAt: NOW } };
    expect((await tickClaims(asDb(), NOW)).newsDue).toBe(true);
  });
  it('claims nothing when it is off, or when the interval has not passed', async () => {
    db.gameSettings!.updateMany!.mockResolvedValue({ count: 0 });
    expect((await tickClaims(asDb(), NOW)).newsDue).toBeUndefined();
    db.gameSettings!.updateMany!.mockClear();
    settings = { ...settings, newsFetchEnabled: false };
    expect((await tickClaims(asDb(), NOW)).newsDue).toBeUndefined();
    expect(db.gameSettings!.updateMany).not.toHaveBeenCalled();
  });
  it('only starts the claimed run, once', async () => {
    db.leagueMember = { findMany: vi.fn(async () => []) };
    const startNews = vi.fn(async () => true);
    const deps = { runInjuries: vi.fn(), startNews };
    expect((await tickAfterClaims(asDb(), createFakeApi({}), { newsDue: true, errors: [] }, NOW, deps)).newsStarted).toBe(true);
    expect((await tickAfterClaims(asDb(), createFakeApi({}), { errors: [] }, NOW, deps)).newsStarted).toBeUndefined();
    expect(startNews).toHaveBeenCalledTimes(1);
  });
  it('leaves it to a run that is already at work', async () => {
    const { Prisma } = await import('../src/generated/prisma/client.js');
    db.job!.create!.mockRejectedValue(new Prisma.PrismaClientKnownRequestError('Unique', { code: 'P2002', clientVersion: '7' }));
    expect(await startNewsRun(asDb())).toBe(false);
    expect(db.news!.findMany).not.toHaveBeenCalled();
  });
});

describe('POST /api/news/fetch', () => {
  const TOKEN = 'a'.repeat(43);
  let server: Server;
  let base: string;
  const cookies: Record<string, string> = {};
  beforeAll(async () => {
    process.env.JWT_SECRET ??= 'test-secret-for-vitest-only-0123456789abcdef';
    process.env.DATABASE_URL ??= 'postgresql://unused:unused@127.0.0.1:1/unused';
    const { signAccessToken } = await import('../src/auth/tokens.js');
    for (const role of ['ADMIN', 'USER'] as const) cookies[role] = `access_token=${signAccessToken({ id: 1, role })}`;
    const { createApp } = await import('../src/create-app.js');
    server = createApp({ frontend: stubFrontend }).listen(0);
    await new Promise((resolve) => server.once('listening', resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const post = (role: string) => {
    db.user = { findUnique: vi.fn(async () => ({ id: 1, name: 'A', email: 'a@example.com', role, status: 'ACTIVE', emailVerifiedAt: new Date() })) };
    return fetch(`${base}/api/news/fetch`, { method: 'POST', headers: { cookie: `${cookies[role]}; csrf_token=${TOKEN}`, 'x-csrf-token': TOKEN } });
  };

  it('refuses a player', async () => {
    expect((await post('USER')).status).toBe(403);
    expect(db.job!.create).not.toHaveBeenCalled();
  });
  it('starts the run as a job for an admin', async () => {
    // No settings: the job ends before it would fetch anything.
    db.gameSettings!.findUnique!.mockResolvedValue(null);
    expect((await post('ADMIN')).status).toBe(202);
    expect(db.job!.create!.mock.calls[0]![0]).toMatchObject({ data: { type: 'news-fetch', status: 'RUNNING' } });
    await vi.waitFor(() => expect(db.job!.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: 'FAILED', error: 'No game settings yet.' }) })));
  });
});
