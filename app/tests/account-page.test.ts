import { render, screen, within } from '@testing-library/vue';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { createPinia, setActivePinia } from 'pinia';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import FormAlert from '~/components/FormAlert.vue';
import AccountPage from '~/pages/account.vue';
import { CSRF, server, url } from './setup';

const ACCOUNT = {
  id: 7,
  email: 'ana@example.com',
  role: 'USER',
  firstName: 'Ana',
  lastName: 'Petrou',
  countryCode: 'GR',
  dateOfBirth: '1990-05-14',
  city: 'Athens',
  favouriteTeamCode: 'PAN',
  marketingOptIn: false,
  roundReminders: false,
  hasPassword: true,
  google: null as { email: string } | null,
  googleConfirmed: false,
};
const GOOGLE_ONLY = { hasPassword: false, google: { email: 'ana@example.com' } };
const GOOGLE_URL = 'https://accounts.google.com/o/oauth2/v2/auth?state=x';
const navigateTo = vi.fn(async () => {});
let query: Record<string, string> = {};

// Nuxt helpers the page uses; the Nuxt runtime isn't loaded in these tests.
beforeAll(() => {
  vi.stubGlobal('definePageMeta', () => {});
  vi.stubGlobal('useHead', () => {});
  vi.stubGlobal('useRoute', () => ({ query }));
  vi.stubGlobal('navigateTo', navigateTo);
});
afterAll(() => vi.unstubAllGlobals());
beforeEach(() => {
  navigateTo.mockClear();
  query = {};
  document.cookie = `csrf_token=${CSRF}; path=/`;
});

function show(over: Partial<typeof ACCOUNT> = {}) {
  server.use(
    http.get(url('/api/account'), () => HttpResponse.json({ ...ACCOUNT, ...over })),
    http.get(url('/api/public/config'), () => HttpResponse.json({ googleSignIn: true })),
    http.get(url('/api/public/teams'), () => HttpResponse.json({ items: [] })),
  );
  const pinia = createPinia();
  setActivePinia(pinia);
  render(AccountPage, {
    global: { plugins: [pinia], components: { FormAlert }, stubs: { GoogleIcon: true, ProfileForm: true, PasswordForm: true, DeleteAccountDialog: true } },
  });
}

describe('Google sign-in on My account', () => {
  it('opens Google to link the account', async () => {
    server.use(http.post(url('/api/auth/google/link'), () => HttpResponse.json({ url: GOOGLE_URL })));
    show();
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Link Google' }));
    await vi.waitFor(() => expect(navigateTo).toHaveBeenCalledWith(GOOGLE_URL, { external: true }));
  });

  it('shows why linking could not start, and lets the player try again', async () => {
    server.use(http.post(url('/api/auth/google/link'), () => HttpResponse.json({ error: 'Too many attempts.' }, { status: 429 })));
    show();
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Link Google' }));
    expect(await screen.findByText('Too many attempts.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Link Google' }).hasAttribute('disabled')).toBe(false);
  });

  it('reports the result when Google sends the player back', async () => {
    query = { google: 'email' };
    show();
    expect(await screen.findByText('Not linked: that Google account has a different email.')).toBeTruthy();
  });

  it('says linked only while it is', async () => {
    query = { google: 'linked' };
    show({ google: { email: 'ana@example.com' } });
    expect(await screen.findByText('Google linked.')).toBeTruthy();
  });

  it('does not say linked once Google was unlinked again', async () => {
    query = { google: 'linked' };
    show();
    await screen.findByRole('button', { name: 'Link Google' });
    expect(screen.queryByText('Google linked.')).toBeNull();
  });

  it('asks a Google-only account to confirm before a password or deletion, and opens Google', async () => {
    server.use(http.post(url('/api/auth/google/confirm'), () => HttpResponse.json({ url: GOOGLE_URL })));
    show(GOOGLE_ONLY);
    const password = within(await screen.findByRole('region', { name: 'Set a password' }));
    const removal = within(screen.getByRole('region', { name: 'Delete account' }));
    expect(removal.getByRole('button', { name: 'Confirm with Google' })).toBeTruthy();
    expect(document.querySelector('password-form-stub, delete-account-dialog-stub')).toBeNull();
    await userEvent.setup().click(password.getByRole('button', { name: 'Confirm with Google' }));
    await vi.waitFor(() => expect(navigateTo).toHaveBeenCalledWith(GOOGLE_URL, { external: true }));
  });

  it('enables the Google buttons again when Back restores the page', async () => {
    server.use(http.post(url('/api/auth/google/confirm'), () => HttpResponse.json({ url: GOOGLE_URL })));
    show(GOOGLE_ONLY);
    await userEvent.setup().click((await screen.findAllByRole('button', { name: 'Confirm with Google' }))[0]!);
    await vi.waitFor(() => expect(navigateTo).toHaveBeenCalled());
    expect(screen.getAllByRole<HTMLButtonElement>('button', { name: 'Opening Google…' }).every((b) => b.disabled)).toBe(true);
    window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }));
    const buttons = await screen.findAllByRole<HTMLButtonElement>('button', { name: 'Confirm with Google' });
    expect(buttons.map((b) => b.disabled)).toEqual([false, false]);
  });

  it('shows a failed confirm where it was pressed', async () => {
    server.use(http.post(url('/api/auth/google/confirm'), () => HttpResponse.json({ error: 'Too many attempts.' }, { status: 429 })));
    show(GOOGLE_ONLY);
    const removal = within(await screen.findByRole('region', { name: 'Delete account' }));
    await userEvent.setup().click(removal.getByRole('button', { name: 'Confirm with Google' }));
    expect((await removal.findByRole('alert')).textContent).toBe('Too many attempts.');
    expect(screen.getAllByRole('alert')).toHaveLength(1);
  });

  it('opens both once confirmed, and says so only while it holds', async () => {
    query = { google: 'confirmed' };
    show({ ...GOOGLE_ONLY, googleConfirmed: true });
    expect(await screen.findByText(/Confirmed with Google/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Confirm with Google' })).toBeNull();
    expect(document.querySelector('password-form-stub')).not.toBeNull();
    expect(document.querySelector('delete-account-dialog-stub')).not.toBeNull();
  });

  it('does not say confirmed after the 10 minutes', async () => {
    query = { google: 'confirmed' };
    show(GOOGLE_ONLY);
    await screen.findAllByRole('button', { name: 'Confirm with Google' });
    expect(screen.queryByText(/Confirmed with Google/)).toBeNull();
  });

  it('offers admins no link', async () => {
    show({ role: 'ADMIN' });
    expect(await screen.findByText('Admin accounts sign in with their password, not Google.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Link Google' })).toBeNull();
  });
});
