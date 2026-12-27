import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import { ApiError, apiRequest, setUnauthorizedHandler } from '~/composables/useApi';
import { CSRF, server, url } from './setup';

describe('player app API client', () => {
  it('fetches the CSRF cookie before the first POST from a page Nuxt rendered', async () => {
    let csrfHeader: string | null = null;
    server.use(
      http.get(url('/api/health'), () => {
        document.cookie = `csrf_token=${CSRF}; path=/`;
        return HttpResponse.json({ status: 'ok' });
      }),
      http.post(url('/api/auth/forgot'), ({ request }) => {
        csrfHeader = request.headers.get('x-csrf-token');
        return HttpResponse.json({ ok: true }, { status: 202 });
      }),
    );

    await apiRequest('/api/auth/forgot', { method: 'POST', body: { email: 'a@example.com' } });

    expect(csrfHeader).toBe(CSRF);
  });

  it('refreshes once for concurrent 401s, then retries', async () => {
    document.cookie = `csrf_token=${CSRF}; path=/`;
    let refreshed = false;
    let refreshCalls = 0;
    server.use(
      http.get(url('/api/account'), () =>
        refreshed ? HttpResponse.json({ id: 1 }) : HttpResponse.json({ error: 'Not signed in.' }, { status: 401 }),
      ),
      http.post(url('/api/auth/refresh'), () => {
        refreshCalls++;
        refreshed = true;
        return HttpResponse.json({ ok: true });
      }),
    );

    const results = await Promise.all([apiRequest('/api/account'), apiRequest('/api/account')]);

    expect(results).toEqual([{ id: 1 }, { id: 1 }]);
    expect(refreshCalls).toBe(1);
  });

  it('does not refresh after a failed sign-in, and keeps the error code', async () => {
    document.cookie = `csrf_token=${CSRF}; path=/`;
    const refresh = vi.fn();
    server.use(
      http.post(url('/api/auth/login'), () =>
        HttpResponse.json({ error: 'Not allowed.', code: 'SOME_REASON' }, { status: 403 }),
      ),
      http.post(url('/api/auth/refresh'), refresh),
    );

    const error = await apiRequest('/api/auth/login', { method: 'POST', body: {} }).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).code).toBe('SOME_REASON');
    expect(refresh).not.toHaveBeenCalled();
  });

  it('calls the unauthorized handler when the session cannot be refreshed', async () => {
    document.cookie = `csrf_token=${CSRF}; path=/`;
    const onUnauthorized = vi.fn();
    setUnauthorizedHandler(onUnauthorized);
    server.use(
      http.get(url('/api/account'), () => HttpResponse.json({ error: 'Not signed in.' }, { status: 401 })),
      http.post(url('/api/auth/refresh'), () => HttpResponse.json({ error: 'Session expired.' }, { status: 401 })),
    );

    await expect(apiRequest('/api/account')).rejects.toMatchObject({ status: 401 });
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
    setUnauthorizedHandler(() => {});
  });

  it('turns a network failure into a readable error', async () => {
    server.use(http.get(url('/api/public/teams'), () => HttpResponse.error()));

    await expect(apiRequest('/api/public/teams')).rejects.toMatchObject({ status: 0, message: expect.stringContaining('Could not reach') });
  });

  it('fetches the first CSRF cookie once for concurrent POSTs', async () => {
    let healthCalls = 0;
    const headers: Array<string | null> = [];
    server.use(
      http.get(url('/api/health'), async () => {
        healthCalls += 1;
        document.cookie = `csrf_token=${CSRF}; path=/`;
        return HttpResponse.json({ status: 'ok' });
      }),
      http.post(url('/api/contact'), ({ request }) => {
        headers.push(request.headers.get('x-csrf-token'));
        return HttpResponse.json({ ok: true });
      }),
    );

    await Promise.all([apiRequest('/api/contact', { method: 'POST', body: {} }), apiRequest('/api/contact', { method: 'POST', body: {} })]);

    expect(healthCalls).toBe(1);
    expect(headers).toEqual([CSRF, CSRF]);
  });

  it('sends a refused POST once more when the CSRF cookie changed meanwhile, and only then', async () => {
    const NEW = 'n'.repeat(43);
    document.cookie = `csrf_token=${CSRF}; path=/`;
    const headers: Array<string | null> = [];
    server.use(
      http.post(url('/api/contact'), ({ request }) => {
        const header = request.headers.get('x-csrf-token');
        headers.push(header);
        if (header === NEW) return HttpResponse.json({ ok: true });
        // A late response of another request replaced the cookie: the server refuses the old token.
        document.cookie = `csrf_token=${NEW}; path=/`;
        return HttpResponse.json({ error: 'Invalid or missing CSRF token. Reload the page and try again.' }, { status: 403 });
      }),
    );

    await expect(apiRequest('/api/contact', { method: 'POST', body: {} })).resolves.toEqual({ ok: true });
    expect(headers).toEqual([CSRF, NEW]);

    // Same cookie: a real refusal, not sent again.
    headers.length = 0;
    server.use(http.post(url('/api/contact'), ({ request }) => {
      headers.push(request.headers.get('x-csrf-token'));
      return HttpResponse.json({ error: 'Forbidden' }, { status: 403 });
    }));
    await expect(apiRequest('/api/contact', { method: 'POST', body: {} })).rejects.toMatchObject({ status: 403 });
    expect(headers).toEqual([NEW]);
  });

  it('sends a GET that got a server error once more, a POST never', async () => {
    document.cookie = `csrf_token=${CSRF}; path=/`;
    let gets = 0;
    let posts = 0;
    const failure = () => HttpResponse.json({ error: 'Something went wrong.' }, { status: 500 });
    server.use(
      http.get(url('/api/userteams'), () => (++gets === 1 ? failure() : HttpResponse.json({ teams: [] }))),
      http.post(url('/api/userteams'), () => {
        posts += 1;
        return failure();
      }),
    );

    await expect(apiRequest('/api/userteams')).resolves.toEqual({ teams: [] });
    await expect(apiRequest('/api/userteams', { method: 'POST', body: {} })).rejects.toMatchObject({ status: 500 });
    expect([gets, posts]).toEqual([2, 1]);
  });

  it('does not sign anyone out when the refresh itself fails', async () => {
    document.cookie = `csrf_token=${CSRF}; path=/`;
    const onUnauthorized = vi.fn();
    setUnauthorizedHandler(onUnauthorized);
    server.use(
      http.get(url('/api/account'), () => HttpResponse.json({ error: 'Not signed in.' }, { status: 401 })),
      http.post(url('/api/auth/refresh'), () => HttpResponse.json({ error: 'Something went wrong.' }, { status: 500 })),
    );

    await expect(apiRequest('/api/account')).rejects.toMatchObject({ status: 500 });
    expect(onUnauthorized).not.toHaveBeenCalled();
    setUnauthorizedHandler(() => {});
  });
});
