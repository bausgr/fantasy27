// Security headers and cookies as the browser receives them from the built servers. Stricter checks in production
// mode (npm run test:e2e:prod): Secure cookies, HSTS, no demo login.
import { expect, test } from '@playwright/test';
import { E2E_PLAYER } from './accounts.js';
import { signInPlayer } from './helpers.js';

const prod = process.env.E2E_MODE === 'prod';

function scriptSrc(csp: string | null): string {
  return (csp ?? '').split(';').map((d) => d.trim()).find((d) => d.split(/\s+/)[0] === 'script-src') ?? '';
}

test('player pages: CSP with a nonce, no inline scripts allowed', async ({ request }) => {
  const res = await request.get('/');
  const csp = res.headers()['content-security-policy'] ?? null;
  expect(csp).toBeTruthy();
  const script = scriptSrc(csp);
  if (prod) expect(script).toMatch(/'nonce-[^']+'/);
  expect(script).not.toContain("'unsafe-inline'");
  expect(script).not.toContain("'unsafe-eval'");
  expect(res.headers()['x-content-type-options']).toBe('nosniff');
  expect(res.headers()['x-powered-by']).toBeUndefined();
});

test('API and admin: helmet headers, no-store on the API', async ({ request }) => {
  for (const path of ['/api/health', '/admin/login']) {
    const res = await request.get(path);
    expect(res.status(), path).toBe(200);
    const h = res.headers();
    expect(h['content-security-policy'], path).toContain("default-src 'self'");
    expect(h['content-security-policy'], path).toContain("frame-ancestors 'none'");
    expect(scriptSrc(h['content-security-policy'] ?? null), path).not.toContain("'unsafe-inline'");
    expect(h['x-content-type-options'], path).toBe('nosniff');
    expect(h['x-powered-by'], path).toBeUndefined();
    if (prod) expect(h['strict-transport-security'], path).toContain('max-age=');
  }
  expect((await request.get('/api/health')).headers()['cache-control']).toBe('no-store');
});

test('the demo login is off', async ({ request }) => {
  expect((await request.get('/api/auth/demo')).status()).toBe(404);
});

test('session cookies are httpOnly, SameSite and (production) Secure @desktop-only', async ({ page, context }) => {
  await signInPlayer(page, E2E_PLAYER.email);
  await expect(page).not.toHaveURL(/\/login/);
  const cookies = await context.cookies();
  const session = cookies.filter((c) => c.httpOnly);
  expect(session.length).toBeGreaterThanOrEqual(2);
  for (const c of session) {
    expect(c.sameSite, c.name).not.toBe('None');
    expect(c.secure, c.name).toBe(prod);
  }
  const csrf = cookies.find((c) => c.name === 'csrf_token');
  expect(csrf?.httpOnly).toBe(false);
});
