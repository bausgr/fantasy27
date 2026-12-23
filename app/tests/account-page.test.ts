import { render, screen } from '@testing-library/vue';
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
};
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

  it('offers admins no link', async () => {
    show({ role: 'ADMIN' });
    expect(await screen.findByText('Admin accounts sign in with their password, not Google.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Link Google' })).toBeNull();
  });
});
