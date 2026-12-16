// Cache (memory backend, "no cache" in production without Redis, the in-process L1 in front of Redis) and typed
// errors. Redis is a fake: redisCommand answers GET/SET/DEL/SCAN from a Map and records every command.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { cached, clearMemoryCache, invalidate, kv, L1_LONG_SECONDS, L1_MAX_ENTRIES, L1_SHORT_SECONDS } from '../src/lib/cache.js';

const fake = vi.hoisted(() => ({ store: new Map<string, string>(), calls: [] as string[][] }));
vi.mock('../src/lib/redis.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/lib/redis.js')>()),
  redisCommand: vi.fn(async (_url: string, args: string[]) => {
    fake.calls.push(args);
    const [cmd, ...rest] = args;
    if (cmd === 'GET') return fake.store.get(rest[0]!) ?? null;
    if (cmd === 'SET') return fake.store.set(rest[0]!, rest[1]!) && 'OK';
    if (cmd === 'DEL') return rest.filter((k) => fake.store.delete(k)).length;
    if (cmd === 'SCAN') {
      const prefix = rest[2]!.slice(0, -1).replace(/\\(.)/g, '$1');
      return ['0', [...fake.store.keys()].filter((k) => k.startsWith(prefix))];
    }
    throw new Error(`unexpected command ${cmd}`);
  }),
}));
import { AppError, Conflict, NotFound, parseOrThrow, Validation } from '../src/lib/errors.js';

describe('cache', () => {
  beforeEach(() => {
    vi.stubEnv('REDIS_URL', '');
    vi.stubEnv('KV_URL', '');
    vi.stubEnv('VERCEL', '');
    vi.stubEnv('NODE_ENV', 'test');
    clearMemoryCache();
  });
  afterEach(() => vi.unstubAllEnvs());

  it('loads once and serves the stored value (through JSON) until invalidated', async () => {
    const load = vi.fn(async () => ({ at: new Date('2026-12-10T10:00:00Z'), n: 1 }));
    expect(await cached('settings:E', 60, load)).toEqual({ at: '2026-12-10T10:00:00.000Z', n: 1 });
    expect(await cached('settings:E', 60, load)).toEqual({ at: '2026-12-10T10:00:00.000Z', n: 1 });
    expect(load).toHaveBeenCalledOnce();

    await invalidate('other:');
    await cached('settings:E', 60, load);
    expect(load).toHaveBeenCalledOnce();

    await invalidate('settings:');
    await cached('settings:E', 60, load);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('expires entries after the TTL', async () => {
    vi.useFakeTimers();
    try {
      const load = vi.fn(async () => 1);
      await cached('k', 1, load);
      vi.advanceTimersByTime(1001);
      await cached('k', 1, load);
      expect(load).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('caches nothing in production without Redis', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    const load = vi.fn(async () => 1);
    await cached('k', 60, load);
    await cached('k', 60, load);
    expect(load).toHaveBeenCalledTimes(2);
  });
});

describe('cache: in-process L1 in front of Redis', () => {
  const gets = () => fake.calls.filter(([cmd]) => cmd === 'GET').length;

  beforeEach(() => {
    vi.stubEnv('REDIS_URL', 'redis://fake');
    vi.stubEnv('KV_URL', '');
    clearMemoryCache();
    fake.store.clear();
    fake.calls.length = 0;
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it('serves a warm value from L1 without asking Redis', async () => {
    const load = vi.fn(async () => ({ n: 1 }));
    expect(await cached('market:E:E2026', 60, load)).toEqual({ n: 1 });
    expect(fake.store.has('f27:market:E:E2026')).toBe(true); // still written to Redis for the other instances
    const before = fake.calls.length;
    expect(await cached('market:E:E2026', 60, load)).toEqual({ n: 1 });
    expect(fake.calls.length).toBe(before);
    expect(load).toHaveBeenCalledOnce();
  });

  it('keeps settings and the game state 5 s, everything else 30 s, then reads Redis again', async () => {
    vi.useFakeTimers();
    const load = vi.fn(async () => 1);
    for (const key of ['settings:E', 'public:game-state', 'market:E:E2026']) await cached(key, 600, load);
    const base = gets();

    vi.advanceTimersByTime(L1_SHORT_SECONDS * 1000 - 100);
    for (const key of ['settings:E', 'public:game-state', 'market:E:E2026']) await cached(key, 600, load);
    expect(gets()).toBe(base);

    vi.advanceTimersByTime(200); // past 5 s: settings and game state go back to Redis, the market doesn't
    for (const key of ['settings:E', 'public:game-state', 'market:E:E2026']) await cached(key, 600, load);
    expect(gets()).toBe(base + 2);

    vi.advanceTimersByTime((L1_LONG_SECONDS - L1_SHORT_SECONDS) * 1000);
    await cached('market:E:E2026', 600, load);
    expect(gets()).toBe(base + 3);
    expect(load).toHaveBeenCalledTimes(3); // Redis still had every value
  });

  it('never keeps a value in L1 longer than its own TTL', async () => {
    vi.useFakeTimers();
    const load = vi.fn(async () => 1);
    await cached('market:card:E2026:bad', 2, load);
    vi.advanceTimersByTime(2100);
    const base = gets();
    await cached('market:card:E2026:bad', 2, load);
    expect(gets()).toBe(base + 1);
  });

  it('keeps a value another instance wrote to Redis in L1 after the first read', async () => {
    fake.store.set('f27:market:E:E2026', JSON.stringify({ n: 5 }));
    const load = vi.fn(async () => ({ n: 1 }));
    expect(await cached('market:E:E2026', 60, load)).toEqual({ n: 5 });
    const base = gets();
    expect(await cached('market:E:E2026', 60, load)).toEqual({ n: 5 });
    expect(gets()).toBe(base);
    expect(load).not.toHaveBeenCalled();
  });

  it('bounds L1 by a TTL kept for one value (e.g. a short one for a miss)', async () => {
    vi.useFakeTimers();
    const load = vi.fn(async () => null);
    await cached('market:card:E2026:nobody', 600, load, () => 2);
    vi.advanceTimersByTime(2100);
    const base = gets();
    await cached('market:card:E2026:nobody', 600, load, () => 2);
    expect(gets()).toBe(base + 1);
  });

  it('drops the oldest entries past its size cap', async () => {
    const load = vi.fn(async () => 1);
    for (let i = 0; i <= L1_MAX_ENTRIES; i++) await cached(`rank:season:latest:${i}`, 60, load);
    const base = gets();
    await cached(`rank:season:latest:${L1_MAX_ENTRIES}`, 60, load); // the newest is still there
    expect(gets()).toBe(base);
    await cached('rank:season:latest:0', 60, load); // the oldest went: back to Redis
    expect(gets()).toBe(base + 1);
  });

  it('invalidate clears L1 on this instance at once', async () => {
    let n = 0;
    const load = vi.fn(async () => ++n);
    expect(await cached('public:home', 60, load)).toBe(1);
    await invalidate('public:');
    expect(await cached('public:home', 60, load)).toBe(2);
  });

  it('never puts drafts (kv) in L1', async () => {
    await kv.set('draft:ut:1', '{"a":1}', 60);
    await kv.get('draft:ut:1');
    await kv.get('draft:ut:1');
    expect(gets()).toBe(2);
  });
});

describe('errors', () => {
  it('carries a status and a client-safe body', () => {
    expect(new NotFound().status).toBe(404);
    expect(new Conflict('Busy.').body()).toEqual({ error: 'Busy.' });
    expect(new Validation({ name: ['Required.'] }).body()).toEqual({ error: 'Please check the form.', fields: { name: ['Required.'] } });
    expect(new NotFound()).toBeInstanceOf(AppError);
  });

  it('parseOrThrow returns parsed data or throws a 400 with field errors', () => {
    const schema = z.object({ budget: z.coerce.number().min(1) });
    expect(parseOrThrow(schema, { budget: '100' })).toEqual({ budget: 100 });
    const err = (() => {
      try {
        parseOrThrow(schema, { budget: 0 });
      } catch (e) {
        return e;
      }
    })();
    expect(err).toBeInstanceOf(Validation);
    expect((err as Validation).status).toBe(400);
    expect((err as Validation).fields?.budget).toHaveLength(1);
  });
});
