// Public pages, phone and desktop: they load with an h1, without console errors or CSP violations, and pass axe.
import { expect, test } from '@playwright/test';
import { checkA11y, requestAllowance, settled, watchErrors } from './helpers.js';

const PAGES = [
  ['/', 'home'],
  ['/stats', 'stats'],
  ['/lineups', 'lineups'],
  ['/injuries', 'injuries'],
  ['/schedule', 'schedule'],
  ['/standings', 'standings'],
  ['/rankings', 'rankings'],
  ['/leagues', 'leagues'],
  ['/rules', 'rules'],
  ['/news', 'news'],
  ['/prizes', 'prizes'],
  ['/contact', 'contact'],
  ['/login', 'login'],
  ['/signup', 'signup'],
  ['/privacy', 'privacy'],
  ['/terms', 'terms'],
] as const;

test.beforeEach(({ request }, testInfo) => requestAllowance(request, testInfo));

for (const [path, label] of PAGES) {
  test(`${label} page loads cleanly`, async ({ page }, testInfo) => {
    const noErrors = watchErrors(page);
    const res = await page.goto(path);
    expect(res?.status()).toBe(200);
    await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
    await settled(page);
    await checkA11y(page, testInfo, label);
    noErrors();
  });
}

test('an unknown page answers 404 with the error page', async ({ page }) => {
  const res = await page.goto('/no-such-page');
  expect(res?.status()).toBe(404);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
});
