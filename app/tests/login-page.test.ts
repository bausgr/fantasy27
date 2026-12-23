import { render, screen } from '@testing-library/vue';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { createPinia, setActivePinia } from 'pinia';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import FormAlert from '~/components/FormAlert.vue';
import FormField from '~/components/FormField.vue';
import PasswordInput from '~/components/PasswordInput.vue';
import StatusNote from '~/components/StatusNote.vue';
import LoginPage from '~/pages/login.vue';
import { useSessionStore } from '~/stores/session';
import { CSRF, server, url } from './setup';

const USER = { id: 5, name: 'Nikos Galis', email: 'nikos@example.com', role: 'USER' };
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
  server.use(http.get(url('/api/public/config'), () => HttpResponse.json({ googleSignIn: false })));
});

async function signIn(answer: () => Response) {
  server.use(http.post(url('/api/auth/login'), answer));
  const pinia = createPinia();
  setActivePinia(pinia);
  // Nuxt auto-imports these on the page; register them by hand here.
  render(LoginPage, { global: { plugins: [pinia], components: { FormAlert, FormField, PasswordInput, StatusNote }, stubs: { GoogleButton: true } } });
  const user = userEvent.setup();
  await user.type(screen.getByLabelText('Email'), 'Nikos@Example.com');
  await user.type(screen.getByLabelText('Password'), 'Hoops#2026');
  await user.click(screen.getByRole('button', { name: 'Sign in' }));
  return user;
}

describe('sign-in page', () => {
  it('signs in and shows no note about verifying', async () => {
    await signIn(() => HttpResponse.json({ user: USER }));
    await vi.waitFor(() => expect(navigateTo).toHaveBeenCalled());
    expect(useSessionStore().user).toEqual(USER);
    expect(screen.queryByText(/Verify your email first/)).toBeNull();
  });

  it('after any refused sign-in, explains verifying and sends the link again', async () => {
    let resent: unknown;
    server.use(
      http.post(url('/api/auth/resend-verification'), async ({ request }) => {
        resent = await request.json();
        return HttpResponse.json({ ok: true }, { status: 202 });
      }),
    );
    const user = await signIn(() => HttpResponse.json({ error: 'Incorrect email or password.' }, { status: 401 }));

    expect((await screen.findByRole('alert')).textContent).toBe('Incorrect email or password.');
    expect(screen.getByText(/Just signed up\? Verify your email first/)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Send the link again' }));
    // Says nothing about whether this address has an account.
    expect(await screen.findByText('If that address still needs verifying, a new link is on its way.')).toBeTruthy();
    expect(resent).toEqual({ email: 'nikos@example.com' });
  });

  it('explains what to do when Google cannot confirm the address', async () => {
    query = { error: 'google-link' };
    await signIn(() => HttpResponse.json({ user: USER }));
    expect(screen.getByText(/can’t confirm that this email address.*then link Google on My account/)).toBeTruthy();
  });

  it('shows only the error when sign-in fails for another reason', async () => {
    await signIn(() => HttpResponse.json({ error: 'Too many sign-in attempts. Try again in 15 minutes.' }, { status: 429 }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/Too many sign-in attempts/);
    expect(screen.queryByText(/Verify your email first/)).toBeNull();
  });
});
