import { http, HttpResponse } from 'msw';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SESSION_RETRY_MS, useSessionStore } from '~/stores/session';
import { CSRF, server, url } from './setup';

const USER = { id: 5, name: 'Nikos Galis', email: 'nikos@example.com', role: 'USER' };

describe('session check', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    document.cookie = `csrf_token=${CSRF}; path=/`;
    vi.useFakeTimers({ shouldAdvanceTime: true });
  });
  afterEach(() => vi.useRealTimers());

  it('takes a 401 as signed out', async () => {
    const signedOut = () => HttpResponse.json({ error: 'Not signed in.' }, { status: 401 });
    server.use(http.get(url('/api/auth/me'), signedOut), http.post(url('/api/auth/refresh'), signedOut));
    const session = useSessionStore();

    expect(await session.load()).toBeNull();
    expect(session.checked).toBe(true);
    expect(session.failed).toBe(false);
  });

  it('survives a single server error', async () => {
    let calls = 0;
    server.use(
      http.get(url('/api/auth/me'), () => (++calls === 1 ? HttpResponse.json({ error: 'Something went wrong.' }, { status: 500 }) : HttpResponse.json({ user: USER }))),
    );

    expect(await useSessionStore().load()).toEqual(USER);
  });

  it('stays undecided while the server fails, and asks again later', async () => {
    let down = true;
    server.use(
      http.get(url('/api/auth/me'), () => (down ? HttpResponse.json({ error: 'Something went wrong.' }, { status: 500 }) : HttpResponse.json({ user: USER }))),
    );
    const session = useSessionStore();

    expect(await session.load()).toBeNull();
    expect(session.checked).toBe(false);
    expect(session.failed).toBe(true);

    down = false;
    await vi.advanceTimersByTimeAsync(SESSION_RETRY_MS);
    await vi.waitFor(() => expect(session.user).toEqual(USER));
    expect(session.checked).toBe(true);
    expect(session.failed).toBe(false);
  });
});
