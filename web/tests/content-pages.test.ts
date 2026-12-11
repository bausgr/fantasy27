import { screen, waitFor, within } from '@testing-library/vue';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import type { ContactMessage, ContentSection } from '@/api/types';
import { server } from './setup';
import { renderApp, signedIn, url } from './helpers';

const message = (over: Partial<ContactMessage> = {}): ContactMessage => ({
  id: 1,
  userId: null,
  name: 'Nikos Galis',
  email: 'nikos@example.com',
  topic: 'SCORE_OR_PRICE',
  message: 'My captain scored 20 but I got 18.',
  status: 'NEW',
  handledAt: null,
  handledBy: null,
  createdAt: '2026-12-11T08:00:00.000Z',
  user: null,
  handler: null,
  ...over,
});
const page = <T>(items: T[]) => ({ items, total: items.length, page: 1, pageSize: 20, pages: 1 });

describe('messages page', () => {
  it('opens a message, marks it handled and updates the nav badge', async () => {
    signedIn();
    let current = message();
    let newCount = 1;
    let patch: unknown;
    const queries: string[] = [];
    server.use(
      http.get(url('/api/contact-messages/new-count'), () => HttpResponse.json({ count: newCount })),
      http.get(url('/api/contact-messages'), ({ request }) => {
        queries.push(new URL(request.url).search);
        return HttpResponse.json(page([current]));
      }),
      http.patch(url('/api/contact-messages/1'), async ({ request }) => {
        patch = await request.json();
        current = { ...current, status: 'HANDLED', handledAt: '2026-12-11T09:00:00.000Z', handler: { id: 1, name: 'John Doe' } };
        newCount = 0;
        return HttpResponse.json(current);
      }),
    );
    await renderApp('/messages');
    const user = userEvent.setup();

    // New messages are listed first by default, and the nav shows how many.
    expect(await screen.findByText('Nikos Galis')).toBeTruthy();
    expect(queries[0]).toContain('status=NEW');
    const nav = screen.getByRole('link', { name: /Messages/ });
    await waitFor(() => expect(nav.textContent).toContain('1 new'));

    await user.click(screen.getByRole('button', { name: 'Open the message from Nikos Galis' }));
    const detail = screen.getByRole('region', { name: 'A wrong score or price' });
    expect(within(detail).getByText('My captain scored 20 but I got 18.')).toBeTruthy();
    expect(within(detail).getByRole('link', { name: 'Reply by email' }).getAttribute('href')).toMatch(/^mailto:nikos@example\.com\?subject=/);

    await user.click(within(detail).getByRole('button', { name: 'Mark handled' }));
    expect(patch).toEqual({ status: 'HANDLED' });
    await waitFor(() => expect(within(detail).getByText(/by John Doe/)).toBeTruthy());
    await waitFor(() => expect(nav.textContent).not.toContain('new'));
    expect(within(detail).getByRole('button', { name: 'Reopen' })).toBeTruthy();
  });

  it('filters by topic and deletes after confirming', async () => {
    signedIn();
    let items = [message()];
    const queries: string[] = [];
    server.use(
      http.get(url('/api/contact-messages'), ({ request }) => {
        queries.push(new URL(request.url).search);
        return HttpResponse.json(page(items));
      }),
      http.delete(url('/api/contact-messages/1'), () => {
        items = [];
        return new HttpResponse(null, { status: 204 });
      }),
    );
    await renderApp('/messages');
    const user = userEvent.setup();
    await screen.findByText('Nikos Galis');

    await user.selectOptions(screen.getByLabelText('Topic'), 'PRIZES');
    await waitFor(() => expect(queries.at(-1)).toContain('topic=PRIZES'));

    await user.click(screen.getByRole('button', { name: 'Open the message from Nikos Galis' }));
    await user.click(screen.getByRole('button', { name: 'Delete' }));
    const confirm = await screen.findByRole('dialog', { name: 'Delete the message from Nikos Galis?' });
    await user.click(within(confirm).getByRole('button', { name: 'Delete' }));
    expect(await screen.findByText('No new messages.')).toBeTruthy();
  });
});

const section = (id: number, anchor: string, heading: string): ContentSection => ({
  id,
  page: 'rules',
  anchor,
  heading,
  body: `${heading} text with {budget}.`,
  sortOrder: id,
  updatedBy: null,
  createdAt: '2026-12-11T08:00:00.000Z',
  updatedAt: '2026-12-11T08:00:00.000Z',
  editor: null,
});

describe('rules text page', () => {
  it('moves a section down by saving the whole order', async () => {
    signedIn();
    let items = [section(1, 'play', 'How to play'), section(2, 'squad', 'Your squad'), section(3, 'scoring', 'Player scoring')];
    let order: unknown;
    server.use(
      http.get(url('/api/content-sections'), () => HttpResponse.json({ page: 'rules', items })),
      http.put(url('/api/content-sections/order'), async ({ request }) => {
        order = await request.json();
        const ids = (order as { ids: number[] }).ids;
        items = ids.map((id) => items.find((s) => s.id === id)!);
        return new HttpResponse(null, { status: 204 });
      }),
    );
    await renderApp('/rules');
    const user = userEvent.setup();
    await screen.findByText('How to play');

    expect((screen.getByRole('button', { name: 'Move How to play up' }) as HTMLButtonElement).disabled).toBe(true);
    await user.click(screen.getByRole('button', { name: 'Move How to play down' }));
    expect(order).toEqual({ page: 'rules', ids: [2, 1, 3] });
    await waitFor(() => {
      const rows = within(screen.getByRole('table')).getAllByRole('row').slice(1);
      expect(rows.map((r) => within(r).getByText(/^(How to play|Your squad|Player scoring)$/).textContent)).toEqual([
        'Your squad',
        'How to play',
        'Player scoring',
      ]);
    });
    expect(screen.getByRole('link', { name: 'Preview How to play (opens in a new tab)' }).getAttribute('href')).toBe('/rules#play');
  });

  it('adds a section and shows a duplicate anchor next to the field', async () => {
    signedIn();
    let posted: unknown;
    server.use(
      http.get(url('/api/content-sections'), () => HttpResponse.json({ page: 'rules', items: [section(1, 'play', 'How to play')] })),
      http.post(url('/api/content-sections'), async ({ request }) => {
        posted = await request.json();
        return HttpResponse.json({ error: 'Please check the form.', fields: { anchor: ['Another section on this page uses this anchor.'] } }, { status: 400 });
      }),
    );
    await renderApp('/rules');
    const user = userEvent.setup();
    await screen.findByText('How to play');

    await user.click(screen.getByRole('button', { name: 'Add section' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add section' });
    expect(within(dialog).getByText(/\{budget\}, \{maxPerClub\}/)).toBeTruthy();
    await user.type(within(dialog).getByLabelText(/^Heading/), 'Draft mode');
    await user.type(within(dialog).getByLabelText(/^Anchor/), 'play');
    await user.type(within(dialog).getByLabelText(/^Text/), 'Coming later.');
    await user.click(within(dialog).getByRole('button', { name: 'Save section' }));

    expect(posted).toEqual({ heading: 'Draft mode', anchor: 'play', body: 'Coming later.', page: 'rules' });
    expect(await within(dialog).findByText('Another section on this page uses this anchor.')).toBeTruthy();
  });
});
