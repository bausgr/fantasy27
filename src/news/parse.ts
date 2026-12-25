// Parses euroleaguebasketball.com news. The list page (server-rendered) has one `article` per item
// (`data-testid="news-list__card-N"`) with the item's link and, for a competition's own news, a marker
// (`data-competition="euroLeague"` or `"euroCup"`). An article page describes itself in a JSON-LD `NewsArticle`:
// headline, description (not always) and publication time. The article text and its images are never read.
import { createHash } from 'node:crypto';
import { parse, type DefaultTreeAdapterTypes } from 'parse5';
import { z } from 'zod';

type Element = DefaultTreeAdapterTypes.Element;
type Node = DefaultTreeAdapterTypes.Node;

export const NEWS_ORIGIN = 'https://www.euroleaguebasketball.com';
/** The site's own description, given on pages that have none (videos): not a teaser. */
const SITE_DESCRIPTION = /^News, video, live scores, schedules, standings/;

export interface NewsListItem {
  url: string;
  slug: string;
  /** The page's marker, e.g. "euroLeague" or "euroCup"; null on general news. */
  competition: string | null;
}

export interface NewsArticle {
  title: string;
  teaser: string | null;
  publishedAt: Date;
}

const attr = (el: Element, name: string) => el.attrs.find((a) => a.name === name)?.value ?? null;

function* walk(n: Node): Generator<Element> {
  if (!('childNodes' in n)) return;
  for (const child of n.childNodes) {
    if ('tagName' in child) yield child;
    yield* walk(child);
  }
}

/** The article's address when `href` is one (`/en/news/<name>`, not a category or season list), else null. */
function articleUrl(href: string | null): URL | null {
  if (!href) return null;
  let url: URL;
  try {
    url = new URL(href, NEWS_ORIGIN);
  } catch {
    return null;
  }
  return url.origin === NEWS_ORIGIN && /^\/en\/news\/[^/]+$/.test(url.pathname) ? url : null;
}

/**
 * Our slug for an article, always the same for the same address: its last part, in the shape our news slugs have (80
 * characters at most). A longer one is cut and ends in a short hash, so two long names never become one.
 */
export function newsSlug(url: URL): string {
  const name = url.pathname.split('/').pop()!;
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  if (slug && slug.length <= 80) return slug;
  const hash = createHash('sha256').update(name).digest('hex').slice(0, 8);
  return `${slug.slice(0, 71)}-${hash}`.replace(/^-+/, '').replace(/-{2,}/g, '-');
}

/** The list page's items, newest first as on the page. Throws when it doesn't look like the news list. */
export function parseNewsList(html: string): NewsListItem[] {
  const items = new Map<string, NewsListItem>();
  let cards = 0;
  for (const el of walk(parse(html))) {
    if (el.tagName !== 'article' || !/^news-list__card-\d+$/.test(attr(el, 'data-testid') ?? '')) continue;
    cards++;
    let url: URL | null = null;
    let competition: string | null = null;
    for (const inner of walk(el)) {
      if (inner.tagName === 'a') url ??= articleUrl(attr(inner, 'href'));
      competition ??= attr(inner, 'data-competition');
    }
    if (!url) throw new Error('The news page looks different (an item without its link): nothing changed.');
    const slug = newsSlug(url);
    if (!items.has(slug)) items.set(slug, { url: url.origin + url.pathname, slug, competition });
  }
  if (cards === 0) throw new Error('The news page looks different (no items found): nothing changed.');
  return [...items.values()];
}

const newsArticle = z.object({
  '@type': z.literal('NewsArticle'),
  headline: z.string().trim().min(1),
  description: z.string().trim().optional(),
  datePublished: z.iso.datetime({ offset: true }),
});

const cut = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text);
const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim();

/** An article page's headline, teaser and publication time. Throws when the page doesn't describe itself. */
export function parseNewsArticle(html: string): NewsArticle {
  let metaDescription = '';
  let article: z.infer<typeof newsArticle> | null = null;
  for (const el of walk(parse(html))) {
    if (el.tagName === 'meta' && attr(el, 'property') === 'og:description') metaDescription ||= attr(el, 'content') ?? '';
    if (article || el.tagName !== 'script' || attr(el, 'type') !== 'application/ld+json') continue;
    const text = el.childNodes.map((n) => ('value' in n ? n.value : '')).join('');
    try {
      article = newsArticle.safeParse(JSON.parse(text)).data ?? null;
    } catch {
      // Not JSON: some other block.
    }
  }
  if (!article) throw new Error('An article looks different (no headline or date found): nothing changed.');
  const teaser = oneLine(article.description || (SITE_DESCRIPTION.test(metaDescription) ? '' : metaDescription));
  return {
    // The lengths the panel's form allows, so an item can be edited and saved.
    title: cut(oneLine(article.headline), 160),
    teaser: teaser ? cut(teaser, 300) : null,
    publishedAt: new Date(article.datePublished),
  };
}
