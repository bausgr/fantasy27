// Fetches the injury report page. One GET, a timeout, a size limit, a generic user agent (no contact details), and
// only https on the source's own host: redirects are followed by hand, at most MAX_REDIRECTS, and each target is
// checked before it is requested (a redirect elsewhere is refused without a request to it).

export const INJURY_REPORT_URL = 'https://basketnews.com/news-212393-euroleague-injury-report-updated.html';
const SOURCE_HOST = 'basketnews.com';
const TIMEOUT_MS = 20_000;
const MAX_BYTES = 3 * 1024 * 1024;
const MAX_REDIRECTS = 3;

export type FetchHtml = () => Promise<string>;

function checkHost(url: URL): void {
  if (url.protocol !== 'https:' || (url.hostname !== SOURCE_HOST && !url.hostname.endsWith(`.${SOURCE_HOST}`))) {
    throw new Error(`The report moved to another site (${url.hostname}).`);
  }
}

export function createFetchHtml(url: string = INJURY_REPORT_URL, fetchImpl: typeof fetch = fetch): FetchHtml {
  return async () => {
    const signal = AbortSignal.timeout(TIMEOUT_MS);
    let target = new URL(url);
    let response: Response | undefined;
    for (let hop = 0; ; hop++) {
      checkHost(target);
      response = await fetchImpl(target.href, {
        headers: { Accept: 'text/html', 'User-Agent': 'Mozilla/5.0 (compatible; Fantasy27/1.0)' },
        redirect: 'manual',
        signal,
      });
      const location = response.headers.get('location');
      if (response.status < 300 || response.status > 399 || !location) break;
      await response.body?.cancel();
      if (hop >= MAX_REDIRECTS) throw new Error('The report redirects too many times.');
      target = new URL(location, target);
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error(`The report answered HTTP ${response.status}.`);
    }
    const declared = Number(response.headers.get('content-length'));
    if (Number.isFinite(declared) && declared > MAX_BYTES) {
      await response.body?.cancel();
      throw new Error('The report page is too large.');
    }
    const html = await response.text();
    if (Buffer.byteLength(html) > MAX_BYTES) throw new Error('The report page is too large.');
    return html;
  };
}
