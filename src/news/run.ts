// One EuroLeague news run (the panel's "Get EuroLeague news"; never automatic): the season's news page, its newest
// items (15), then the page of each article we don't have yet.
// All or nothing: a page that can't be read or looks different stops the run before anything is saved. Items are only
// ever added, so what an admin changed (or wrote by hand) stays as it is; the slug, made from the article's address,
// is what tells an item is already here. EuroCup items are left out (Chris, 2026-12-25).
// Saved: headline, teaser, date and the article's address. Never the article text or its photos (their copyright).
import type { Db } from '../db.js';
import { DEFAULT_COMPETITION } from '../game/rules.js';
import { invalidate } from '../lib/cache.js';
import { createFetchPage, type FetchPage } from '../lib/fetch-page.js';
import { NEWS_ORIGIN, parseNewsArticle, parseNewsList } from './parse.js';

export interface NewsRunResult {
  /** Items on the page. */
  found: number;
  /** EuroCup items among them, left out. */
  skipped: number;
  added: number;
}

/** "E2026" → the news page of 2026-27. */
export function newsPageUrl(seasonCode: string): string {
  const year = Number(/^[A-Z]+(\d{4})$/.exec(seasonCode)?.[1]);
  if (!year) throw new Error(`No news page for season ${seasonCode}.`);
  return `${NEWS_ORIGIN}/en/news/season/${year}-${String((year + 1) % 100).padStart(2, '0')}`;
}

export async function runNews(
  db: Db,
  options: { fetchPage?: FetchPage; report?: (progress: number, message: string) => Promise<void> } = {},
): Promise<NewsRunResult> {
  const fetchPage = options.fetchPage ?? createFetchPage(new URL(NEWS_ORIGIN).hostname, 'The news page');
  const report = options.report ?? (async () => {});

  const settings = await db.gameSettings.findUnique({ where: { competition: DEFAULT_COMPETITION }, select: { seasonCode: true } });
  if (!settings) throw new Error('No game settings yet.');

  await report(5, 'Reading the news page…');
  const items = parseNewsList(await fetchPage(newsPageUrl(settings.seasonCode)));
  const wanted = items.filter((item) => item.competition !== 'euroCup');
  const known = await db.news.findMany({ where: { slug: { in: wanted.map((item) => item.slug) } }, select: { slug: true } });
  const knownSlugs = new Set(known.map((row) => row.slug));
  const fresh = wanted.filter((item) => !knownSlugs.has(item.slug));

  // One page at a time: we are a guest there.
  const rows = [];
  for (const [i, item] of fresh.entries()) {
    await report(10 + Math.round((85 * i) / fresh.length), `Reading article ${i + 1} of ${fresh.length}…`);
    const article = parseNewsArticle(await fetchPage(item.url));
    rows.push({
      slug: item.slug,
      title: article.title,
      summary: article.teaser ?? 'See it on euroleaguebasketball.com.',
      body: `Source: EuroLeague Basketball\n\nFull story: ${item.url}`,
      publishedAt: article.publishedAt,
    });
  }

  // skipDuplicates: an item added by hand meanwhile wins.
  const added = rows.length > 0 ? (await db.news.createMany({ data: rows, skipDuplicates: true })).count : 0;
  if (added > 0) await invalidate('public:');
  return { found: items.length, skipped: items.length - wanted.length, added };
}
