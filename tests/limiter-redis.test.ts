// The rate limiters when Redis stalls: general routes count in memory, the limits that guard accounts refuse.
// Redis is a fake that answers, or never does (the real 2 s timeout then applies). No network, no database.
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import express, { type Express } from 'express';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { stubFrontend } from './helpers.js';

const redis = { stalled: true, hits: new Map<string, number>() };
vi.mock('../src/lib/redis.js', async (original) => {
  const real = await original<typeof import('../src/lib/redis.js')>();
  return {
    ...real,
    redisCommand: async (_url: string, args: string[]) => {
      if (redis.stalled) return real.withTimeout(new Promise(() => {}));
      if (args[0] === 'SCRIPT') return 'sha';
      const key = args[3]!; // EVALSHA sha 1 key windowMs
      redis.hits.set(key, (redis.hits.get(key) ?? 0) + 1);
      return [redis.hits.get(key), 60_000];
    },
  };
});

// Read when the app is imported; nothing connects.
process.env.JWT_SECRET ??= 'test-secret-for-vitest-only-0123456789abcdef';
process.env.DATABASE_URL ??= 'postgresql://unused:unused@127.0.0.1:1/unused';
const { createApp } = await import('../src/create-app.js');
const { createLimiter } = await import('../src/lib/security.js');

async function listen(app: Express): Promise<{ s: Server; url: string }> {
  const s = app.listen(0);
  await new Promise((resolve) => s.once('listening', resolve));
  return { s, url: `http://127.0.0.1:${(s.address() as AddressInfo).port}` };
}
const stop = (s: Server) => new Promise<void>((resolve) => s.close(() => resolve()));

// The stalled commands take their real 2 s to give up, twice for a strict limit (command, then script reload).
describe('rate limits while Redis stalls', { timeout: 15_000 }, () => {
  beforeEach(() => {
    vi.stubEnv('REDIS_URL', 'redis://127.0.0.1:1');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    redis.stalled = true;
    redis.hits.clear();
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('answers general routes and the refresh, and still refuses sign-in', async () => {
    const { s, url } = await listen(createApp({ frontend: stubFrontend }));
    const token = 'a'.repeat(43);
    const post = (path: string) =>
      fetch(url + path, { method: 'POST', headers: { 'Content-Type': 'application/json', cookie: `csrf_token=${token}`, 'X-CSRF-Token': token }, body: '{}' });
    try {
      const [health, refresh, login] = await Promise.all([fetch(`${url}/api/health`), post('/api/auth/refresh'), post('/api/auth/login')]);
      expect(health.status).toBe(200);
      expect(refresh.status).toBe(401); // the route's own answer without a refresh cookie
      expect(login.status).toBe(500);
    } finally {
      await stop(s);
    }
  });

  it('keeps the limit in memory, then counts in Redis again once it answers', async () => {
    const app = express();
    app.get('/', createLimiter({ name: 'general', windowMs: 60_000, limit: 2, memoryFallback: true }), (_req, res) => void res.json({}));
    const { s, url } = await listen(app);
    const status = async () => (await fetch(url)).status;
    try {
      expect([await status(), await status(), await status()]).toEqual([200, 200, 429]);
      redis.stalled = false;
      // Redis also gets the hits that had stalled, so its count is complete and the limit still holds.
      expect(await status()).toBe(429);
      await vi.waitFor(() => expect([...redis.hits.values()]).toEqual([4]), { timeout: 8000 });
      // From here Redis decides, not the full counter in memory.
      redis.hits.clear();
      expect(await status()).toBe(200);
      expect([...redis.hits.keys()].every((key) => key.startsWith('rl:general:'))).toBe(true);
      expect(redis.hits.size).toBe(1);
    } finally {
      await stop(s);
    }
  });
});
