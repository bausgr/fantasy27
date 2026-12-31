// Private and public leagues: the public list signed out, creating both kinds, joining them, what is refused.
// The flows that change data run once, on desktop, with two players of their own (e2e/accounts.ts), so E2E_PLAYER's
// teams stay as team.spec and ux-keyboard.spec expect them. They need a freshly set up database. The copy holds
// about 1,000 leagues, so every league here is found by its own unique name, never by its place in a list.
import { expect, test, type BrowserContext, type Page, type TestInfo } from '@playwright/test';
import { E2E_LEAGUE_MEMBER, E2E_LEAGUE_OWNER } from './accounts.js';
import { newRefreshToken } from './db.js';
import { checkA11y, hydrated, requestAllowance, settled, watchErrors } from './helpers.js';

const OWNER_TEAM = 'E2E League Owners';
const MEMBER_TEAM = 'E2E League Guests';
const CODE = /^[2-9A-HJ-NP-Z]{5}-[2-9A-HJ-NP-Z]{5}$/;
const WRONG_CODE = 'No league has this code. Check it with the person who sent it.';

test.beforeEach(({ request }, testInfo) => requestAllowance(request, testInfo));

/** Signs the context in as this account (see newRefreshToken: the form's sign-in limit is used up elsewhere). */
async function signIn(context: BrowserContext, email: string): Promise<void> {
  await context.addCookies([
    {
      name: 'refresh_token',
      value: await newRefreshToken(email),
      domain: 'localhost',
      path: '/api/auth',
      httpOnly: true,
      sameSite: 'Lax',
      secure: process.env.E2E_MODE === 'prod',
    },
  ]);
}

/** axe with the fade-ins off: half-faded text would be measured as low contrast. */
async function a11y(page: Page, testInfo: TestInfo, label: string): Promise<void> {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await checkA11y(page, testInfo, label);
}

/** Creates a team and stops on its roster page, not saved yet. */
async function createTeam(page: Page, name: string): Promise<void> {
  await page.goto('/create-team');
  await hydrated(page);
  await page.getByLabel('Team name').fill(name);
  await page.getByRole('combobox', { name: 'Favourite team' }).selectOption({ index: 1 });
  await page.getByRole('button', { name: 'Next: pick your players' }).click();
  await expect(page).toHaveURL(/\/team\/\d+\/roster$/);
  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
}

/** On the roster page: a random team, saved. */
async function saveRandomTeam(page: Page): Promise<void> {
  await expect(page.getByRole('button', { name: /^Buy .+ for \d+\.\d credits$/ }).first()).toBeVisible();
  await page.getByRole('button', { name: 'Random team' }).click();
  const save = page.getByRole('button', { name: 'Save team' });
  await expect(save).toBeEnabled();
  await save.click();
  await expect(page.getByText('Team saved.').last()).toBeVisible();
}

async function openCreateForm(page: Page): Promise<void> {
  await page.goto('/leagues/new');
  await expect(page.getByRole('heading', { level: 1, name: 'Create a league' })).toBeVisible();
  await expect(page.getByLabel('League name')).toBeVisible();
  // The Rounds arrive after the form.
  await expect(page.getByLabel('First Round').locator('option').first()).toBeAttached();
}

/** Types in the public list's search box; the list then shows only leagues whose name holds the text. */
async function searchPublic(page: Page, name: string): Promise<void> {
  await page.goto('/leagues');
  await settled(page);
  await hydrated(page);
  await page.getByLabel('Search leagues').fill(name);
}

const publicTable = (page: Page) => page.getByRole('table', { name: 'Public leagues' });
const ranking = (page: Page) => page.getByRole('region', { name: 'League ranking' });

test('a signed-out visitor reads the public list; Join asks to sign in', async ({ page }, testInfo) => {
  const noErrors = watchErrors(page);
  await page.goto('/leagues');
  await expect(page.getByRole('heading', { level: 1, name: 'Public leagues' })).toBeVisible();
  await settled(page);
  await hydrated(page);
  await expect(publicTable(page).getByRole('link').first()).toBeVisible();
  await a11y(page, testInfo, 'leagues-list');

  await page.getByLabel('Search leagues').fill(`nothing-${Date.now()}`);
  await expect(page.getByText('No league matches. Try another name, or create your own league.')).toBeVisible();
  await page.getByLabel('Search leagues').fill('');
  await page.getByRole('checkbox', { name: 'Hide full leagues' }).check();
  await expect(publicTable(page).getByText('Full', { exact: true })).toHaveCount(0);

  // Which league is first doesn't matter here.
  await publicTable(page).getByRole('button', { name: /^Join / }).first().click();
  await expect(page).toHaveURL(/\/login\?next=(\/|%2F)leagues$/);
  noErrors();
});

test('a signed-out visitor who opens Create league is sent to sign in, without errors @desktop-only', async ({ page }) => {
  const noErrors = watchErrors(page);
  await page.goto('/leagues/new');
  await expect(page).toHaveURL(/\/login\?next=(\/|%2F)leagues(\/|%2F)new$/);
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
  await settled(page);
  await hydrated(page);
  noErrors();
});

test.describe('creating and joining', () => {
  // Each test builds on the leagues and teams of the ones before.
  test.describe.configure({ mode: 'serial' });

  const run = Date.now().toString(36);
  const publicName = `E2E Open ${run}`;
  const privateName = `E2E Secret ${run}`;
  let publicPath = '';
  let privatePath = '';
  let code = '';

  test('only a saved team can create a league; the form refuses bad values @desktop-only', async ({ page }, testInfo) => {
    // Three form checks follow one another: none of them may reach the server.
    const noErrors = watchErrors(page);
    const posts: string[] = [];
    page.on('request', (r) => {
      if (r.method() === 'POST' && new URL(r.url()).pathname === '/api/leagues') posts.push(r.url());
    });
    await signIn(page.context(), E2E_LEAGUE_OWNER.email);
    await createTeam(page, OWNER_TEAM);

    await page.goto('/leagues/new');
    await expect(page.getByText(`Save ${OWNER_TEAM} first. Only a team with players can be in a league.`)).toBeVisible();
    await expect(page.getByLabel('League name')).toHaveCount(0);
    await page.getByRole('link', { name: 'Pick your players' }).click();
    await expect(page).toHaveURL(/\/roster$/);
    await saveRandomTeam(page);

    await openCreateForm(page);
    await a11y(page, testInfo, 'league-create');
    const name = page.getByLabel('League name');
    const max = page.getByLabel('Most teams (optional)');
    const create = page.getByRole('button', { name: 'Create league' });

    await create.click();
    await expect(page.getByText('Use at least 3 characters.')).toBeVisible();
    await expect(name).toHaveAttribute('aria-invalid', 'true');
    await expect(name).toBeFocused();
    await a11y(page, testInfo, 'league-create-errors');

    await name.fill('<<<>>>');
    await max.fill('1');
    await create.click();
    await expect(page.getByText("Use letters, numbers, spaces and . ' & -")).toBeVisible();
    await expect(page.getByText('Use at least 2 teams.')).toBeVisible();

    await name.fill(publicName);
    await max.fill('many');
    await create.click();
    await expect(page.getByText('Enter a number, or leave it empty.')).toBeVisible();
    await expect(max).toBeFocused();
    await expect(page).toHaveURL(/\/leagues\/new$/);
    expect(posts).toEqual([]);
    noErrors();
  });

  test('a public league opens with the team in it and shows in the public list @desktop-only', async ({ page, browser }, testInfo) => {
    // 400: the second league with the same name, on purpose.
    const noErrors = watchErrors(page, ['400 POST /api/leagues']);
    await signIn(page.context(), E2E_LEAGUE_OWNER.email);
    await openCreateForm(page);
    await page.getByLabel('League name').fill(publicName);
    await page.getByRole('radio', { name: /^Public/ }).check();
    const round = await page.getByLabel('First Round').inputValue();
    await page.getByRole('button', { name: 'Create league' }).click();

    const done = page.getByRole('dialog', { name: 'Your league is open' });
    await expect(done).toContainText(`${publicName} is created. Every player can now find it in Public leagues.`);
    await expect(done.getByLabel('League code')).toHaveCount(0);
    await a11y(page, testInfo, 'league-created');
    await done.getByRole('button', { name: 'Go to the league' }).click();
    await expect(page).toHaveURL(/\/leagues\/\d+$/);
    publicPath = new URL(page.url()).pathname;

    await expect(page.getByRole('heading', { level: 1, name: publicName })).toBeVisible();
    await expect(page.getByText(`Classic · Public · 1 team · starts in Round ${round}`)).toBeVisible();
    await expect(page.getByText(`The league starts in Round ${round}. Every team starts from 0 points.`)).toBeVisible();
    await expect(ranking(page).getByRole('link', { name: new RegExp(OWNER_TEAM) })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Manage league' })).toBeVisible();
    // A public league has no code to invite with.
    await expect(page.getByRole('button', { name: 'Invite' })).toHaveCount(0);
    await a11y(page, testInfo, 'league-public-owner');

    await searchPublic(page, publicName);
    await expect(publicTable(page).getByRole('link', { name: `Open ${publicName}` })).toBeVisible();

    const visitor = await browser.newContext();
    try {
      const other = await visitor.newPage();
      const noVisitorErrors = watchErrors(other);
      await searchPublic(other, publicName);
      await expect(publicTable(other).getByRole('button', { name: `Join ${publicName}` })).toBeVisible();
      await publicTable(other).getByRole('link', { name: new RegExp(`^${publicName}`) }).click();
      await expect(other.getByRole('heading', { level: 1, name: publicName })).toBeVisible();
      await expect(ranking(other).getByRole('link', { name: new RegExp(OWNER_TEAM) })).toBeVisible();
      await a11y(other, testInfo, 'league-public-visitor');
      noVisitorErrors();
    } finally {
      await visitor.close();
    }

    // Another public league can't take the name, in any spelling.
    await openCreateForm(page);
    await page.getByLabel('League name').fill(publicName.toUpperCase());
    await page.getByRole('radio', { name: /^Public/ }).check();
    await page.getByRole('button', { name: 'Create league' }).click();
    await expect(page.getByText('This name is taken. Try another one.')).toBeVisible();
    await expect(page).toHaveURL(/\/leagues\/new$/);
    noErrors();
  });

  test("a private league shows its owner the code and isn't in the public list @desktop-only", async ({ page, browser }, testInfo) => {
    const noErrors = watchErrors(page);
    await signIn(page.context(), E2E_LEAGUE_OWNER.email);
    await openCreateForm(page);
    await page.getByLabel('League name').fill(privateName);
    await expect(page.getByRole('radio', { name: /^Private/ })).toBeChecked();
    await page.getByRole('button', { name: 'Create league' }).click();

    const done = page.getByRole('dialog', { name: 'Your league is ready' });
    await expect(done.getByLabel('League code')).toHaveText(CODE);
    code = (await done.getByLabel('League code').innerText()).trim();
    await done.getByRole('button', { name: 'Go to the league' }).click();
    await expect(page).toHaveURL(/\/leagues\/\d+$/);
    privatePath = new URL(page.url()).pathname;

    await expect(page.getByRole('heading', { level: 1, name: privateName })).toBeVisible();
    await expect(ranking(page).getByRole('link', { name: new RegExp(OWNER_TEAM) })).toBeVisible();
    await page.getByRole('button', { name: 'Invite' }).click();
    const invite = page.getByRole('dialog', { name: 'Invite' });
    await expect(invite.getByLabel('League code')).toHaveText(code);
    await a11y(page, testInfo, 'league-invite');
    await invite.getByRole('button', { name: 'Close' }).click();
    await expect(invite).toBeHidden();
    await a11y(page, testInfo, 'league-private-owner');

    // Not in the list, not even for its owner.
    await searchPublic(page, privateName);
    await expect(page.getByText('No league matches. Try another name, or create your own league.')).toBeVisible();

    const visitor = await browser.newContext();
    try {
      const other = await visitor.newPage();
      const noVisitorErrors = watchErrors(other, [`404 GET /api${privatePath}`]);
      await searchPublic(other, privateName);
      await expect(other.getByText('No league matches. Try another name, or create your own league.')).toBeVisible();
      await other.goto(privatePath);
      await expect(other.getByText('No league found. It may be private, or deleted.')).toBeVisible();
      await expect(other.getByText(privateName)).toHaveCount(0);
      noVisitorErrors();
    } finally {
      await visitor.close();
    }
    noErrors();
  });

  test('another player is refused a wrong code, then joins with the right one and sees no code @desktop-only', async ({ page }, testInfo) => {
    // 404: the private league before joining it, and the wrong code, both on purpose.
    const noErrors = watchErrors(page, [`404 GET /api${privatePath}`, '404 POST /api/leagues/join']);
    await signIn(page.context(), E2E_LEAGUE_MEMBER.email);
    await createTeam(page, MEMBER_TEAM);
    const teamPath = new URL(page.url()).pathname.replace(/\/roster$/, '');
    await saveRandomTeam(page);

    await page.goto(privatePath);
    await expect(page.getByText('No league found. It may be private, or deleted.')).toBeVisible();

    await page.goto(teamPath);
    await expect(page.getByRole('heading', { level: 1, name: MEMBER_TEAM })).toBeVisible();
    await page.getByRole('button', { name: 'Join with a code' }).click();
    const dialog = page.getByRole('dialog', { name: 'Join with a code' });
    const field = dialog.getByLabel('League code');
    const join = dialog.getByRole('button', { name: 'Join league' });

    await join.click();
    await expect(dialog.getByText('Enter the code.')).toBeVisible();
    await expect(field).toBeFocused();
    // Too short to be a code: refused in the browser.
    await field.fill('ABC');
    await join.click();
    await expect(dialog.getByText(WRONG_CODE)).toBeVisible();
    await a11y(page, testInfo, 'league-join-code-error');
    // Looks like a code, belongs to no league: refused by the server.
    const wrong = code === '22222-22222' ? '33333-33333' : '22222-22222';
    await field.fill(wrong);
    const refused = page.waitForResponse((r) => new URL(r.url()).pathname === '/api/leagues/join');
    await join.click();
    expect((await refused).status()).toBe(404);
    await expect(dialog.getByText(WRONG_CODE)).toBeVisible();
    await expect(field).toHaveAttribute('aria-invalid', 'true');

    // Typed without the dash and in small letters.
    await field.fill(code.replace('-', '').toLowerCase());
    await join.click();
    await expect(page).toHaveURL(new RegExp(`${privatePath}$`));
    await expect(page.getByRole('heading', { level: 1, name: privateName })).toBeVisible();
    await expect(page.getByText(/^Classic · Private · 2 teams · /)).toBeVisible();
    await expect(ranking(page).getByRole('link', { name: new RegExp(OWNER_TEAM) })).toBeVisible();
    await expect(ranking(page).getByRole('link', { name: new RegExp(MEMBER_TEAM) })).toBeVisible();
    // A member who isn't the owner: Options instead of Manage, and no code anywhere.
    await expect(page.getByRole('button', { name: 'League options' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Invite' })).toHaveCount(0);
    await expect(page.getByLabel('League code')).toHaveCount(0);
    expect(await page.content()).not.toContain(code);
    await a11y(page, testInfo, 'league-private-member');
    noErrors();
  });

  test('another player joins the public league from the list @desktop-only', async ({ page }, testInfo) => {
    const noErrors = watchErrors(page);
    await signIn(page.context(), E2E_LEAGUE_MEMBER.email);
    await searchPublic(page, publicName);
    await publicTable(page).getByRole('button', { name: `Join ${publicName}` }).click();
    const dialog = page.getByRole('dialog', { name: `Join ${publicName}?` });
    await expect(dialog).toContainText(`You join with ${MEMBER_TEAM}.`);
    await a11y(page, testInfo, 'league-join-public');
    await dialog.getByRole('button', { name: 'Join league' }).click();
    await expect(page.getByText('You joined the league').first()).toBeAttached();
    await publicTable(page).getByRole('link', { name: `Open ${publicName}` }).click();

    await expect(page).toHaveURL(new RegExp(`${publicPath}$`));
    await expect(page.getByText(/^Classic · Public · 2 teams · /)).toBeVisible();
    await expect(ranking(page).getByRole('link', { name: new RegExp(OWNER_TEAM) })).toBeVisible();
    await expect(ranking(page).getByRole('link', { name: new RegExp(MEMBER_TEAM) })).toBeVisible();
    await expect(page.getByRole('button', { name: 'League options' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Join league' })).toHaveCount(0);
    noErrors();
  });
});
