// The News page's "Get EuroLeague news": starts the job, follows it, reloads the list and says what was added.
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

async function click(end: Partial<Job>) {
  signedIn();
  let started = 0;
  server.use(
    http.get(url('/api/news'), () => {
      const items = started && end.status === 'SUCCEEDED' ? [story] : [];
      return HttpResponse.json({ items, total: items.length, page: 1, pageSize: 20, pages: 1 });
    }),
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
