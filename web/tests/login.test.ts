import { screen, waitFor } from '@testing-library/vue';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { server } from './setup';
import { ADMIN, CSRF, renderApp, url } from './helpers';

function signedOut() {
  document.cookie = `csrf_token=${CSRF}; path=/`;
  server.use(
    http.get(url('/api/auth/me'), () => HttpResponse.json({ error: 'Not signed in.' }, { status: 401 })),
    http.post(url('/api/auth/refresh'), () => HttpResponse.json({ error: 'Session expired.' }, { status: 401 })),
    http.get(url('/api/auth/demo'), () => HttpResponse.json({ error: 'Not found.' }, { status: 404 })),
  );
}

describe('sign-in', () => {
  it('sends a signed-out visitor to the sign-in page, keeping where they wanted to go', async () => {
    signedOut();
    const { router } = await renderApp('/players');

    expect(await screen.findByRole('heading', { name: 'Fantasy Land Admin' })).toBeTruthy();
    expect(router.currentRoute.value.query['redirect']).toBe('/players');
  });

  it('treats a player signed in to the game app as signed out here', async () => {
    signedOut();
    server.use(http.get(url('/api/auth/me'), () => HttpResponse.json({ user: { ...ADMIN, id: 9, role: 'USER' } })));
    const { router } = await renderApp('/users');

    expect(await screen.findByRole('heading', { name: 'Fantasy Land Admin' })).toBeTruthy();
    expect(router.currentRoute.value.name).toBe('login');
  });

  it("shows the server's error when the password is wrong", async () => {
    signedOut();
    server.use(http.post(url('/api/auth/login'), () => HttpResponse.json({ error: 'Incorrect email or password.' }, { status: 401 })));
    await renderApp('/login');
    const user = userEvent.setup();

    await user.type(await screen.findByLabelText(/Email/), 'admin@example.com');
    await user.type(screen.getByLabelText(/Password/), 'wrong-password');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    expect((await screen.findByRole('alert')).textContent).toContain('Incorrect email or password.');
  });

  it('signs in with the CSRF header and goes to the requested page', async () => {
    signedOut();
    let sent: { headers: Headers; body: unknown } | undefined;
    server.use(
      http.post(url('/api/auth/login'), async ({ request }) => {
        sent = { headers: request.headers, body: await request.json() };
        return HttpResponse.json({ user: ADMIN });
      }),
      http.get(url('/api/seasons'), () => HttpResponse.json(['E2026'])),
      http.get(url('/api/teams'), () => HttpResponse.json({ items: [], total: 0, page: 1, pageSize: 20, pages: 1 })),
    );
    const { router } = await renderApp('/login?redirect=/teams');
    const user = userEvent.setup();

    await user.type(await screen.findByLabelText(/Email/), 'admin@example.com');
    await user.type(screen.getByLabelText(/Password/), 'admin123');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    await waitFor(() => expect(router.currentRoute.value.path).toBe('/teams'));
    expect(sent?.headers.get('x-csrf-token')).toBe(CSRF);
    expect(sent?.body).toEqual({ email: 'admin@example.com', password: 'admin123', remember: false, area: 'admin' });
  });

  it('ignores a redirect to another site', async () => {
    signedOut();
    server.use(
      http.post(url('/api/auth/login'), () => HttpResponse.json({ user: ADMIN })),
      http.get(url('/api/seasons'), () => HttpResponse.json(['E2026'])),
      http.get(url('/api/dashboard'), () => HttpResponse.json({ error: 'not needed' }, { status: 500 })),
    );
    const { router } = await renderApp('/login?redirect=//evil.example');
    const user = userEvent.setup();

    await user.type(await screen.findByLabelText(/Email/), 'admin@example.com');
    await user.type(screen.getByLabelText(/Password/), 'admin123');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    await waitFor(() => expect(router.currentRoute.value.path).toBe('/'));
  });
});
