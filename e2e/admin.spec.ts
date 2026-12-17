// Admin panel: sign in, the main pages, an edit that locks a game player and Unlock. Desktop only. The EuroLeague
// API page is opened but nothing is run (no calls to the EuroLeague API).
import { expect, test } from '@playwright/test';
import { E2E_ADMIN, E2E_PLAYER } from './accounts.js';
import { checkA11y, settled, signInAdmin, watchErrors } from './helpers.js';

test('a player account cannot open the panel @desktop-only', async ({ page }) => {
  await signInAdmin(page, E2E_PLAYER.email);
  await expect(page.getByText('Incorrect email or password.')).toBeVisible();
});

test('admin pages, and an edit that locks then Unlock @desktop-only', async ({ page }, testInfo) => {
  const noErrors = watchErrors(page);
  await signInAdmin(page, E2E_ADMIN.email);
  await expect(page.getByRole('heading', { level: 1, name: 'Dashboard' })).toBeAttached();
  await checkA11y(page, testInfo, 'admin-dashboard');

  for (const [path, title, label] of [
    ['/admin/turn-control', 'Turn control', 'admin-turn-control'],
    ['/admin/euroleague-api', 'EuroLeague API', 'admin-euroleague-api'],
    ['/admin/injuries', 'Injuries', 'admin-injuries'],
    ['/admin/userteams', 'Userteams', 'admin-userteams'],
    ['/admin/users', 'Users', 'admin-users'],
    ['/admin/game-players', 'Game players', 'admin-game-players'],
  ] as const) {
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1, name: title })).toBeAttached();
    await settled(page);
    await checkA11y(page, testInfo, label);
  }

  // Game players: Edit → Save locks the row; Unlock hands it back to the build.
  const edit = page.getByRole('button', { name: /^Edit / }).first();
  const name = ((await edit.getAttribute('aria-label')) ?? '').replace(/^Edit /, '');
  await edit.click();
  await page.getByRole('button', { name: 'Save player' }).click();
  await expect(page.getByText(`${name} saved and locked.`)).toBeVisible();
  await page.getByRole('button', { name: `Unlock ${name}` }).click();
  await expect(page.getByText(new RegExp(`${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} unlocked`))).toBeVisible();
  noErrors();
});
