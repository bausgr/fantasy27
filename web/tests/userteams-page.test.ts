import { screen, within } from '@testing-library/vue';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import type { UserteamDetail, UserteamRow } from '@/api/types';
import { server } from './setup';
import { renderApp, signedIn, url } from './helpers';

const row: UserteamRow = {
  id: 9,
  name: 'Galis Fans',
  teamNumber: 1,
  user: { id: 5, name: 'Nikos Galis', email: 'nikos@example.com' },
  complete: true,
  joinedRound: 16,
  bank: 0.1,
  value: 112.1,
  seasonScore: 312.4,
  globalRank: 7,
  roundScore: 88.1,
  roundRank: 3,
  createdAt: '2026-12-11T08:00:00.000Z',
};
const player = (id: number, surname: string, position: string, teamCode: string, price: number) => ({
  id,
  code: `P${id}`,
  surname,
  firstName: 'X',
  position,
  teamCode,
  teamName: `${teamCode} Club`,
  price,
  active: id !== 4,
});
const detail: UserteamDetail = {
  ...row,
  seasonCode: 'E2026',
  favouriteTeam: 'Olympiacos',
  firstSavedAt: '2026-12-11T09:00:00.000Z',
  budget: 104.5,
  formation: '2-2-1',
  captainPlayerId: 1,
  version: 3,
  slots: [
    { slot: 4, role: 'BENCH', price: 6.1, player: player(4, 'BENCHMAN', 'G', 'PAN', 6.1) },
    { slot: 1, role: 'STARTER', price: 12.2, player: player(1, 'VEZENKOV', 'F', 'OLY', 12.2) },
    { slot: 3, role: 'SIXTH', price: 9, player: player(3, 'SIXTHMAN', 'G', 'RMB', 9) },
  ],
  currentRound: { number: 16, tradesUsed: 2 },
};
const page = <T>(items: T[]) => ({ items, total: items.length, page: 1, pageSize: 20, pages: 1 });

describe('userteams page', () => {
  it('lists the season\'s teams, searches, and opens one read-only', async () => {
    signedIn();
    const queries: string[] = [];
    server.use(
      http.get(url('/api/admin-userteams'), ({ request }) => {
        queries.push(new URL(request.url).search);
        return HttpResponse.json(page([row]));
      }),
      http.get(url('/api/admin-userteams/9'), () => HttpResponse.json(detail)),
    );
    await renderApp('/userteams');
    const user = userEvent.setup();

    expect(await screen.findByText('Galis Fans')).toBeTruthy();
    expect(queries[0]).toContain('season=');
    await user.selectOptions(screen.getByLabelText('Saved'), 'false');
    await screen.findByText('Galis Fans');
    expect(queries.at(-1)).toContain('complete=false');

    await user.click(screen.getByRole('button', { name: 'Open Galis Fans' }));
    const panel = await screen.findByRole('region', { name: 'Galis Fans' });
    expect(within(panel).getByText('112.1')).toBeTruthy();
    expect(within(panel).getByText('2 trades used')).toBeTruthy();
    // Starters first, then the 6th man, then the bench; captain and inactive players are marked.
    const rows = within(panel).getAllByRole('row').slice(1);
    expect(rows.map((r) => r.textContent)).toEqual([
      expect.stringContaining('VEZENKOV'),
      expect.stringContaining('SIXTHMAN'),
      expect.stringContaining('BENCHMAN'),
    ]);
    expect(within(rows[0]!).getByText('Captain')).toBeTruthy();
    expect(within(rows[2]!).getByText('Inactive')).toBeTruthy();
    // Read-only: no editing controls.
    expect(within(panel).queryByRole('button')).toBeNull();
  });
});
