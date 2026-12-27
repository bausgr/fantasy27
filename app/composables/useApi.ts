// The player app's one way to call the Express API (proxied by Nuxt, same origin): cookies, the CSRF header and
// one shared silent refresh on 401. Browser only: pages call it from event handlers and onMounted.

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    /** Field errors from a 400 (`{ fields: { email: ['Enter an email…'] } }`). */
    readonly fields: Record<string, string[] | undefined> = {},
    /** Machine-readable reason from `{ code }`, for errors a page must tell apart. No route sends one today. */
    readonly code?: string,
    /** Team rule errors from a 400 (`{ rules: [{ code, message }] }`). */
    readonly rules: { code: string; message: string }[] = [],
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

type Json = Record<string, unknown> | unknown[];
export interface ApiOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  body?: Json;
}

const CSRF_COOKIE = 'csrf_token';
/** Answers of these are final: a 401 means wrong credentials or no session, not an expired access token. */
const NO_REFRESH = ['/api/auth/login', '/api/auth/refresh', '/api/auth/logout'];

function readCookie(name: string): string | undefined {
  return document.cookie
    .split('; ')
    .find((part) => part.startsWith(`${name}=`))
    ?.slice(name.length + 1);
}

/** Express sets the CSRF cookie on its responses; pages rendered by Nuxt don't carry it, so fetch one first.
 * One fetch for every caller: each cookie-less request gets a token of its own from the server. */
let priming: Promise<unknown> | undefined;
async function csrfToken(): Promise<string> {
  if (!readCookie(CSRF_COOKIE)) {
    priming ??= fetch(absolute('/api/health'), { credentials: 'same-origin' }).finally(() => {
      priming = undefined;
    });
    await priming;
  }
  return readCookie(CSRF_COOKIE) ?? '';
}

/** Same origin, spelled out (fetch outside a browser page, e.g. in tests, needs an absolute URL). */
const absolute = (path: string) => new URL(path, window.location.origin).toString();

let onUnauthorized: () => void = () => {};
/** Called once a session can't be refreshed (set by the session plugin). */
export function setUnauthorizedHandler(handler: () => void) {
  onUnauthorized = handler;
}

const GET_RETRY_MS = 300;
/** A GET that fails on the server's side (5xx) or on the way is sent once more after a moment: reading twice is safe. */
async function fetchGet(path: string, headers: Record<string, string>): Promise<Response> {
  const attempt = () => fetch(absolute(path), { headers, credentials: 'same-origin' });
  const first = await attempt().catch(() => null);
  if (first && first.status < 500) return first;
  await new Promise((resolve) => setTimeout(resolve, GET_RETRY_MS));
  return attempt();
}

async function send(path: string, options: ApiOptions, retried = false): Promise<Response> {
  const method = options.method ?? 'GET';
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (method === 'GET') return fetchGet(path, headers);
  const token = await csrfToken();
  headers['X-CSRF-Token'] = token;
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(absolute(path), {
    method,
    headers,
    credentials: 'same-origin',
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  // On a first visit, requests still in flight without a cookie each bring back a token of their own, and a later
  // one can replace the cookie this request read its header from: the server then refuses it (403) before the route
  // runs. Once, and only when the cookie changed meanwhile, send it again with the current token.
  if (res.status === 403 && !retried && readCookie(CSRF_COOKIE) !== token) return send(path, options, true);
  return res;
}

// One refresh at a time: the refresh token rotates, and a second concurrent refresh with the old token
// would look like token theft to the server (which then ends every session).
// Answers the status (0: not reached): only a 401 says that the session is over.
let refreshing: Promise<number> | undefined;
function refreshSession(): Promise<number> {
  refreshing ??= send('/api/auth/refresh', { method: 'POST' })
    .then((res) => res.status)
    .catch(() => 0)
    .finally(() => {
      refreshing = undefined;
    });
  return refreshing;
}

async function toError(res: Response): Promise<ApiError> {
  const data = (await res.json().catch(() => ({}))) as { error?: unknown; fields?: unknown; code?: unknown; rules?: unknown };
  const message = typeof data.error === 'string' ? data.error : `Something went wrong (${res.status}). Try again.`;
  const fields = data.fields && typeof data.fields === 'object' ? (data.fields as Record<string, string[]>) : {};
  const rules = Array.isArray(data.rules) ? (data.rules as { code: string; message: string }[]) : [];
  return new ApiError(res.status, message, fields, typeof data.code === 'string' ? data.code : undefined, rules);
}

const unreachable = () => new ApiError(0, 'Could not reach the server. Check your connection and try again.');

/** Calls the API and returns the parsed JSON (undefined for 204). Throws ApiError on failure. */
export async function apiRequest<T>(path: string, options: ApiOptions = {}): Promise<T> {
  let res: Response;
  try {
    res = await send(path, options);
    if (res.status === 401 && !NO_REFRESH.includes(path)) {
      const refreshed = await refreshSession();
      if (refreshed >= 200 && refreshed < 300) res = await send(path, options);
      // The refresh itself failed (server error, no connection): the session may still be fine, so nobody is signed out.
      else if (refreshed !== 401) throw refreshed === 0 ? unreachable() : new ApiError(refreshed, 'Something went wrong. Please try again.');
      if (res.status === 401) {
        onUnauthorized();
        throw await toError(res);
      }
    }
  } catch (err) {
    if (err instanceof ApiError) throw err;
    throw unreachable();
  }
  if (!res.ok) throw await toError(res);
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

export function useApi() {
  return apiRequest;
}

/**
 * GET of a public resource the caller keeps in memory, revalidated by ETag: sends If-None-Match when the caller holds
 * a copy and returns null on 304 (that copy is current). No session refresh: public routes never answer 401.
 */
export async function apiRevalidate<T>(path: string, etag: string | null): Promise<{ data: T; etag: string | null } | null> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (etag) headers['If-None-Match'] = etag;
  let res: Response;
  try {
    res = await fetchGet(path, headers);
  } catch {
    throw unreachable();
  }
  if (res.status === 304) return null;
  if (!res.ok) throw await toError(res);
  return { data: (await res.json()) as T, etag: res.headers.get('ETag') };
}
