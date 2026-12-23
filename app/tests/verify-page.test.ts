import { render, screen } from '@testing-library/vue';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { createPinia, setActivePinia } from 'pinia';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import FormAlert from '~/components/FormAlert.vue';
import FormField from '~/components/FormField.vue';
import StatusNote from '~/components/StatusNote.vue';
import VerifyPage from '~/pages/verify.vue';
import { useSessionStore } from '~/stores/session';
import { CSRF, server, url } from './setup';

const TOKEN = 'v'.repeat(43);
const RESET = 'r'.repeat(43);
const USER = { id: 5, name: 'Nikos Galis', email: 'nikos@example.com', role: 'USER' };
const replace = vi.fn(async () => {});
const navigateTo = vi.fn(async () => {});
let query: Record<string, unknown> = {};

// Nuxt helpers the page uses; the Nuxt runtime isn't loaded in these tests.
beforeAll(() => {
  vi.stubGlobal('definePageMeta', () => {});
  vi.stubGlobal('useHead', () => {});
  vi.stubGlobal('useRoute', () => ({ query }));
  vi.stubGlobal('useRouter', () => ({ replace }));
  vi.stubGlobal('navigateTo', navigateTo);
});
afterAll(() => vi.unstubAllGlobals());
beforeEach(() => {
  query = { token: TOKEN };
  navigateTo.mockClear();
  document.cookie = `csrf_token=${CSRF}; path=/`;
});

function show() {
  const pinia = createPinia();
  setActivePinia(pinia);
  // Nuxt auto-imports these on the page; register them by hand here.
  render(VerifyPage, { global: { plugins: [pinia], components: { FormAlert, FormField, StatusNote } } });
  return useSessionStore();
}

function answerVerify(...answers: (() => Response)[]) {
  const calls: unknown[] = [];
  server.use(
    http.post(url('/api/auth/verify'), async ({ request }) => {
      calls.push(await request.json());
      return (answers[calls.length - 1] ?? answers.at(-1)!)();
    }),
  );
  return calls;
}

describe('verify page', () => {
  it('signs in the browser that signed up', async () => {
    const calls = answerVerify(() => HttpResponse.json({ user: USER }));
    const session = show();

    expect(await screen.findByText("Your account is active and you're signed in.")).toBeTruthy();
    expect(calls).toEqual([{ token: TOKEN }]);
    expect(replace).toHaveBeenCalledWith({ query: {} });
    expect(session.user).toEqual(USER);
    expect(screen.getByRole('link', { name: 'Continue' }).getAttribute('href')).toBe('/welcome');
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Email verified' }));
  });

  it('in another browser, asks for a password with the one-time token and signs in once it is saved', async () => {
    answerVerify(() => HttpResponse.json({ verified: true, resetToken: RESET, email: 'nikos@example.com' }));
    let reset: unknown;
    server.use(
      http.post(url('/api/auth/reset'), async ({ request }) => {
        reset = await request.json();
        return HttpResponse.json({ user: USER });
      }),
    );
    const user = userEvent.setup();
    const session = show();

    expect(await screen.findByText(/choose your password now/)).toBeTruthy();
    // Whose account it is: the link may be somebody else's, passed on to take the account back later.
    expect(screen.getByText(/This account belongs to/).textContent).toMatch(/nikos@example\.com.*Not your address\? Close this page/s);
    expect(session.user).toBeNull();
    expect(screen.getByRole('form', { name: 'Email verified' })).toBeTruthy();

    await user.type(screen.getByLabelText('Password'), 'Hoops#2026');
    await user.type(screen.getByLabelText('Repeat password'), 'Hoops#2027');
    await user.click(screen.getByRole('button', { name: 'Save and sign in' }));
    expect(await screen.findByText('The passwords do not match.')).toBeTruthy();
    expect(reset).toBeUndefined();

    await user.clear(screen.getByLabelText('Repeat password'));
    await user.type(screen.getByLabelText('Repeat password'), 'Hoops#2026');
    await user.click(screen.getByRole('button', { name: 'Save and sign in' }));
    await vi.waitFor(() => expect(navigateTo).toHaveBeenCalledWith('/welcome'));
    expect(reset).toEqual({ token: RESET, password: 'Hoops#2026' });
    expect(session.user).toEqual(USER);
  });

  it('offers sign-in when the set-password token has run out, or none was given', async () => {
    answerVerify(() => HttpResponse.json({ verified: true, resetToken: RESET, email: 'nikos@example.com' }));
    server.use(http.post(url('/api/auth/reset'), () => HttpResponse.json({ error: 'This link no longer works.' }, { status: 400 })));
    const user = userEvent.setup();
    show();

    await user.type(await screen.findByLabelText('Password'), 'Hoops#2026');
    await user.type(screen.getByLabelText('Repeat password'), 'Hoops#2026');
    await user.click(screen.getByRole('button', { name: 'Save and sign in' }));

    expect(await screen.findByText('Your account is active. Sign in to continue.')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Sign in' }).getAttribute('href')).toBe('/login');
    expect(screen.getByRole('link', { name: 'Set a new one' }).getAttribute('href')).toBe('/forgot-password');
  });

  it('shows the expired state for a dead link, and resends a link from there', async () => {
    answerVerify(() => HttpResponse.json({ error: 'This link no longer works.' }, { status: 400 }));
    let resent: unknown;
    server.use(
      http.post(url('/api/auth/resend-verification'), async ({ request }) => {
        resent = await request.json();
        return HttpResponse.json({ ok: true }, { status: 202 });
      }),
    );
    const user = userEvent.setup();
    show();

    expect(await screen.findByRole('heading', { name: 'This link no longer works' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Send a new link' }));
    expect(await screen.findByText('Enter an email like name@example.com.')).toBeTruthy();
    expect(resent).toBeUndefined();

    await user.type(screen.getByLabelText('Email address'), 'nikos@example.com');
    await user.click(screen.getByRole('button', { name: 'Send a new link' }));
    expect(await screen.findByText(/a new link is on its way/)).toBeTruthy();
    expect(resent).toEqual({ email: 'nikos@example.com' });
  });

  it('shows the expired state without asking the API when the address has no token', async () => {
    query = {};
    const calls = answerVerify(() => HttpResponse.json({ user: USER }));
    show();

    expect(await screen.findByRole('heading', { name: 'This link no longer works' })).toBeTruthy();
    expect(calls).toHaveLength(0);
  });

  it('keeps the token after a server error and verifies on Try again', async () => {
    const calls = answerVerify(
      () => HttpResponse.json({ error: 'Something went wrong on our side.' }, { status: 500 }),
      () => HttpResponse.json({ user: USER }),
    );
    const user = userEvent.setup();
    show();

    expect(await screen.findByRole('heading', { name: "We couldn't verify your email yet" })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText("Your account is active and you're signed in.")).toBeTruthy();
    expect(calls).toEqual([{ token: TOKEN }, { token: TOKEN }]);
  });
});
