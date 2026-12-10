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
        HttpResponse.json({ error: 'Verify your email first.', code: 'EMAIL_NOT_VERIFIED' }, { status: 403 }),
      ),
      http.post(url('/api/auth/refresh'), refresh),
    );

    const error = await apiRequest('/api/auth/login', { method: 'POST', body: {} }).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).code).toBe('EMAIL_NOT_VERIFIED');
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
});
