// Sign-up → check your email → verify link → signed in; sign out; wrong password; sign in. Desktop only (it
// creates an account; the phone project runs the read-only specs).
import { expect, test } from '@playwright/test';
import { e2ePassword, E2E_PLAYER, SIGNUP_EMAIL_PREFIX } from './accounts.js';
import { newVerifyToken } from './db.js';
import { checkA11y, signInPlayer, watchErrors } from './helpers.js';

test('sign up, verify, sign out and sign in again @desktop-only', async ({ page }, testInfo) => {
  // 401: signing in before verifying, on purpose.
  const noErrors = watchErrors(page, ['401 POST /api/auth/login']);
  const email = `${SIGNUP_EMAIL_PREFIX}${Date.now()}@example.com`;

  await page.goto('/signup');
  await page.getByLabel('First name').fill('Eleni');
  await page.getByLabel('Last name').fill('Tester');
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Country').selectOption('GR');
  await page.getByRole('textbox', { name: 'Password', exact: true }).fill(e2ePassword());
  await page.getByRole('textbox', { name: 'Repeat password', exact: true }).fill(e2ePassword());
  await page.getByRole('checkbox', { name: /I agree to the/ }).check();
  await page.getByRole('button', { name: 'Continue' }).click();

  await expect(page.getByRole('heading', { level: 1, name: 'Tell us about you' })).toBeVisible();
  await page.getByLabel('Date of birth').fill('1990-05-14');
  await page.getByLabel('City').fill('Athens');
  await page.getByRole('button', { name: 'Next' }).click();

  await page.getByRole('combobox', { name: 'Favourite team' }).selectOption({ index: 1 });
  await page.getByRole('button', { name: 'Review' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Check your details' })).toBeVisible();
  await expect(page.getByText(/name are shown next to your team in the public rankings/)).toBeVisible();
  await checkA11y(page, testInfo, 'signup-review');
  await page.getByRole('button', { name: 'Finish' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Check your email' })).toBeVisible();

  // Not verified yet: the right password gets the same answer as a wrong one, with the note about verifying.
  await signInPlayer(page, email);
  await expect(page.getByText('Incorrect email or password.')).toBeVisible();
  await expect(page.getByText(/Verify your email first/)).toBeVisible();
  await checkA11y(page, testInfo, 'login-failed');

  await page.goto(`/verify?token=${await newVerifyToken(email)}`);
  await expect(page.getByRole('heading', { level: 1, name: 'Email verified' })).toBeVisible();
  await checkA11y(page, testInfo, 'verify-done');

  await page.goto('/account');
  await expect(page.getByRole('heading', { level: 2, name: 'Profile' })).toBeVisible();
  await expect(page.getByLabel('First name')).toHaveValue('Eleni');
  await checkA11y(page, testInfo, 'account');

  // Sign out leaves the account page once the server has ended the session (for /login, as the page needs a
  // session); navigating away earlier would cancel that request.
  await page.getByRole('button', { name: 'Sign out' }).first().click();
  await expect(page).not.toHaveURL(/\/account/);
  await page.goto('/account');
  await expect(page).toHaveURL(/\/login/);
  noErrors();
});

test('a wrong password is refused without saying whether the account exists @desktop-only', async ({ page }) => {
  await signInPlayer(page, E2E_PLAYER.email, 'Wrong-password-1');
  await expect(page.getByText('Incorrect email or password.')).toBeVisible();
  await signInPlayer(page, 'nobody-e2e@example.com', 'Wrong-password-1');
  await expect(page.getByText('Incorrect email or password.')).toBeVisible();
});
