// Fetches the injury report page: one GET through the guarded fetcher (src/lib/fetch-page.ts), only from the source's
// own host.
import { createFetchPage } from '../lib/fetch-page.js';

export const INJURY_REPORT_URL = 'https://basketnews.com/news-212393-euroleague-injury-report-updated.html';
const SOURCE_HOST = 'basketnews.com';

export type FetchHtml = () => Promise<string>;

export function createFetchHtml(url: string = INJURY_REPORT_URL, fetchImpl: typeof fetch = fetch): FetchHtml {
  const fetchPage = createFetchPage(SOURCE_HOST, 'The report', fetchImpl);
  return () => fetchPage(url);
}
