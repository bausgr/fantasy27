import { screen, waitFor, within } from '@testing-library/vue';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import type { LeagueRow } from '@/api/types';
import { server } from './setup';
import { renderApp, signedIn, url } from './helpers';

const league = (over: Partial<LeagueRow>): LeagueRow => ({
  id: 1,
  name: 'Greek Hoops',
  visibility: 'PUBLIC',
  owner: { id: 5, name: 'Eleni P.', email: 'eleni@example.com' },
  firstRound: 18,
  teams: 14991,
  maxTeams: null,
  state: 'STARTED',
  createdAt: '2026-12-11T08:00:00.000Z',
  ...over,
});

/** A small server: keeps the rows, records the queries and the writes. */
function setUp(rows: LeagueRow[]) {
  signedIn();
  const queries: URLSearchParams[] = [];
  const writes: { method: string; id: string; body?: unknown }[] = [];
  server.use(
    http.get(url('/api/admin-leagues'), ({ request }) => {
      queries.push(new URL(request.url).searchParams);
      return HttpResponse.json({ items: rows, total: rows.length, page: 1, pageSize: 20, pages: 1 });
    }),
    http.patch(url('/api/admin-leagues/:id'), async ({ request, params }) => {
      const body = (await request.json()) as { name?: string; hidden?: boolean };
      writes.push({ method: 'PATCH', id: String(params['id']), body });
      rows = rows.map((r) => (String(r.id) !== params['id'] ? r : { ...r, name: body.name ?? r.name, state: body.hidden === undefined ? r.state : body.hidden ? 'HIDDEN' : 'STARTED' }));
      return new HttpResponse(null, { status: 204 });
    }),
    http.delete(url('/api/admin-leagues/:id'), ({ params }) => {
      writes.push({ method: 'DELETE', id: String(params['id']) });
      rows = rows.filter((r) => String(r.id) !== params['id']);
      return new HttpResponse(null, { status: 204 });
    }),
  );
  return { queries, writes };
}

describe('leagues page', () => {
  it('lists the leagues, searches and filters by type', async () => {
    const { queries } = setUp([league({}), league({ id: 2, name: 'Thursday Night Crew', visibility: 'PRIVATE', owner: null, teams: 9, maxTeams: 12, firstRound: 22, state: 'OPEN' })]);
    await renderApp('/leagues');
    const row = (await screen.findByText('Greek Hoops')).closest('tr')!;
    for (const text of ['Eleni P.', 'eleni@example.com', 'Public', '14,991', 'Round 18', 'Started']) expect(within(row).getByText(text)).toBeTruthy();
    const other = screen.getByText('Thursday Night Crew').closest('tr')!;
    for (const text of ['Private', 'of 12', 'Not started']) expect(within(other).getByText(text)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Leagues' }).getAttribute('aria-current')).toBe('page');

    const user = userEvent.setup();
    await user.type(screen.getByLabelText('Search'), 'crew');
    await user.selectOptions(screen.getByLabelText('Type'), 'Private');
    await user.selectOptions(screen.getByLabelText('Order'), 'Most teams');
    await waitFor(() => {
      const last = queries.at(-1)!;
      expect([last.get('search'), last.get('visibility'), last.get('sort')]).toEqual(['crew', 'PRIVATE', 'teams']);
    });
  });

  it('renames a league and shows why a name is refused', async () => {
    const { writes } = setUp([league({})]);
    await renderApp('/leagues');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Rename Greek Hoops' }));
    const field = screen.getByLabelText<HTMLInputElement>(/^Name/);
    expect(field.value).toBe('Greek Hoops');

    server.use(
      http.patch(url('/api/admin-leagues/1'), () => HttpResponse.json({ error: 'Please check the form.', fields: { name: ['This name is taken.'] } }, { status: 400 }), { once: true }),
    );
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('This name is taken.')).toBeTruthy();

    await user.clear(field);
    await user.type(field, 'Hellas Hoops');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByRole('button', { name: 'Rename Hellas Hoops' })).toBeTruthy();
    expect(writes).toEqual([{ method: 'PATCH', id: '1', body: { name: 'Hellas Hoops' } }]);
  });

  it('hides a public league and shows it again; a private one has no Hide', async () => {
    const { writes } = setUp([league({}), league({ id: 2, name: 'Thursday Night Crew', visibility: 'PRIVATE' })]);
    await renderApp('/leagues');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Hide Greek Hoops' }));
    expect(await screen.findByText('Hidden')).toBeTruthy();
    await user.click(await screen.findByRole('button', { name: 'Show Greek Hoops' }));
    expect(await screen.findByRole('button', { name: 'Hide Greek Hoops' })).toBeTruthy();
    expect(writes.map((w) => w.body)).toEqual([{ hidden: true }, { hidden: false }]);
    expect(screen.queryByRole('button', { name: 'Hide Thursday Night Crew' })).toBeNull();
  });

  it('says why a league could not be hidden', async () => {
    setUp([league({})]);
    server.use(http.patch(url('/api/admin-leagues/1'), () => HttpResponse.json({ error: 'A season simulation is in progress.' }, { status: 409 })));
    await renderApp('/leagues');
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Hide Greek Hoops' }));
    expect(await screen.findByText('A season simulation is in progress.')).toBeTruthy();
  });

  it('asks before it deletes', async () => {
    const { writes } = setUp([league({ teams: 1 })]);
    await renderApp('/leagues');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Delete Greek Hoops' }));
    const dialog = screen.getByRole('dialog', { name: 'Delete “Greek Hoops”?' });
    expect(within(dialog).getByText(/disappears for its 1 team\./)).toBeTruthy();
    expect(writes).toEqual([]);
    await user.click(within(dialog).getByRole('button', { name: 'Delete league' }));
    expect(await screen.findByText('No leagues found.')).toBeTruthy();
    expect(writes).toEqual([{ method: 'DELETE', id: '1' }]);
  });
});
