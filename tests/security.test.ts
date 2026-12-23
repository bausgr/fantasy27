// Security middleware tests: headers, CSRF and rate limiting. None of them reach the database.
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { stubFrontend } from './helpers.js';

let server: Server;
let base: string;

async function start() {
  process.env.JWT_SECRET ??= 'test-secret-for-vitest-only-0123456789abcdef';
  process.env.DATABASE_URL ??= 'postgresql://unused:unused@127.0.0.1:1/unused';
  const { createApp } = await import('../src/create-app.js');
  const s = createApp({ frontend: stubFrontend }).listen(0);
  await new Promise((resolve) => s.once('listening', resolve));
  return { s, url: `http://127.0.0.1:${(s.address() as AddressInfo).port}` };
}

const stop = (s: Server) => new Promise<void>((resolve) => s.close(() => resolve()));

beforeAll(async () => {
  ({ s: server, url: base } = await start());
});

afterAll(() => stop(server));

// Tokens must look like the ones the server issues: 43 base64url characters.
const TOKEN = 'a'.repeat(43);
const valid = { cookie: `csrf_token=${TOKEN}`, 'X-CSRF-Token': TOKEN };

const send = (url: string, method: string, headers: Record<string, string> = {}) =>
  fetch(url, { method, headers: { 'Content-Type': 'application/json', ...headers }, body: '{}' });
const post = (path: string, headers: Record<string, string> = {}) => send(base + path, 'POST', headers);

describe('security headers', () => {
  it('sends helmet headers and a CSP on pages and API', async () => {
    for (const path of ['/', '/players/009846', '/api/health']) {
      const res = await fetch(base + path);
      expect(res.headers.get('content-security-policy')).toContain("default-src 'self'");
      expect(res.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
      expect(res.headers.get('x-content-type-options')).toBe('nosniff');
      expect(res.headers.get('x-powered-by')).toBeNull();
    }
  });

  it('marks API responses no-store but not static pages', async () => {
    expect((await fetch(`${base}/api/health`)).headers.get('cache-control')).toBe('no-store');
    expect((await fetch(`${base}/api/nope`)).headers.get('cache-control')).toBe('no-store');
    expect((await fetch(`${base}/`)).headers.get('cache-control')).not.toBe('no-store');
  });
});

describe('csrf', () => {
  it('sets a csrf_token cookie on first visit', async () => {
    const res = await fetch(`${base}/`);
    expect(res.headers.get('set-cookie')).toMatch(/csrf_token=[A-Za-z0-9_-]{43}/);
  });

  it('replaces a planted cookie that is not in the issued format', async () => {
    const res = await fetch(`${base}/`, { headers: { cookie: 'csrf_token=planted' } });
    expect(res.headers.get('set-cookie')).toMatch(/csrf_token=[A-Za-z0-9_-]{43}/);
    // A planted value plus a matching header must not pass.
    const post403 = await post('/api/auth/login', { cookie: 'csrf_token=planted', 'X-CSRF-Token': 'planted' });
    expect(post403.status).toBe(403);
  });

  it('keeps a valid cookie instead of reissuing it', async () => {
    const res = await fetch(`${base}/`, { headers: { cookie: `csrf_token=${TOKEN}` } });
    expect(res.headers.get('set-cookie')).toBeNull();
  });

  it('rejects state-changing requests without a token', async () => {
    expect((await post('/api/auth/login')).status).toBe(403);
    expect((await post('/api/users')).status).toBe(403);
  });

  it.each(['POST', 'PUT', 'PATCH', 'DELETE'])('rejects %s without a token', async (method) => {
    expect((await send(`${base}/api/users/1`, method)).status).toBe(403);
  });

  it.each(['POST', 'PUT', 'PATCH', 'DELETE'])('%s with a valid token passes the CSRF check', async (method) => {
    // 401 (not signed in) or 404/405-style routing results prove the CSRF layer let it through.
    expect((await send(`${base}/api/users/1`, method, valid)).status).not.toBe(403);
  });

  it('rejects a header that does not match the cookie', async () => {
    const res = await post('/api/auth/login', { cookie: `csrf_token=${TOKEN}`, 'X-CSRF-Token': 'b'.repeat(43) });
    expect(res.status).toBe(403);
  });

  it('rejects a header of a different length than the cookie', async () => {
    const res = await post('/api/auth/login', { cookie: `csrf_token=${TOKEN}`, 'X-CSRF-Token': 'a'.repeat(10) });
    expect(res.status).toBe(403);
  });

  it('rejects a cross-site Origin even with a valid token', async () => {
    const res = await post('/api/auth/login', { ...valid, Origin: 'https://evil.example' });
    expect(res.status).toBe(403);
  });

  it('rejects Origin: null even with a valid token', async () => {
    expect((await post('/api/auth/login', { ...valid, Origin: 'null' })).status).toBe(403);
  });

  it.each(['cross-site', 'same-site'])('rejects Sec-Fetch-Site: %s even with a valid token', async (site) => {
    expect((await post('/api/auth/login', { ...valid, 'Sec-Fetch-Site': site })).status).toBe(403);
  });

  it('lets a valid token and same-origin Origin through to validation', async () => {
    const res = await post('/api/auth/login', { ...valid, Origin: base, 'Sec-Fetch-Site': 'same-origin' });
    expect(res.status).toBe(400); // reaches the route; empty body fails Zod
  });

  it('accepts the public origin (BASE_URL) behind the Nuxt proxy, where Host is Express’s own address', async () => {
    // BASE_URL is unset in tests, so the public origin is the development default.
    // Logout: no login rate limit to run into, and it answers 204 once past the CSRF check.
    const res = await post('/api/auth/logout', { ...valid, Origin: 'http://localhost:3000', 'Sec-Fetch-Site': 'same-origin' });
    expect(res.status).toBe(204);
    expect((await post('/api/auth/logout', { ...valid, Origin: 'http://localhost:3001' })).status).toBe(403);
  });

  it('does not require a token for GET', async () => {
    expect((await fetch(`${base}/api/health`)).status).toBe(200);
  });
});

describe('rate limiting', () => {
  // Each test uses its own app instance: limiters count every request, including earlier tests'.
  async function withApp(fn: (url: string) => Promise<void>) {
    const { s, url } = await start();
    try {
      await fn(url);
    } finally {
      await stop(s);
    }
  }

  it('throttles sign-in attempts with a JSON 429', () =>
    withApp(async (url) => {
      const attempt = () => send(`${url}/api/auth/login`, 'POST', valid);
      const statuses: number[] = [];
      for (let i = 0; i < 12; i++) statuses.push((await attempt()).status);
      expect(statuses.slice(0, 10).every((s) => s === 400)).toBe(true);
      expect(statuses.slice(10)).toEqual([429, 429]);
      expect(await (await attempt()).json()).toHaveProperty('error');
    }));

  it('throttles refresh after 120 requests a minute (players behind one shared IP)', () =>
    withApp(async (url) => {
      const statuses: number[] = [];
      for (let i = 0; i < 122; i++) statuses.push((await send(`${url}/api/auth/refresh`, 'POST', valid)).status);
      expect(statuses.slice(0, 120).every((s) => s === 401)).toBe(true);
      expect(statuses.slice(120)).toEqual([429, 429]);
    }));

  it('throttles the whole API after 300 requests a minute, even for 404s', () =>
    withApp(async (url) => {
      let last = 0;
      for (let i = 0; i < 301; i++) last = (await fetch(`${url}/api/health`)).status;
      expect(last).toBe(429);
    }));

  it('throttles the public market and player cards after 60 requests a minute (one counter)', () =>
    withApp(async (url) => {
      const statuses: number[] = [];
      // Bad codes answer 404 before any database read; the market shares the counter.
      for (let i = 0; i < 60; i++) statuses.push((await fetch(`${url}/api/public/players/bad-${i}/card`)).status);
      expect(statuses.every((s) => s === 404)).toBe(true);
      expect((await fetch(`${url}/api/public/market`)).status).toBe(429);
    }));

  it('throttles Stats, Standings and Schedule after 60 requests a minute (one counter)', () =>
    withApp(async (url) => {
      const statuses: number[] = [];
      // An unknown path under /api/public/stats answers 404 without a database read, and still counts.
      for (let i = 0; i < 60; i++) statuses.push((await fetch(`${url}/api/public/stats/nope-${i}`)).status);
      expect(statuses.every((s) => s === 404)).toBe(true);
      expect((await fetch(`${url}/api/public/standings`)).status).toBe(429);
      expect((await fetch(`${url}/api/public/schedule`)).status).toBe(429);
    }));

  it('counts routes with a limiter of their own only there, not against the whole API', () =>
    withApp(async (url) => {
      // 60 cards and 120 drafts stay under their own limits; counted twice they would bring the next 121
      // requests past the API's 300.
      for (let i = 0; i < 60; i++) await fetch(`${url}/api/public/players/bad-${i}/card`);
      for (let i = 0; i < 120; i++) await send(`${url}/api/userteams/1/draft`, 'PUT', valid);
      let last = 0;
      for (let i = 0; i < 121; i++) last = (await fetch(`${url}/api/health`)).status;
      expect(last).toBe(200);
    }));

  it('throttles team drafts and saves after 120 requests a minute (one counter)', () =>
    withApp(async (url) => {
      const statuses: number[] = [];
      for (let i = 0; i < 120; i++) statuses.push((await send(`${url}/api/userteams/${(i % 3) + 1}/draft`, 'PUT', valid)).status);
      expect(statuses.every((s) => s === 401)).toBe(true);
      expect((await send(`${url}/api/userteams/1/save`, 'POST', valid)).status).toBe(429);
      expect((await send(`${url}/api/userteams`, 'POST', valid)).status).toBe(401); // other team routes keep their own limits
    }));

  it('counts malformed bodies, which are rejected before the route', () =>
    withApp(async (url) => {
      const bad = () =>
        fetch(`${url}/api/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...valid },
          body: '{not json',
        });
      const statuses: number[] = [];
      for (let i = 0; i < 11; i++) statuses.push((await bad()).status);
      expect(statuses[10]).toBe(429);
    }));
});

describe('rate-limit store', () => {
  it('uses REDIS_URL, falling back to KV_URL', async () => {
    const { redisUrl } = await import('../src/lib/security.js');
    expect(redisUrl({ REDIS_URL: 'rediss://a', KV_URL: 'rediss://b' })).toBe('rediss://a');
    expect(redisUrl({ KV_URL: 'rediss://b' })).toBe('rediss://b');
    expect(redisUrl({ REDIS_URL: '' })).toBeUndefined();
  });

  it('keeps the in-memory store without Redis outside production', async () => {
    const { limiterStore } = await import('../src/lib/security.js');
    expect(limiterStore('api', { NODE_ENV: 'development' })).toBeUndefined();
  });

  it('refuses to run in production without Redis', async () => {
    const { limiterStore } = await import('../src/lib/security.js');
    expect(() => limiterStore('api', { NODE_ENV: 'production' })).toThrow(/REDIS_URL/);
    expect(() => limiterStore('api', { VERCEL: '1' })).toThrow(/REDIS_URL/);
    expect(() => limiterStore('api', { VERCEL: '1', RATE_LIMIT_STORE: 'redis' })).toThrow(/REDIS_URL/);
  });

  it('allows in-memory limits in production only with RATE_LIMIT_STORE=memory', async () => {
    const { limiterStore } = await import('../src/lib/security.js');
    expect(limiterStore('api', { VERCEL: '1', NODE_ENV: 'production', RATE_LIMIT_STORE: 'memory' })).toBeUndefined();
  });

  it('builds a Redis store when a URL is set (without connecting yet)', async () => {
    const { limiterStore } = await import('../src/lib/security.js');
    const store = limiterStore('login', { REDIS_URL: 'redis://127.0.0.1:1' }) as { prefix?: string };
    expect(store?.prefix).toBe('rl:login:');
  });
});

describe('vercel deployment', () => {
  it('trusts one proxy hop on Vercel, elsewhere only a proxy on the same machine (Nuxt)', async () => {
    const { createApp } = await import('../src/create-app.js');
    expect(createApp().get('trust proxy')).toBe('loopback');
    // On Vercel Redis, an https BASE_URL and Brevo are required; an unreachable Redis URL is fine because
    // nothing is sent here.
    const saved = { BASE_URL: process.env.BASE_URL };
    process.env.VERCEL = '1';
    process.env.REDIS_URL = 'redis://127.0.0.1:1';
    process.env.BASE_URL = 'https://f27.example';
    process.env.BREVO_API_KEY = 'test-key';
    process.env.MAIL_FROM = 'noreply@f27.example';
    try {
      expect(createApp().get('trust proxy')).toBe(1);
    } finally {
      delete process.env.VERCEL;
      delete process.env.REDIS_URL;
      delete process.env.BREVO_API_KEY;
      delete process.env.MAIL_FROM;
      process.env.BASE_URL = saved.BASE_URL;
    }
  });

  it('vercel.json sends the same CSP as helmet (plus the production upgrade), on the admin SPA only', async () => {
    const { readFile } = await import('node:fs/promises');
    const config = JSON.parse(await readFile(new URL('../vercel.json', import.meta.url), 'utf8')) as {
      headers: { source: string; headers: { key: string; value: string }[] }[];
    };
    // Only the admin SPA's static files: the Nuxt pages set their own nonce-based CSP (nuxt-security), and a second
    // CSP header would block their scripts and the player photos.
    expect(config.headers.map((h) => h.source)).toEqual(['/admin/:path*']);
    const headers = config.headers[0]!.headers;
    const csp = headers.find((h) => h.key === 'Content-Security-Policy')?.value ?? '';
    const helmetCsp = (await fetch(`${base}/api/health`)).headers.get('content-security-policy') ?? '';
    const directives = (value: string) => value.split(';').filter((d) => d !== 'upgrade-insecure-requests').sort();
    expect(directives(csp)).toEqual(directives(helmetCsp));
    expect(csp).toContain('upgrade-insecure-requests');
    expect(headers.find((h) => h.key === 'X-Content-Type-Options')?.value).toBe('nosniff');
    const { PERMISSIONS_POLICY } = await import('../src/lib/security.js');
    expect(headers.find((h) => h.key === 'Permissions-Policy')?.value).toBe(PERMISSIONS_POLICY);
    expect((await fetch(`${base}/api/health`)).headers.get('permissions-policy')).toBe(PERMISSIONS_POLICY);
  });
});

describe('per-account sign-in limit', () => {
  // The limiter as create-app mounts it, on a tiny app whose "login" answers 401 unless the password is "right".
  async function accountApp(limit: number) {
    const express = (await import('express')).default;
    const { accountLimitKey, createLimiter } = await import('../src/lib/security.js');
    const app = express();
    app.use(express.json());
    app.post(
      '/login',
      createLimiter({ name: 'login-account-test', windowMs: 60_000, limit, key: accountLimitKey, skip: (req) => accountLimitKey(req) === '', countStatus: 401 }),
      (req, res) => {
        res.status((req.body as { password?: string }).password === 'right' ? 200 : 401).json({});
      },
    );
    const s = app.listen(0);
    await new Promise((resolve) => s.once('listening', resolve));
    return { s, url: `http://127.0.0.1:${(s.address() as AddressInfo).port}/login` };
  }
  const login = (url: string, body: object) =>
    fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

  it('counts wrong passwords per email (case and spaces folded), not successes or other emails', async () => {
    const { s, url } = await accountApp(3);
    try {
      expect((await login(url, { email: 'a@x.gr', password: 'right' })).status).toBe(200);
      for (let i = 0; i < 3; i++) expect((await login(url, { email: ' A@X.gr ', password: 'no' })).status).toBe(401);
      expect((await login(url, { email: 'a@x.gr', password: 'right' })).status).toBe(429);
      expect((await login(url, { email: 'b@x.gr', password: 'no' })).status).toBe(401);
      expect((await login(url, { password: 'no' })).status).toBe(401);
    } finally {
      await stop(s);
    }
  });

  it('counts only the responses that pass countIf', async () => {
    const express = (await import('express')).default;
    const { createLimiter } = await import('../src/lib/security.js');
    const app = express();
    app.post('/check', createLimiter({ name: 'count-if-test', windowMs: 60_000, limit: 2, countIf: (res) => res.locals.wrong === true }), (req, res) => {
      res.locals.wrong = req.query['wrong'] === '1';
      res.status(400).json({});
    });
    const s = app.listen(0);
    await new Promise((resolve) => s.once('listening', resolve));
    const check = async (query: string) => (await fetch(`http://127.0.0.1:${(s.address() as AddressInfo).port}/check${query}`, { method: 'POST' })).status;
    try {
      for (let i = 0; i < 4; i++) expect(await check('')).toBe(400);
      for (let i = 0; i < 2; i++) expect(await check('?wrong=1')).toBe(400);
      expect(await check('')).toBe(429);
    } finally {
      await stop(s);
    }
  });

  it('keys by a SHA-256 hash, never the email itself', async () => {
    const { accountLimitKey } = await import('../src/lib/security.js');
    const key = accountLimitKey({ body: { email: ' A@X.gr' } } as never);
    expect(key).toMatch(/^[0-9a-f]{64}$/);
    expect(key).toBe(accountLimitKey({ body: { email: 'a@x.gr' } } as never));
    expect(accountLimitKey({ body: { email: 7 } } as never)).toBe('');
    expect(accountLimitKey({ body: undefined } as never)).toBe('');
  });
});
