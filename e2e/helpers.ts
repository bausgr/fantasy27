// Shared by the specs: page error watch (console errors, uncaught errors, CSP violations), the axe check, sign-in.
import AxeBuilder from '@axe-core/playwright';
import { expect, type APIRequestContext, type Page, type TestInfo } from '@playwright/test';
import { e2ePassword } from './accounts.js';

/** Starts collecting errors on a page; call the returned function to assert there were none. `allow` lists
 * responses the test causes on purpose ("403 POST /api/auth/login"). */
export function watchErrors(page: Page, allow: readonly string[] = []): () => void {
  const errors: string[] = [];
  // A POST refused for its CSRF token is sent once more by the client when the cookie changed meanwhile (first visit):
  // it only counts as an error when no successful retry of the same request follows.
  const refused: string[] = [];
  page.on('console', (msg) => {
    // Failed requests are reported below with their URL; the browser's own line says nothing more.
    if (msg.type() === 'error' && !msg.text().startsWith('Failed to load resource')) errors.push(`console: ${msg.text()}`);
  });
  page.on('response', (res) => {
    const path = new URL(res.url()).pathname;
    const key = `${res.request().method()} ${path}`;
    if (res.status() === 403) {
      refused.push(key);
      return;
    }
    // Any other answer to the same request means the retry got past the CSRF check (a refresh may then say 401).
    if (refused.includes(key)) refused.splice(refused.indexOf(key), 1);
    // By design: signed out, the session check and its refresh answer 401; the admin sign-in page asks whether the
    // demo login is on, and it is off here (404).
    if (res.status() === 404 && path === '/api/auth/demo') return;
    // Every signed-out full page load asks for a refresh, and the e2e run loads dozens of pages a minute from one IP:
    // the refresh limit (30 a minute per IP) answers 429, which the app treats as signed out. Real visitors don't.
    if (res.status() === 429 && path === '/api/auth/refresh') return;
    if (res.status() === 401 && ['/api/auth/me', '/api/auth/refresh'].includes(path)) return;
    if (res.status() >= 400 && !allow.includes(`${res.status()} ${key}`)) errors.push(`response: ${res.status()} ${key}`);
  });
  page.on('pageerror', (err) => errors.push(`page: ${err.message}`));
  return () => {
    for (const key of refused) if (!allow.includes(`403 ${key}`)) errors.push(`response: 403 ${key} (not retried successfully)`);
    expect(errors, 'console errors, uncaught errors or CSP violations').toEqual([]);
  };
}

/** Requests a test may need: more than any single page test makes. */
const ALLOWANCE_NEEDED = 60;
/**
 * Waits for the next minute when the API's limit (300 requests a minute per IP) is nearly used up: the whole run comes
 * from one address, so a fast run would otherwise answer 429 in tests that have nothing to do with the limit.
 */
export async function requestAllowance(request: APIRequestContext, testInfo: TestInfo): Promise<void> {
  const res = await request.get('/api/public/config');
  const [, remaining, reset] = /remaining=(\d+), reset=(\d+)/.exec(res.headers()['ratelimit'] ?? '') ?? [];
  expect(reset, 'the API reports its request limit').toBeDefined();
  if (Number(remaining) >= ALLOWANCE_NEEDED) return;
  const wait = (Number(reset) + 1) * 1000;
  testInfo.setTimeout(testInfo.timeout + wait);
  await new Promise((resolve) => setTimeout(resolve, wait));
}

/** The page has shown its data: an h1, and no "Loading…" text left. (Not networkidle: the app keeps polling the game state.) */
export async function settled(page: Page): Promise<void> {
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeAttached();
  await expect(page.getByText(/^Loading\b/)).toHaveCount(0, { timeout: 20_000 });
}

/** WCAG 2.2 A/AA rules (axe). Soft: every page is still checked; the list goes into the report. */
export async function checkA11y(page: Page, testInfo: TestInfo, label: string): Promise<void> {
  const result = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
  const found = result.violations.map((v) => ({ rule: v.id, impact: v.impact, help: v.help, nodes: v.nodes.slice(0, 5).map((n) => n.target.join(' ')) }));
  if (found.length) await testInfo.attach(`axe-${label}`, { body: JSON.stringify(found, null, 2), contentType: 'application/json' });
  expect.soft(found, `axe violations on ${label}`).toEqual([]);
}

/**
 * Waits until Vue has taken over the server-rendered page. Typing before that can lose the text: the hydrated form
 * starts from its own empty state (seen as an empty Email field with the password filled).
 */
export async function hydrated(page: Page): Promise<void> {
  await page.waitForFunction(() => {
    const root = document.querySelector('#__nuxt, #app') as (Element & { __vue_app__?: unknown }) | null;
    return Boolean(root?.__vue_app__);
  });
}

/** Player app sign-in through the form. */
export async function signInPlayer(page: Page, email: string, password = e2ePassword()): Promise<void> {
  await page.goto('/login');
  await hydrated(page);
  await page.getByLabel('Email').fill(email);
  await page.getByRole('textbox', { name: 'Password', exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
}

/** Admin panel sign-in. */
export async function signInAdmin(page: Page, email: string, password = e2ePassword()): Promise<void> {
  await page.goto('/admin/login');
  await hydrated(page);
  await page.getByLabel('Email').fill(email);
  await page.getByRole('textbox', { name: 'Password', exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
}
