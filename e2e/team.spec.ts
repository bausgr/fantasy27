// Create a team, Random team, Save, reload: the saved team comes back. Then the public views. Desktop only.
import { expect, test } from '@playwright/test';
import { E2E_PLAYER } from './accounts.js';
import { checkA11y, hydrated, signInPlayer, watchErrors } from './helpers.js';

// The look-alike test needs the team the first test saves: run them in order, and skip the second if the first fails.
test.describe.configure({ mode: 'serial' });

test('create, fill and save a team; it survives a reload @desktop-only', async ({ page }, testInfo) => {
  const noErrors = watchErrors(page);
  await signInPlayer(page, E2E_PLAYER.email);
  await expect(page).not.toHaveURL(/\/login/);

  await page.goto('/create-team');
  await hydrated(page);
  await expect(page.getByRole('heading', { level: 1, name: 'Create your team' })).toBeVisible();
  await checkA11y(page, testInfo, 'create-team');
  await page.getByLabel('Team name').fill('E2E Fast Break');
  await page.getByRole('combobox', { name: 'Favourite team' }).selectOption({ index: 1 });
  await page.getByRole('button', { name: 'Next: pick your players' }).click();
  await expect(page).toHaveURL(/\/team\/\d+/);
  await expect(page.getByRole('heading', { level: 1, name: 'E2E Fast Break' })).toBeVisible();

  const save = page.getByRole('button', { name: 'Save team' });
  await expect(save).toBeDisabled();
  // Random team picks from the market: wait until it has loaded (a Buy button shows).
  await expect(page.getByRole('button', { name: /^Buy .+ for \d+\.\d credits$/ }).first()).toBeVisible();
  await page.getByRole('button', { name: 'Random team' }).click();
  await expect(save).toBeEnabled();
  // "Unsaved changes" fades in and out: check its contrast with the fade off.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await checkA11y(page, testInfo, 'team-builder');
  await save.click();
  // Shown once on screen and once in a live region for screen readers.
  await expect(page.getByText('Team saved.').last()).toBeVisible();
  await expect(page.getByText('Unsaved changes', { exact: true })).toHaveCount(0);

  // The bank never goes below zero.
  const bank = page.getByRole('region', { name: 'Team status' });
  await expect(bank).not.toContainText(/-\d+\.\d/);

  const sellButtons = page.getByRole('button', { name: /^Sell .+ for \d+\.\d credits$/ });
  const before = await sellButtons.count();
  expect(before).toBeGreaterThanOrEqual(11);
  await page.reload();
  await expect(page.getByRole('heading', { level: 1, name: 'E2E Fast Break' })).toBeVisible();
  await expect(sellButtons).toHaveCount(before);
  // Still the team's first Round: Random team stays.
  await expect(page.getByRole('button', { name: 'Random team' })).toBeVisible();

  await page.goto('/team');
  await expect(page.getByRole('link', { name: /E2E Fast Break/ }).first()).toBeVisible();
  await checkA11y(page, testInfo, 'my-teams');
  noErrors();
});

test('a team name that only looks like a taken one is refused @desktop-only', async ({ page }) => {
  await signInPlayer(page, E2E_PLAYER.email);
  await expect(page).not.toHaveURL(/\/login/);
  await page.goto('/create-team');
  await hydrated(page);
  // Greek capital Epsilon in place of the Latin E: shown the same, so it must clash with "E2E Fast Break".
  await page.getByLabel('Team name').fill('Ε2E Fast Break');
  await page.getByRole('combobox', { name: 'Favourite team' }).selectOption({ index: 1 });
  await page.getByRole('button', { name: 'Next: pick your players' }).click();
  await expect(page.getByText('This name is taken. Try another one.')).toBeVisible();
});
