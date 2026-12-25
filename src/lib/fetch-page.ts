// Fetches a page of one outside site (the injury report, EuroLeague news). Each request has a timeout, a size limit, a
// generic user agent (no contact details) and goes only to https on the site's own host: redirects are followed by
// hand, at most MAX_REDIRECTS, and each target is checked before it is requested (a redirect elsewhere is refused
// without a request to it).

const TIMEOUT_MS = 20_000;
const MAX_BYTES = 3 * 1024 * 1024;
const MAX_REDIRECTS = 3;

export type FetchPage = (url: string) => Promise<string>;

/** A fetcher for pages on `host` (or its subdomains). `what` names the page in the errors: "The report …". */
export function createFetchPage(host: string, what: string, fetchImpl: typeof fetch = fetch): FetchPage {
  const checkHost = (url: URL) => {
    if (url.protocol !== 'https:' || (url.hostname !== host && !url.hostname.endsWith(`.${host}`))) {
      throw new Error(`${what} moved to another site (${url.hostname}).`);
    }
  };
  return async (url) => {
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
      if (hop >= MAX_REDIRECTS) throw new Error(`${what} redirects too many times.`);
      target = new URL(location, target);
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error(`${what} answered HTTP ${response.status}.`);
    }
    const declared = Number(response.headers.get('content-length'));
    if (Number.isFinite(declared) && declared > MAX_BYTES) {
      await response.body?.cancel();
      throw new Error(`${what} page is too large.`);
    }
    const html = await response.text();
    if (Buffer.byteLength(html) > MAX_BYTES) throw new Error(`${what} page is too large.`);
    return html;
  };
}
