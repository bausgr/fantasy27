import type { RequestHandler } from 'express';
import { redisCommand, redisUrl } from './redis.js';

/** Every cache key starts with this, so Fantasy27 keys never collide with the rate limiter's (rl:…). */
export const CACHE_PREFIX = 'f27:';

interface MemoryEntry {
  value: string;
  expiresAt: number;
}

const memory = new Map<string, MemoryEntry>();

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
 * Returns the cached value for `key`, or runs `load`, stores its result for `ttlSeconds` and returns it.
 * Values go through JSON (Dates come back as ISO strings), so `load` should return plain JSON data.
 * `keep` decides whether a result is stored (e.g. not a miss), or returns the TTL in seconds for that value
 * (e.g. a short one for a miss). A Redis failure never breaks the request: it is
 * logged and `load` runs.
 */
export async function cached<T>(key: string, ttlSeconds: number, load: () => Promise<T>, keep: (value: T) => boolean | number = () => true): Promise<T> {
  const store = backend();
  const fullKey = CACHE_PREFIX + key;
  try {
    const hit = await read(fullKey, store);
    if (hit !== null) return JSON.parse(hit) as T;
  } catch (err) {
    console.error('Cache read failed:', (err as Error).message);
  }
  const value = await load();
  const decision = keep(value);
  if (decision === false) return JSON.parse(JSON.stringify(value ?? null)) as T;
  try {
    await write(fullKey, JSON.stringify(value), typeof decision === 'number' ? decision : ttlSeconds, store);
  } catch (err) {
    console.error('Cache write failed:', (err as Error).message);
  }
  return JSON.parse(JSON.stringify(value)) as T;
}

/** Deletes every key that starts with `prefix` (after f27:). Failures are logged; the TTL limits staleness. */
export async function invalidate(prefix: string): Promise<void> {
  const store = backend();
  const pattern = CACHE_PREFIX + prefix;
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

/** Tests only: empties the in-memory cache. */
export function clearMemoryCache(): void {
  memory.clear();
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
