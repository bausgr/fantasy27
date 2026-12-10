// Fetch wrapper for the Express API: same origin, cookies, CSRF header, one silent refresh on 401.

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    /** Field errors from a 400 (`{ fields: { name: ['Enter a name.'] } }`). */
    readonly fields: Record<string, string[] | undefined> = {},
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

type Json = Record<string, unknown> | unknown[];
export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  body?: Json;
  query?: Record<string, string | number | boolean | undefined | null>;
}

const CSRF_COOKIE = 'csrf_token';
const AUTH_PATHS = ['/api/auth/login', '/api/auth/refresh', '/api/auth/logout'];

function readCookie(name: string): string | undefined {
  return document.cookie
    .split('; ')
    .find((part) => part.startsWith(`${name}=`))
    ?.slice(name.length + 1);
}

/** The server sets the CSRF cookie on every response; fetch one if the page was served without it. */
async function csrfToken(): Promise<string> {
  let token = readCookie(CSRF_COOKIE);
  if (!token) {
    await fetch(toUrl('/api/health'), { credentials: 'same-origin' });
    token = readCookie(CSRF_COOKIE);
  }
  return token ?? '';
}

function toUrl(path: string, query?: RequestOptions['query']): string {
  const url = new URL(path, window.location.origin);
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, String(value));
  }
  return url.toString();
}

let onUnauthorized: () => void = () => {};
/** Called once a session can't be refreshed (the router sends the user to the sign-in page). */
export function setUnauthorizedHandler(handler: () => void) {
  onUnauthorized = handler;
}

// One refresh at a time: the refresh token rotates, and a second concurrent refresh with the old token
// would look like token theft to the server (which then revokes every session).
let refreshing: Promise<boolean> | undefined;
function refreshSession(): Promise<boolean> {
  refreshing ??= send('/api/auth/refresh', { method: 'POST' })
    .then((res) => res.ok)
    .catch(() => false)
    .finally(() => {
      refreshing = undefined;
    });
  return refreshing;
}

async function send(path: string, options: RequestOptions): Promise<Response> {
  const method = options.method ?? 'GET';
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (method !== 'GET') headers['X-CSRF-Token'] = await csrfToken();
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  return fetch(toUrl(path, options.query), {
    method,
    headers,
    credentials: 'same-origin',
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
}

async function toError(res: Response): Promise<ApiError> {
  const data = (await res.json().catch(() => ({}))) as { error?: unknown; fields?: unknown };
  const message = typeof data.error === 'string' ? data.error : `Request failed (${res.status}).`;
  const fields = data.fields && typeof data.fields === 'object' ? (data.fields as Record<string, string[]>) : {};
  return new ApiError(res.status, message, fields);
}

/** Calls the API and returns the parsed JSON (undefined for 204). Throws ApiError on failure. */
export async function api<T>(path: string, options: RequestOptions = {}): Promise<T> {
  let res = await send(path, options);
  if (res.status === 401 && !AUTH_PATHS.includes(path)) {
    if (await refreshSession()) {
      res = await send(path, options);
    }
    if (res.status === 401) {
      onUnauthorized();
      throw await toError(res);
    }
  }
  if (!res.ok) throw await toError(res);
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}
