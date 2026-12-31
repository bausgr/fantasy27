// The News page's "Get EuroLeague news": starts the job, follows it, reloads the list and says what was added. And the
// switch and interval of the automatic runs.
import { screen, waitFor } from '@testing-library/vue';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import type { Job } from '@/api/types';
import { server } from './setup';
import { renderApp, signedIn, url } from './helpers';

const job = (over: Partial<Job> = {}): Job => ({
  id: 80,
  type: 'news-fetch',
  status: 'RUNNING',
  progress: 5,
  message: 'Reading the news page…',
  result: null,
  error: null,
  startedAt: '2026-12-25T10:00:00.000Z',
  finishedAt: null,
  createdAt: '2026-12-25T10:00:00.000Z',
  ...over,
});
const story = { id: 1, title: 'Guard out for two weeks', slug: 'guard-out-for-two-weeks', summary: 'Ankle.', body: 'Text', imageUrl: null, publishedAt: '2026-12-25T10:00:00.000Z', author: null };

const settings = (over: Record<string, unknown> = {}) => ({ id: 1, exists: true, newsFetchEnabled: false, newsFetchMinutes: 240, newsLastRunAt: null, newsError: null, ...over });

async function click(end: Partial<Job>) {
  signedIn();
  let started = 0;
  server.use(
    http.get(url('/api/news'), () => {
      const items = started && end.status === 'SUCCEEDED' ? [story] : [];
      return HttpResponse.json({ items, total: items.length, page: 1, pageSize: 20, pages: 1 });
    }),
    http.get(url('/api/game-settings'), () => HttpResponse.json(settings())),
    http.post(url('/api/news/fetch'), () => {
      started++;
      return HttpResponse.json(job(), { status: 202 });
    }),
    http.get(url('/api/jobs/80'), () => HttpResponse.json(job(end))),
  );
  await renderApp('/news');
  await screen.findByText('No news yet.');
  const button = screen.getByRole<HTMLButtonElement>('button', { name: 'Get EuroLeague news' });
  await userEvent.setup().click(button);
  await waitFor(() => expect(button.disabled).toBe(false));
  expect(started).toBe(1);
}

describe('Get EuroLeague news', () => {
  it('adds the items to the list and says how many', async () => {
    await click({ status: 'SUCCEEDED', progress: 100, result: { found: 15, skipped: 5, added: 1 } });
    expect(await screen.findByText('1 EuroLeague news item added.')).toBeTruthy();
    expect(await screen.findByText('Guard out for two weeks')).toBeTruthy();
  });
  it('says when there is nothing new', async () => {
    await click({ status: 'SUCCEEDED', progress: 100, result: { found: 15, skipped: 5, added: 0 } });
    expect(await screen.findByText('No new EuroLeague news.')).toBeTruthy();
  });
  it('shows why a run failed', async () => {
    await click({ status: 'FAILED', error: 'The news page looks different (no items found): nothing changed.' });
    expect(await screen.findByText('Could not get the EuroLeague news. Nothing was changed.')).toBeTruthy();
    expect(screen.getByText('The news page looks different (no items found): nothing changed.')).toBeTruthy();
  });
});

describe('EuroLeague news by itself', () => {
  const page = (stored: () => Record<string, unknown>) => {
    signedIn();
    server.use(
      http.get(url('/api/news'), () => HttpResponse.json({ items: [], total: 0, page: 1, pageSize: 20, pages: 1 })),
      http.get(url('/api/game-settings'), () => HttpResponse.json(stored())),
    );
  };

  it('saves the switch and the interval, and shows a field error', async () => {
    let stored = settings();
    page(() => stored);
    const patches: unknown[] = [];
    server.use(
      http.patch(url('/api/game-settings'), async ({ request }) => {
        const body = (await request.json()) as Record<string, unknown>;
        patches.push(body);
        if (body['newsFetchMinutes'] === 2) {
          return HttpResponse.json({ error: 'Please check the form.', fields: { newsFetchMinutes: ['Too small: expected number to be >=5'] } }, { status: 400 });
        }
        stored = settings(body);
        return HttpResponse.json(stored);
      }),
    );
    await renderApp('/news');
    const user = userEvent.setup();
    const minutes = await screen.findByLabelText<HTMLInputElement>('Every (minutes)');
    const on = screen.getByRole<HTMLInputElement>('checkbox', { name: /Run automatically/ });
    await waitFor(() => expect(minutes.value).toBe('240'));
    expect(on.checked).toBe(false);
    expect(screen.getByText('Last run: never')).toBeTruthy();

    await user.click(on);
    await user.clear(minutes);
    await user.type(minutes, '2');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Too small: expected number to be >=5')).toBeTruthy();
    await user.clear(minutes);
    await user.type(minutes, '120');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('EuroLeague news settings saved.')).toBeTruthy();
    expect(patches).toEqual([
      { newsFetchEnabled: true, newsFetchMinutes: 2 },
      { newsFetchEnabled: true, newsFetchMinutes: 120 },
    ]);
  });

  it('shows why the last run failed', async () => {
    page(() => settings({ newsLastRunAt: '2026-12-31T10:00:00.000Z', newsError: 'The news page answered HTTP 503.' }));
    await renderApp('/news');
    expect(await screen.findByText('The last run failed: The news page answered HTTP 503.')).toBeTruthy();
  });
});
