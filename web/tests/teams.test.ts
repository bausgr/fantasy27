import { screen, waitFor, within } from '@testing-library/vue';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import type { RoundsResponse, Team } from '@/api/types';
import { server } from './setup';
import { renderApp, signedIn, url } from './helpers';

const team = (code: string, name: string, locked = false): Team => ({
  code,
  name,
  abbreviatedName: null,
  editorialName: null,
  tvCode: null,
  countryCode: 'GRE',
  countryName: 'Greece',
  city: 'Piraeus',
  venueCode: null,
  address: null,
  website: null,
  ticketsUrl: null,
  twitterAccount: null,
  president: null,
  phone: null,
  crestUrl: null,
  locked,
  updatedAt: '2026-12-07T17:00:00.000Z',
});

describe('teams page', () => {
  it('edits a team, which locks it', async () => {
    signedIn();
    let current = team('OLY', 'Olympiacos Piraeus');
    let patch: unknown;
    server.use(
      http.get(url('/api/teams'), () => HttpResponse.json({ items: [current], total: 1, page: 1, pageSize: 20, pages: 1 })),
      http.patch(url('/api/teams/OLY'), async ({ request }) => {
        patch = await request.json();
        current = { ...current, name: 'Olympiacos', locked: true };
        return HttpResponse.json(current);
      }),
    );
    await renderApp('/teams');
    const user = userEvent.setup();

    expect(await screen.findByText('Olympiacos Piraeus')).toBeTruthy();
    expect(within(screen.getByRole('table')).getByText('Synced')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Edit Olympiacos Piraeus' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit team · OLY' });
    const name = within(dialog).getByLabelText(/^Name/);
    await user.clear(name);
    await user.type(name, 'Olympiacos');
    await user.click(within(dialog).getByRole('button', { name: 'Save team' }));

    expect(await within(screen.getByRole('table')).findByText('Locked')).toBeTruthy();
    expect(patch).toMatchObject({ name: 'Olympiacos', city: 'Piraeus', website: '' });
    expect(screen.getByRole('status').textContent).toContain('Olympiacos saved and locked.');
  });

  it('shows field errors from the API next to the field', async () => {
    signedIn();
    server.use(
      http.get(url('/api/teams'), () => HttpResponse.json({ items: [], total: 0, page: 1, pageSize: 20, pages: 1 })),
      http.post(url('/api/teams'), () =>
        HttpResponse.json({ error: 'Team OLY already exists.', fields: { code: ['Already in use.'] } }, { status: 409 }),
      ),
    );
    await renderApp('/teams');
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Add team' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add team' });
    await user.type(within(dialog).getByLabelText(/^Code/), 'OLY');
    await user.type(within(dialog).getByLabelText(/^Name/), 'Olympiacos');
    await user.click(within(dialog).getByRole('button', { name: 'Save team' }));

    expect((await within(dialog).findByRole('alert')).textContent).toContain('Team OLY already exists.');
    const code = within(dialog).getByLabelText(/^Code/);
    expect(code.getAttribute('aria-invalid')).toBe('true');
    expect(within(dialog).getByText('Already in use.')).toBeTruthy();
  });

  it('unlocks a locked team', async () => {
    signedIn();
    let current = team('OLY', 'Olympiacos Piraeus', true);
    server.use(
      http.get(url('/api/teams'), () => HttpResponse.json({ items: [current], total: 1, page: 1, pageSize: 20, pages: 1 })),
      http.post(url('/api/teams/OLY/unlock'), () => {
        current = { ...current, locked: false };
        return HttpResponse.json(current);
      }),
    );
    await renderApp('/teams');
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Unlock Olympiacos Piraeus' }));

    await waitFor(() => expect(within(screen.getByRole('table')).getByText('Synced')).toBeTruthy());
    expect(screen.queryByRole('button', { name: 'Unlock Olympiacos Piraeus' })).toBeNull();
  });

  it('shows the TV code, also on the other pages after an edit', async () => {
    signedIn();
    let current = { ...team('MAD', 'Real Madrid'), tvCode: 'RMA' };
    const rounds: RoundsResponse = {
      season: 'E2026',
      items: [],
      unassigned: [{ gameCode: 'E2026_150', gameday: 16, homeCode: 'MAD', awayCode: 'XYZ', tipOffAt: null, date: '2026-12-09' }],
    };
    server.use(
      http.get(url('/api/teams'), () => HttpResponse.json({ items: [current], total: 1, page: 1, pageSize: 20, pages: 1 })),
      http.patch(url('/api/teams/MAD'), () => {
        current = { ...current, tvCode: 'RMB', locked: true };
        return HttpResponse.json(current);
      }),
      http.get(url('/api/rounds'), () => HttpResponse.json(rounds)),
    );
    const { router } = await renderApp('/rounds');
    const user = userEvent.setup();
    // A club that isn't in the list keeps its code.
    expect(await screen.findByText(/RMA – XYZ/)).toBeTruthy();

    await router.push('/teams');
    expect(await screen.findByRole('cell', { name: 'RMA' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Edit Real Madrid' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit team · RMA' });
    await user.click(within(dialog).getByRole('button', { name: 'Save team' }));
    expect(await screen.findByRole('cell', { name: 'RMB' })).toBeTruthy();

    await router.push('/rounds');
    expect(await screen.findByText(/RMB – XYZ/)).toBeTruthy();
    expect(screen.queryByText(/MAD/)).toBeNull();
  });
});
