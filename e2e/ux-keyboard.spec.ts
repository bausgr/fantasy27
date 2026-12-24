/// <reference lib="dom" />
// (The callbacks given to page.evaluate run in the browser: they need the DOM types the root tsconfig leaves out.)
// Keyboard-only checks (WCAG 2.4.1, 2.4.7, 2.1.2): the skip link comes first and works, every Tab stop shows a
// visible focus indicator, and dialogs take focus, close with Esc and give focus back. Desktop only. Named ux-* so
// it runs after team.spec, which gives the e2e player a saved team.
import { expect, test, type Page } from '@playwright/test';
import { E2E_ADMIN, E2E_PLAYER } from './accounts.js';
import { requestAllowance, settled, signInAdmin, signInPlayer } from './helpers.js';

/** Tabs through the page and returns the stops whose focus can't be seen (no outline, no box-shadow). */
async function invisibleFocus(page: Page, stops = 40): Promise<string[]> {
  const missing: string[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < stops; i++) {
    await page.keyboard.press('Tab');
    const info = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      if (!el || el === document.body) return null;
      const s = getComputedStyle(el);
      const visible = (s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0) || (s.boxShadow !== 'none' && s.boxShadow !== '');
      const name = (el.getAttribute('aria-label') ?? el.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 50);
      return { id: `${el.tagName.toLowerCase()} "${name}"`, visible };
    });
    if (!info) continue;
    if (seen.has(info.id)) break; // wrapped around
    seen.add(info.id);
    if (!info.visible) missing.push(info.id);
  }
  return missing;
}

test.beforeEach(({ request }, testInfo) => requestAllowance(request, testInfo));

const PUBLIC = ['/', '/stats', '/schedule', '/standings', '/rankings', '/rules', '/contact', '/login', '/signup'];

for (const path of PUBLIC) {
  test(`keyboard on ${path} @desktop-only`, async ({ page }) => {
    await page.goto(path);
    await settled(page);
    await page.keyboard.press('Tab');
    await expect(page.locator(':focus')).toHaveText('Skip to content');
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/#main$/);
    await page.goto(path);
    await settled(page);
    expect.soft(await invisibleFocus(page), `stops without a visible focus on ${path}`).toEqual([]);
  });
}

test('team builder: player card dialog by keyboard @desktop-only', async ({ page }) => {
  await signInPlayer(page, E2E_PLAYER.email);
  await expect(page).not.toHaveURL(/\/login/);
  await page.goto('/team');
  await settled(page);
  // team.spec runs first and saves this team (running this file alone fails here).
  await page.getByRole('link', { name: /E2E Fast Break/ }).first().click();
  await expect(page.getByRole('heading', { level: 1, name: 'E2E Fast Break' })).toBeVisible();

  // The overview: the pencil's dialog opens and closes by keyboard and gives the focus back.
  const pencil = page.getByRole('button', { name: 'Edit team: name, delete' });
  await pencil.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog', { name: 'Edit team' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(pencil).toBeFocused();
  expect.soft(await invisibleFocus(page), 'team overview stops without a visible focus').toEqual([]);

  await page.getByRole('link', { name: 'Manage team' }).click();
  await expect(page).toHaveURL(/\/roster$/);
  const open = page.getByRole('button', { name: /^Open .+ player card$/ }).first();
  await expect(open).toBeVisible();
  await open.focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await expect.poll(() => page.evaluate(() => !!document.activeElement?.closest('dialog, [role="dialog"]'))).toBe(true);
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(open).toBeFocused();
  expect.soft(await invisibleFocus(page, 60), 'team builder stops without a visible focus').toEqual([]);
});

test('admin: Game players edit dialog by keyboard @desktop-only', async ({ page }) => {
  await signInAdmin(page, E2E_ADMIN.email);
  await expect(page.getByRole('heading', { level: 1, name: 'Dashboard' })).toBeAttached();
  await page.goto('/admin/game-players');
  await settled(page);
  const edit = page.getByRole('button', { name: /^Edit / }).first();
  await edit.focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await expect.poll(() => page.evaluate(() => !!document.activeElement?.closest('dialog, [role="dialog"]'))).toBe(true);
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(edit).toBeFocused();
  for (const path of ['/admin/game-players', '/admin/turn-control']) {
    await page.goto(path);
    await settled(page);
    expect.soft(await invisibleFocus(page, 60), `stops without a visible focus on ${path}`).toEqual([]);
  }
});
