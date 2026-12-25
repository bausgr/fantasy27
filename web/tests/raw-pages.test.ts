// The five raw EuroLeague pages: rows can't be added by hand, "Fetch from EuroLeague" runs the matching sync part.
import { screen, waitFor } from '@testing-library/vue';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import type { SimPoint } from '@/api/types';
import { server } from './setup';
import { renderApp, signedIn, url } from './helpers';

const PAGES = [
  ['/teams', 'Raw teams', '/api/teams', 'teams'],
  ['/players', 'Raw players', '/api/players', 'rosters'],
  ['/rosters', 'Raw rosters', '/api/rosters', 'rosters'],
  ['/games', 'Raw games', '/api/games', 'games'],
  ['/stats', 'Raw player stats', '/api/stat-lines', 'stats'],
] as const;
const FETCH = { name: 'Fetch from EuroLeague' };

/** Every list empty; returns how often each was asked for. */
function serve(simulation: SimPoint | null = null) {
  signedIn();
  const loads: Record<string, number> = {};
  for (const path of ['/api/teams', '/api/players', '/api/rosters', '/api/games', '/api/stat-lines']) {
    server.use(
      http.get(url(path), () => {
        loads[path] = (loads[path] ?? 0) + 1;
        return HttpResponse.json({ items: [], total: 0, page: 1, pageSize: 20, pages: 1, simulation });
      }),
    );
  }
  return loads;
}

const job = (status: string, result: object | null = null) => ({
  id: 7, type: 'sync', status, progress: 100, message: null, result, error: status === 'FAILED' ? 'No answer' : null,
  createdAt: '2026-12-25T10:00:00.000Z', startedAt: null, finishedAt: null,
});

describe('raw EuroLeague pages', () => {
  it.each(PAGES)('%s: titled "%s", no adding, and the fetch reloads the list', async (path, title, list, part) => {
    const loads = serve();
    const started: string[] = [];
    server.use(
      http.post(url('/api/euroleague-sync/:part'), ({ params }) => {
        started.push(String(params['part']));
        return HttpResponse.json(job('RUNNING'), { status: 202 });
      }),
      http.get(url('/api/jobs/7'), () => HttpResponse.json(job('SUCCEEDED', { failed: [] }))),
    );
    await renderApp(path);
    expect(await screen.findByRole('heading', { level: 1, name: title })).toBeTruthy();
    expect(document.title).toContain(title);
    expect(screen.queryByRole('button', { name: /^Add / })).toBeNull();

    const button = await screen.findByRole('button', FETCH);
    await waitFor(() => expect(loads[list]).toBeGreaterThan(0));
    const before = loads[list]!;
    await userEvent.setup().click(button);
    expect(await screen.findByText(/: fetched\.$/)).toBeTruthy();
    expect(started).toEqual([part]);
    await waitFor(() => expect(loads[list]).toBeGreaterThan(before));
    expect(button.hasAttribute('disabled')).toBe(false);
  });

  it.each(PAGES)('%s: nothing can be fetched during a season simulation', async (path) => {
    serve({ round: 'Round 2', turn: 1 });
    await renderApp(path);
    await waitFor(() => expect(screen.getByRole('button', FETCH).hasAttribute('disabled')).toBe(true));
    expect(screen.getByText('Nothing can be fetched until the season simulation has ended.')).toBeTruthy();
  });

  it('says when some clubs could not be read, and when the job failed or is already running', async () => {
    serve();
    let result = job('SUCCEEDED', { failed: [{ item: 'club OLY roster', message: 'x' }] });
    server.use(
      http.post(url('/api/euroleague-sync/rosters'), () => HttpResponse.json(job('RUNNING'), { status: 202 })),
      http.get(url('/api/jobs/7'), () => HttpResponse.json(result)),
    );
    const { router } = await renderApp('/rosters');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', FETCH));
    expect(await screen.findByText(/fetched, but 1 could not be read/)).toBeTruthy();

    result = job('FAILED');
    await router.push('/players');
    await user.click(await screen.findByRole('button', FETCH));
    expect(await screen.findByText(/the fetch failed/)).toBeTruthy();

    server.use(http.post(url('/api/euroleague-sync/rosters'), () => HttpResponse.json({ error: 'Rosters is already running.' }, { status: 409 })));
    await user.click(screen.getByRole('button', FETCH));
    expect(await screen.findByText('Rosters is already running.')).toBeTruthy();
    expect(screen.getByRole('button', FETCH).hasAttribute('disabled')).toBe(false);
  });
});
