// Cache (memory backend and "no cache" in production without Redis) and typed errors.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { cached, clearMemoryCache, invalidate } from '../src/lib/cache.js';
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
