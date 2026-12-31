// The signed-in middleware: who is sent to sign in, and how on the first load of a server-rendered page.
import { http, HttpResponse } from 'msw';
import { createPinia, setActivePinia } from 'pinia';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { CSRF, server, url } from './setup';

const LOGIN = { path: '/login', query: { next: '/leagues/new?team=3' } };
const navigateTo = vi.fn(() => 'redirect');
const nuxtApp = { isHydrating: false, payload: { serverRendered: true } };
let run: () => Promise<unknown>;

// Nuxt helpers the middleware uses; the Nuxt runtime isn't loaded in these tests.
beforeAll(async () => {
  vi.stubGlobal('defineNuxtRouteMiddleware', (fn: unknown) => fn);
  vi.stubGlobal('useNuxtApp', () => nuxtApp);
  vi.stubGlobal('navigateTo', navigateTo);
  const middleware = (await import('~/middleware/signed-in')).default as unknown as (to: { fullPath: string }) => Promise<unknown>;
  run = () => middleware({ fullPath: '/leagues/new?team=3' });
});
afterAll(() => vi.unstubAllGlobals());
beforeEach(() => {
  setActivePinia(createPinia());
  navigateTo.mockClear();
  nuxtApp.isHydrating = false;
  document.cookie = `csrf_token=${CSRF}; path=/`;
});

function signedOut() {
  const refuse = () => HttpResponse.json({ error: 'Not signed in.' }, { status: 401 });
  server.use(http.get(url('/api/auth/me'), refuse), http.post(url('/api/auth/refresh'), refuse));
}

describe('signed-in middleware', () => {
  it('sends a visitor to sign in, inside the app when moving between pages', async () => {
    signedOut();
    expect(await run()).toBe('redirect');
    expect(navigateTo).toHaveBeenCalledExactlyOnceWith(LOGIN, { external: false, replace: false });
  });

  it('fetches the sign-in page from the server on the first load, so Vue never hydrates the wrong page', async () => {
    signedOut();
    nuxtApp.isHydrating = true;
    expect(await run()).toBe('redirect');
    expect(navigateTo).toHaveBeenCalledExactlyOnceWith(LOGIN, { external: true, replace: true });
  });

  it('lets a signed-in player through', async () => {
    server.use(http.get(url('/api/auth/me'), () => HttpResponse.json({ user: { id: 5, name: 'Nikos Galis', email: 'nikos@example.com', role: 'USER' } })));
    nuxtApp.isHydrating = true;
    expect(await run()).toBeUndefined();
    expect(navigateTo).not.toHaveBeenCalled();
  });

  it('stays when the check failed: a server error does not mean signed out', async () => {
    server.use(http.get(url('/api/auth/me'), () => HttpResponse.json({ error: 'Something went wrong.' }, { status: 500 })));
    nuxtApp.isHydrating = true;
    expect(await run()).toBeUndefined();
    expect(navigateTo).not.toHaveBeenCalled();
  });
});
