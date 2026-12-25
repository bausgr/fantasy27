// Create a team, Random team, Save, reload: the saved team comes back. Then the public views. Desktop only.
import { expect, test, type BrowserContext } from '@playwright/test';
import { E2E_PLAYER } from './accounts.js';
import { checkA11y, hydrated, signInPlayer, watchErrors } from './helpers.js';

// The look-alike test needs the team the first test saves: run them in order, and skip the second if the first fails.
test.describe.configure({ mode: 'serial' });

// The first test's session, reused by the second: the whole run shares one address and its sign-in limit.
let session: Awaited<ReturnType<BrowserContext['cookies']>> = [];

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
  await expect(page).toHaveURL(/\/team\/\d+\/roster$/);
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

  // My team opens the first team's overview.
  await page.goto('/team');
  await expect(page).toHaveURL(/\/team\/\d+$/);
  await expect(page.getByRole('heading', { level: 1, name: 'E2E Fast Break' })).toBeVisible();

  // Home lists the player's teams. The link opens the overview; Manage team goes on to the roster, and back.
  await page.goto('/');
  await expect(page.getByRole('link', { name: /E2E Fast Break/ }).first()).toBeVisible();
  await checkA11y(page, testInfo, 'home-signed-in');
  await page.getByRole('link', { name: /E2E Fast Break/ }).first().click();
  await expect(page).toHaveURL(/\/team\/\d+$/);
  await expect(page.getByRole('heading', { level: 1, name: 'E2E Fast Break' })).toBeVisible();
  const leagues = page.getByRole('region', { name: 'Main leagues' });
  await expect(leagues.getByRole('link')).toHaveCount(3);
  await checkA11y(page, testInfo, 'team-overview');
  await page.getByRole('link', { name: 'Manage team' }).click();
  await expect(page).toHaveURL(/\/roster$/);
  await page.getByRole('link', { name: 'Team overview' }).click();
  await expect(page).toHaveURL(/\/team\/\d+$/);

  await leagues.getByRole('link', { name: /Greece/ }).click();
  await expect(page).toHaveURL(/\/rankings\?country=GR$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Greece' })).toBeVisible();
  await checkA11y(page, testInfo, 'rankings-country');
  noErrors();
  session = await page.context().cookies();
});

test('a second team can be renamed and deleted; its place is free again @desktop-only', async ({ page }, testInfo) => {
  await page.context().addCookies(session);
  await page.goto('/create-team');
  await hydrated(page);
  await page.getByLabel('Team name').fill('E2E Second');
  await page.getByRole('combobox', { name: 'Favourite team' }).selectOption({ index: 1 });
  await page.getByRole('button', { name: 'Next: pick your players' }).click();
  await expect(page).toHaveURL(/\/roster$/);
  await page.getByRole('link', { name: 'Team overview' }).click();
  await expect(page.getByText('Pick your players')).toBeVisible();

  const edit = page.getByRole('button', { name: 'Edit team: name, delete' });
  await edit.click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Team name').fill('E2E Renamed');
  await dialog.getByRole('button', { name: 'Save name' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'E2E Renamed' })).toBeVisible();

  await edit.click();
  await checkA11y(page, testInfo, 'edit-team-dialog');
  await dialog.getByRole('button', { name: 'Delete team' }).click();
  await checkA11y(page, testInfo, 'delete-team-dialog');
  await dialog.getByRole('button', { name: 'Delete team' }).click();
  await expect(dialog.getByText('The name does not match.')).toBeVisible();
  await dialog.getByLabel('Type E2E Renamed to confirm').fill('E2E Renamed');
  await dialog.getByRole('button', { name: 'Delete team' }).click();
  await expect(page).toHaveURL(/\/$/);

  await page.goto('/');
  await expect(page.getByRole('link', { name: /E2E Fast Break/ }).first()).toBeVisible();
  await expect(page.getByText('E2E Renamed')).toHaveCount(0);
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
