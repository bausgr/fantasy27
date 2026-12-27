import type { RequestHandler } from 'express';
import { redisCommand, redisUrl } from './redis.js';

/** Every cache key starts with this, so Fantasy27 keys never collide with the rate limiter's (rl:…). */
export const CACHE_PREFIX = 'f27:';

interface MemoryEntry {
  value: string;
  expiresAt: number;
}

const memory = new Map<string, MemoryEntry>();

/**
 * In-process copy (L1) in front of Redis, so a warm request skips the Redis round trip. Another instance's write
 * reaches this one only through Redis, so L1 keeps a value at most a few seconds: 5 s for the settings and the game
 * state (statuses and lock times), 30 s for everything else. `invalidate` clears it at once on the instance that
 * wrote. Only for `cached()`: `kv` (drafts) always goes to the store.
 */
const l1 = new Map<string, MemoryEntry>();
export const L1_SHORT_SECONDS = 5;
export const L1_LONG_SECONDS = 30;
const L1_SWEEP_AT = 500;
export const L1_MAX_ENTRIES = 1000;
const SHORT_L1 = [`${CACHE_PREFIX}settings:`, `${CACHE_PREFIX}public:game-state`];

function l1Seconds(fullKey: string, ttlSeconds: number): number {
  const cap = SHORT_L1.some((p) => fullKey.startsWith(p)) ? L1_SHORT_SECONDS : L1_LONG_SECONDS;
  return Math.min(ttlSeconds, cap);
}

function l1Read(fullKey: string): string | null {
  const entry = l1.get(fullKey);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    l1.delete(fullKey);
    return null;
  }
  return entry.value;
}

function l1Write(fullKey: string, value: string, ttlSeconds: number): void {
  const seconds = l1Seconds(fullKey, ttlSeconds);
  if (seconds <= 0) return;
  const now = Date.now();
  // Expired entries go only when read again; sweep them now and then so rarely read keys don't pile up. Past the
  // hard cap the oldest writes go first (a Map keeps insertion order; a rewrite moves its key to the end).
  if (l1.size >= L1_SWEEP_AT) for (const [k, e] of l1) if (e.expiresAt <= now) l1.delete(k);
  l1.delete(fullKey);
  for (const k of l1.keys()) {
    if (l1.size < L1_MAX_ENTRIES) break;
    l1.delete(k);
  }
  l1.set(fullKey, { value, expiresAt: now + seconds * 1000 });
}

type Backend = { kind: 'redis'; url: string } | { kind: 'memory' } | { kind: 'none' };

/**
 * Redis when REDIS_URL is set. Without it: an in-process Map in development and tests.
 * In production without Redis (only possible with RATE_LIMIT_STORE=memory) nothing is cached, because a
 * per-instance cache would keep serving old values on other instances after a save.
 */
function backend(env: NodeJS.ProcessEnv = process.env): Backend {
  const url = redisUrl(env);
  if (url) return { kind: 'redis', url };
  if (env.NODE_ENV === 'production' || env.VERCEL) return { kind: 'none' };
  return { kind: 'memory' };
}

async function read(key: string, store: Backend): Promise<string | null> {
  if (store.kind === 'redis') return redisCommand<string | null>(store.url, ['GET', key]);
  if (store.kind === 'memory') {
    const entry = memory.get(key);
    if (!entry) return null;
    if (entry.expiresAt <= Date.now()) {
      memory.delete(key);
      return null;
    }
    return entry.value;
  }
  return null;
}

async function write(key: string, value: string, ttlSeconds: number, store: Backend): Promise<void> {
  if (store.kind === 'redis') await redisCommand(store.url, ['SET', key, value, 'EX', String(ttlSeconds)]);
  else if (store.kind === 'memory') memory.set(key, { value, expiresAt: Date.now() + ttlSeconds * 1000 });
}

/**
 * Reads and loads going on now, by full key: requests that miss at the same moment wait for one load instead of each
 * running their own (just after the 5 s settings copy expires, hundreds of requests can miss together).
 */
const inFlight = new Map<string, Promise<string>>();

/**
 * Returns the cached value for `key`, or runs `load`, stores its result for `ttlSeconds` and returns it.
 * Values go through JSON (Dates come back as ISO strings), so `load` should return plain JSON data; every caller
 * gets a copy of its own. `keep` decides whether a result is stored (e.g. not a miss), or returns the TTL in seconds
 * for that value (e.g. a short one for a miss). A Redis failure never breaks the request: it is logged and `load`
 * runs. Callers that miss together share one load, and its error if it fails.
 */
export async function cached<T>(key: string, ttlSeconds: number, load: () => Promise<T>, keep: (value: T) => boolean | number = () => true): Promise<T> {
  const store = backend();
  const fullKey = CACHE_PREFIX + key;
  if (store.kind === 'redis') {
    const local = l1Read(fullKey);
    if (local !== null) return JSON.parse(local) as T;
  }
  let running = inFlight.get(fullKey);
  if (!running) {
    // An invalidation while this runs removes it from the map: its result, perhaps read before the write, still
    // answers the requests that were waiting, but is not stored.
    const started: Promise<string> = readOrLoad(fullKey, ttlSeconds, store, load, keep, () => inFlight.get(fullKey) === started).finally(() => {
      if (inFlight.get(fullKey) === started) inFlight.delete(fullKey);
    });
    inFlight.set(fullKey, started);
    running = started;
  }
  return JSON.parse(await running) as T;
}

/** The value as JSON text: from the store, else from `load` (then stored, while `isCurrent`). */
async function readOrLoad<T>(
  fullKey: string,
  ttlSeconds: number,
  store: Backend,
  load: () => Promise<T>,
  keep: (value: T) => boolean | number,
  isCurrent: () => boolean,
): Promise<string> {
  const useL1 = store.kind === 'redis';
  try {
    const hit = await read(fullKey, store);
    if (hit !== null) {
      // The Redis key's remaining life isn't known here: the cap alone bounds how long L1 keeps it.
      if (useL1 && isCurrent()) l1Write(fullKey, hit, ttlSeconds);
      return hit;
    }
  } catch (err) {
    console.error('Cache read failed:', (err as Error).message);
  }
  const value = await load();
  const decision = keep(value);
  const json = JSON.stringify(value ?? null);
  if (decision === false || !isCurrent()) return json;
  const ttl = typeof decision === 'number' ? decision : ttlSeconds;
  if (useL1) l1Write(fullKey, json, ttl);
  try {
    await write(fullKey, json, ttl, store);
  } catch (err) {
    console.error('Cache write failed:', (err as Error).message);
  }
  return json;
}

interface SharedEntry {
  value: Promise<unknown>;
  /** Infinity while it loads, so callers that arrive then wait for it. */
  expiresAt: number;
}

const sharedValues = new Map<string, SharedEntry>();
export const SHARED_SECONDS = 5;

/**
 * One copy of `load`'s result for every request of this instance, for at most 5 seconds: no store, no JSON, the same
 * objects for everyone, so callers must not change them. For small sets of rows that almost every request reads (the
 * season's players, the current Round), with few keys. `invalidate` drops it at once on the instance that wrote; the
 * others follow within the 5 seconds, so what must be exact (a save's prices, the lock) is read again there. A load
 * that fails is forgotten.
 */
export async function shared<T>(key: string, load: () => Promise<T>): Promise<T> {
  const fullKey = CACHE_PREFIX + key;
  const known = sharedValues.get(fullKey);
  if (known && known.expiresAt > Date.now()) return known.value as Promise<T>;
  const value = load();
  const entry: SharedEntry = { value, expiresAt: Infinity };
  sharedValues.set(fullKey, entry);
  try {
    const loaded = await value;
    entry.expiresAt = Date.now() + SHARED_SECONDS * 1000;
    return loaded;
  } catch (err) {
    if (sharedValues.get(fullKey) === entry) sharedValues.delete(fullKey);
    throw err;
  }
}

/** Deletes every key that starts with `prefix` (after f27:). Failures are logged; the TTL limits staleness. */
export async function invalidate(prefix: string): Promise<void> {
  const store = backend();
  const pattern = CACHE_PREFIX + prefix;
  for (const copies of [l1, sharedValues, inFlight]) for (const key of copies.keys()) if (key.startsWith(pattern)) copies.delete(key);
  if (store.kind === 'memory') {
    for (const key of memory.keys()) if (key.startsWith(pattern)) memory.delete(key);
    return;
  }
  if (store.kind !== 'redis') return;
  try {
    let cursor = '0';
    do {
      const [next, keys] = await redisCommand<[string, string[]]>(store.url, [
        'SCAN',
        cursor,
        'MATCH',
        `${pattern.replace(/[*?[\]\\]/g, '\\$&')}*`,
        'COUNT',
        '100',
      ]);
      if (keys.length > 0) await redisCommand(store.url, ['DEL', ...keys]);
      cursor = next;
    } while (cursor !== '0');
  } catch (err) {
    console.error('Cache invalidation failed:', (err as Error).message);
  }
}

/**
 * Plain key-value access on the same store (Redis, memory in development and tests, nothing in production
 * without Redis), for data that is not a cache, e.g. team drafts. Keys get the f27: prefix. Errors are thrown:
 * the caller decides whether a failure matters.
 */
export const kv = {
  /** Whether values are kept at all (false in production without Redis). */
  enabled: () => backend().kind !== 'none',
  get: (key: string) => read(CACHE_PREFIX + key, backend()),
  set: (key: string, value: string, ttlSeconds: number) => write(CACHE_PREFIX + key, value, ttlSeconds, backend()),
  async delete(key: string): Promise<void> {
    const store = backend();
    if (store.kind === 'redis') await redisCommand(store.url, ['DEL', CACHE_PREFIX + key]);
    else if (store.kind === 'memory') memory.delete(CACHE_PREFIX + key);
  },
};

/** Tests only: empties the in-memory cache, the L1 copy and the shared values. */
export function clearMemoryCache(): void {
  memory.clear();
  l1.clear();
  sharedValues.clear();
  inFlight.clear();
}

/**
 * Router middleware: once a successful write (any method but GET/HEAD) has been answered, drops the cached keys
 * under `prefix`, e.g. the player app's `public:` data after a news item or a Turn is saved.
 */
export function invalidateOnWrite(prefix: string): RequestHandler {
  return (req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.on('finish', () => {
        if (res.statusCode < 400) void invalidate(prefix);
      });
    }
    next();
  };
}
