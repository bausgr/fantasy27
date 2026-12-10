import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import { api, ApiError, setUnauthorizedHandler } from '@/api/client';
import { server } from './setup';
import { CSRF, url } from './helpers';

describe('api client', () => {
  it('refreshes the session once for concurrent 401s, then retries', async () => {
    document.cookie = `csrf_token=${CSRF}; path=/`;
    let refreshed = false;
    let refreshCalls = 0;
    server.use(
      http.get(url('/api/teams'), () =>
        refreshed ? HttpResponse.json({ ok: true }) : HttpResponse.json({ error: 'Not signed in.' }, { status: 401 }),
      ),
      http.post(url('/api/auth/refresh'), ({ request }) => {
        refreshCalls++;
        expect(request.headers.get('x-csrf-token')).toBe(CSRF);
        refreshed = true;
        return HttpResponse.json({ ok: true });
      }),
    );

    const results = await Promise.all([api('/api/teams'), api('/api/teams'), api('/api/teams')]);

    expect(results).toEqual([{ ok: true }, { ok: true }, { ok: true }]);
    expect(refreshCalls).toBe(1);
  });

  it('calls the unauthorized handler when the refresh fails', async () => {
    const onUnauthorized = vi.fn();
    setUnauthorizedHandler(onUnauthorized);
    server.use(
      http.get(url('/api/players'), () => HttpResponse.json({ error: 'Not signed in.' }, { status: 401 })),
      http.post(url('/api/auth/refresh'), () => HttpResponse.json({ error: 'Session expired.' }, { status: 401 })),
      http.get(url('/api/health'), () => HttpResponse.json({ status: 'ok' })),
    );

    await expect(api('/api/players')).rejects.toBeInstanceOf(ApiError);
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
  });

  it('turns a 400 into an ApiError with field errors', async () => {
    document.cookie = `csrf_token=${CSRF}; path=/`;
    server.use(
      http.post(url('/api/games'), () =>
        HttpResponse.json({ error: 'Please check the form.', fields: { date: ['Use the format YYYY-MM-DD.'] } }, { status: 400 }),
      ),
    );

    const error = await api('/api/games', { method: 'POST', body: {} }).catch((err: unknown) => err);

    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).fields).toEqual({ date: ['Use the format YYYY-MM-DD.'] });
  });
});
