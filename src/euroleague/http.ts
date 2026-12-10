export interface HttpClientOptions {
  baseUrl: string;
  /** Minimum pause between the start of two requests. */
  delayMs: number;
  /** Retries after the first attempt for 429, 5xx and network errors. */
  maxRetries?: number;
  timeoutMs?: number;
  /** Largest response body accepted, in bytes. */
  maxBodyBytes?: number;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

export interface HttpClient {
  /** Parsed JSON, or null when the API answers 204 / an empty body. */
  getJson(path: string): Promise<unknown>;
  /** Response text, or null when the API answers 204 / an empty body. */
  getText(path: string): Promise<string | null>;
  readonly requestCount: number;
}

export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly url: string,
  ) {
    super(`HTTP ${status} for ${url}`);
    this.name = 'HttpError';
  }
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function isRetryableStatus(status: number): boolean {
  return status === 429 || status >= 500;
}

/** Retry-After as seconds or HTTP date; returns milliseconds or undefined. */
export function parseRetryAfter(value: string | null, now: number): number | undefined {
  if (!value) return undefined;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1000;
  const date = Date.parse(value);
  if (Number.isNaN(date)) return undefined;
  return Math.max(0, date - now);
}

export function createHttpClient(options: HttpClientOptions): HttpClient {
  const {
    baseUrl,
    delayMs,
    maxRetries = 3,
    timeoutMs = 30_000,
    maxBodyBytes = 10 * 1024 * 1024,
    fetchImpl = fetch,
    sleep = defaultSleep,
    now = Date.now,
  } = options;
  const maxBackoffMs = 60_000;
  let lastRequestAt: number | undefined;
  let requestCount = 0;

  async function throttle(): Promise<void> {
    if (lastRequestAt !== undefined) {
      const wait = lastRequestAt + delayMs - now();
      if (wait > 0) await sleep(wait);
    }
    lastRequestAt = now();
  }

  async function request(path: string, accept: string): Promise<string | null> {
    const url = new URL(path, baseUrl).toString();
    for (let attempt = 0; ; attempt++) {
      await throttle();
      requestCount++;
      let response: Response;
      try {
        response = await fetchImpl(url, {
          headers: { Accept: accept, 'User-Agent': 'fantasy27-sync/0.1' },
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (error) {
        if (attempt >= maxRetries) throw error;
        await sleep(Math.min(maxBackoffMs, delayMs * 2 ** (attempt + 1)));
        continue;
      }

      if (response.status === 204) return null;
      if (response.ok) {
        const declared = Number(response.headers.get('content-length'));
        if (Number.isFinite(declared) && declared > maxBodyBytes) {
          await response.body?.cancel();
          throw new Error(`Response too large (${declared} bytes) for ${url}`);
        }
        const text = await response.text();
        if (Buffer.byteLength(text) > maxBodyBytes) throw new Error(`Response too large for ${url}`);
        return text.trim() === '' ? null : text;
      }
      if (isRetryableStatus(response.status) && attempt < maxRetries) {
        const retryAfter = parseRetryAfter(response.headers.get('retry-after'), now());
        const backoff = Math.max(1000, delayMs) * 2 ** (attempt + 1);
        await sleep(Math.min(maxBackoffMs, retryAfter ?? backoff));
        continue;
      }
      throw new HttpError(response.status, url);
    }
  }

  return {
    async getJson(path) {
      const text = await request(path, 'application/json');
      if (text === null) return null;
      try {
        return JSON.parse(text) as unknown;
      } catch {
        throw new Error(`Invalid JSON from ${new URL(path, baseUrl).toString()}`);
      }
    },
    getText(path) {
      return request(path, 'application/xml, text/xml');
    },
    get requestCount() {
      return requestCount;
    },
  };
}
