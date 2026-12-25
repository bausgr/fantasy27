// HTTP-level tests that never reach the database: they cover routing, the auth guard and
// request validation, which all reject before any query runs.
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { stubFrontend } from './helpers.js';

let server: Server;
let base: string;

beforeAll(async () => {
  process.env.JWT_SECRET ??= 'test-secret-for-vitest-only-0123456789abcdef';
  // A placeholder URL is enough: these requests are rejected before any query.
  process.env.DATABASE_URL ??= 'postgresql://unused:unused@127.0.0.1:1/unused';
  const { createApp } = await import('../src/create-app.js');
  // Stand-in for the Vue app (Vite in development, dist/web in production).
  server = createApp({ frontend: stubFrontend }).listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

describe('routing', () => {
  it('serves the health check', async () => {
    const res = await fetch(`${base}/api/health`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: 'ok' });
  });

  it('answers unknown API routes with JSON 404', async () => {
    const res = await fetch(`${base}/api/does-not-exist`);
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: 'Not found.' });
  });

  it('hands every non-API path to the front end (client-side routes)', async () => {
    for (const path of ['/', '/players/009846', '/games/E2026_1']) {
      const res = await fetch(base + path);
      expect(res.status).toBe(200);
      expect(await res.text()).toContain('id="app"');
    }
  });
});

// State-changing requests need the CSRF cookie and matching header (see security.test.ts).
const TOKEN = 'a'.repeat(43);
const csrf = { cookie: `csrf_token=${TOKEN}`, 'X-CSRF-Token': TOKEN };

describe('auth guard', () => {
  const protectedRoutes: [string, string][] = [
    ['GET', '/api/auth/me'],
    ['GET', '/api/users'],
    ['POST', '/api/users'],
    ['PATCH', '/api/users/1'],
    ['DELETE', '/api/users/1'],
    ['GET', '/api/seasons'],
    ['GET', '/api/dashboard?season=E2026'],
    ['GET', '/api/teams'],
    ['POST', '/api/teams'],
    ['PATCH', '/api/teams/OLY'],
    ['POST', '/api/teams/OLY/unlock'],
    ['DELETE', '/api/teams/OLY'],
    ['GET', '/api/players'],
    ['GET', '/api/players/009846'],
    ['PATCH', '/api/players/009846'],
    ['POST', '/api/players/009846/unlock'],
    ['DELETE', '/api/players/009846'],
    ['GET', '/api/rosters'],
    ['POST', '/api/rosters'],
    ['PATCH', '/api/rosters/1'],
    ['DELETE', '/api/rosters/1'],
    ['GET', '/api/games'],
    ['GET', '/api/games/E2026_1'],
    ['POST', '/api/games'],
    ['PATCH', '/api/games/E2026_1'],
    ['POST', '/api/games/E2026_1/unlock'],
    ['DELETE', '/api/games/E2026_1'],
    ['GET', '/api/stat-lines'],
    ['POST', '/api/stat-lines'],
    ['PATCH', '/api/stat-lines/E2026_1/009846'],
    ['POST', '/api/stat-lines/E2026_1/009846/unlock'],
    ['DELETE', '/api/stat-lines/E2026_1/009846'],
    ['GET', '/api/game-settings'],
    ['PATCH', '/api/game-settings'],
    ['GET', '/api/rounds'],
    ['GET', '/api/rounds/1'],
    ['POST', '/api/rounds'],
    ['PATCH', '/api/rounds/1'],
    ['POST', '/api/rounds/1/unlock'],
    ['DELETE', '/api/rounds/1'],
    ['POST', '/api/rounds/build'],
    ['GET', '/api/turns/1'],
    ['POST', '/api/turns'],
    ['PATCH', '/api/turns/1'],
    ['POST', '/api/turns/1/unlock'],
    ['DELETE', '/api/turns/1'],
    ['PUT', '/api/turns/1/games/E2026_1'],
    ['POST', '/api/turns/games/E2026_1/unlock'],
    ['GET', '/api/game-players'],
    ['GET', '/api/game-players/1'],
    ['POST', '/api/game-players'],
    ['PATCH', '/api/game-players/1'],
    ['POST', '/api/game-players/1/unlock'],
    ['DELETE', '/api/game-players/1'],
    ['POST', '/api/game-players/build'],
    ['POST', '/api/game-players/check-new'],
    ['POST', '/api/game-players/import-values'],
    ['GET', '/api/news'],
    ['GET', '/api/news/1'],
    ['POST', '/api/news'],
    ['POST', '/api/news/fetch'],
    ['PATCH', '/api/news/1'],
    ['DELETE', '/api/news/1'],
    ['GET', '/api/prizes'],
    ['POST', '/api/prizes'],
    ['PATCH', '/api/prizes/1'],
    ['DELETE', '/api/prizes/1'],
    ['GET', '/api/jobs'],
    ['GET', '/api/jobs/1'],
    ['GET', '/api/contact-messages'],
    ['GET', '/api/contact-messages/new-count'],
    ['GET', '/api/contact-messages/1'],
    ['PATCH', '/api/contact-messages/1'],
    ['DELETE', '/api/contact-messages/1'],
    ['GET', '/api/content-sections?page=rules'],
    ['POST', '/api/content-sections'],
    ['PUT', '/api/content-sections/order'],
    ['PATCH', '/api/content-sections/1'],
    ['DELETE', '/api/content-sections/1'],
  ];

  it.each(protectedRoutes)('%s %s needs a session', async (method, path) => {
    const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...csrf }, body: method === 'GET' ? undefined : '{}' });
    expect(res.status).toBe(401);
  });

  it('rejects a forged access token cookie', async () => {
    const res = await fetch(`${base}/api/users`, { headers: { cookie: 'access_token=eyJhbGciOiJub25lIn0.eyJzdWIiOiIxIn0.' } });
    expect(res.status).toBe(401);
  });

  it('refresh without a cookie fails cleanly', async () => {
    const res = await fetch(`${base}/api/auth/refresh`, { method: 'POST', headers: csrf });
    expect(res.status).toBe(401);
  });
});

describe('login validation', () => {
  const login = (body: string) =>
    fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...csrf }, body });

  it('rejects malformed JSON with 400, not 500', async () => {
    const res = await login('{not json');
    expect(res.status).toBe(400);
  });

  it('rejects missing or invalid fields with 400', async () => {
    expect((await login('{}')).status).toBe(400);
    expect((await login(JSON.stringify({ email: 'not-an-email', password: 'x' }))).status).toBe(400);
    expect((await login(JSON.stringify({ email: 'a@example.com', password: '' }))).status).toBe(400);
  });
});

describe('demo login', () => {
  it('is opt-in with DEMO_LOGIN and never enabled in production', async () => {
    const { demoLoginEnabled } = await import('../src/auth/routes.js');
    expect(demoLoginEnabled({})).toBe(false);
    expect(demoLoginEnabled({ NODE_ENV: 'development' })).toBe(false);
    expect(demoLoginEnabled({ DEMO_LOGIN: 'true' })).toBe(true);
    expect(demoLoginEnabled({ NODE_ENV: 'production', DEMO_LOGIN: 'true' })).toBe(false);
    expect(demoLoginEnabled({ VERCEL: '1', VERCEL_ENV: 'preview', NODE_ENV: 'production' })).toBe(false);
    expect(demoLoginEnabled({ VERCEL: '1', VERCEL_ENV: 'preview', DEMO_LOGIN: 'true' })).toBe(true);
    expect(demoLoginEnabled({ VERCEL: '1', VERCEL_ENV: 'production', DEMO_LOGIN: 'true' })).toBe(false);
  });

  it('serves the demo login only when DEMO_LOGIN=true', async () => {
    const previous = process.env.DEMO_LOGIN;
    try {
      delete process.env.DEMO_LOGIN;
      expect((await fetch(`${base}/api/auth/demo`)).status).toBe(404);
      process.env.DEMO_LOGIN = 'true';
      const res = await fetch(`${base}/api/auth/demo`);
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ email: 'admin@example.com', password: 'admin123' });
    } finally {
      if (previous === undefined) delete process.env.DEMO_LOGIN;
      else process.env.DEMO_LOGIN = previous;
    }
  });

  it('keeps the demo password out of the front-end source', async () => {
    const { readFile } = await import('node:fs/promises');
    const page = await readFile(new URL('../web/src/pages/LoginPage.vue', import.meta.url), 'utf8');
    expect(page).not.toContain('admin123');
  });
});
