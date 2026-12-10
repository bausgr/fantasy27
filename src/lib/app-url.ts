/**
 * The public origin of the player app (Nuxt), used in email links and the Google redirect URI.
 * Development falls back to http://localhost:3000. Production needs an https:// URL without a trailing slash;
 * anything else throws at startup instead of sending broken links.
 */
export function baseUrl(env: NodeJS.ProcessEnv = process.env): string {
  const raw = env.BASE_URL?.trim();
  const production = env.NODE_ENV === 'production' || Boolean(env.VERCEL);
  if (!raw) {
    if (production) throw new Error('BASE_URL is not set. Use the https:// address of the site, without a trailing slash.');
    return 'http://localhost:3000';
  }
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error('BASE_URL is not a valid URL.');
  }
  if (raw.endsWith('/') || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('BASE_URL must be an origin like https://example.com (no path, no trailing slash).');
  }
  if (production && url.protocol !== 'https:') throw new Error('BASE_URL must start with https:// in production.');
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error('BASE_URL must be an http(s) URL.');
  return url.origin;
}

/** Host (with port) of BASE_URL, or null if it is unset or invalid. Used by the CSRF Origin check. */
export function baseUrlHost(env: NodeJS.ProcessEnv = process.env): string | null {
  try {
    return new URL(baseUrl(env)).host;
  } catch {
    return null;
  }
}
