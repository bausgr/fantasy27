import { render, screen } from '@testing-library/vue';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { createPinia, setActivePinia } from 'pinia';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import CreateTeamPage from '~/pages/create-team.vue';
import { CSRF, server, url } from './setup';

const navigateTo = vi.fn(async () => {});
beforeAll(() => {
  vi.stubGlobal('definePageMeta', () => {});
  vi.stubGlobal('useHead', () => {});
  vi.stubGlobal('navigateTo', navigateTo);
});
afterAll(() => vi.unstubAllGlobals());
beforeEach(() => {
  setActivePinia(createPinia());
  navigateTo.mockClear();
});

const list = (items: unknown[]) => ({
  items,
  maxTeams: 2,
  totalTeams: 155618, newTeamBudget: 101.2,
  roundsPlayed: 4, // the server's count; Round numbers can have gaps
  joiningRound: { number: 7, name: 'Round 5' },
  budget: 100,
  lateJoinPerRound: 0.3,
  maxPerClub: 4,
});
const TEAM = { id: 9, teamNumber: 1, name: 'Galis Fans', favouriteTeamCode: 'OLY', bank: 0, value: 100, saved: true };

function show(items: unknown[] = [], created?: (body: unknown) => Response) {
  let current = items;
  server.use(
    http.get(url('/api/userteams'), () => HttpResponse.json(list(current))),
    http.get(url('/api/public/teams'), () => HttpResponse.json({ items: [{ code: 'OLY', name: 'Olympiacos' }, { code: 'PAN', name: 'Panathinaikos' }] })),
    http.post(url('/api/userteams'), async ({ request }) => {
      const body = await request.json();
      const res = created?.(body) ?? HttpResponse.json({ id: 12 }, { status: 201 });
      if (res.status === 201) current = [...current, { ...TEAM, id: 12 }];
      return res;
    }),
  );
  document.cookie = `csrf_token=${CSRF}; path=/`;
  render(CreateTeamPage, { global: { plugins: [createPinia()] } });
}

describe('create team', () => {
  it('shows the late-join budget, checks the form, then opens the new team', async () => {
    const user = userEvent.setup();
    let sent: unknown;
    show([TEAM], (body) => {
      sent = body;
      return HttpResponse.json({ id: 12 }, { status: 201 });
    });

    expect(await screen.findByText('101.2')).toBeTruthy();
    expect(screen.getByText('Joining in Round 5')).toBeTruthy();
    expect(screen.getByText('100.0 + 0.3 × 4 Rounds played')).toBeTruthy();
    expect(screen.getByText(/1 of 2 teams used/)).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Next: pick your players' }));
    expect(screen.getByText('Use at least 3 characters.')).toBeTruthy();
    expect(document.activeElement?.id).toBe('team-name');

    await user.type(screen.getByLabelText('Team name'), 'Reds');
    await user.selectOptions(await screen.findByLabelText('Favourite team'), 'OLY');
    await user.click(screen.getByRole('button', { name: 'Next: pick your players' }));
    await vi.waitFor(() => expect(navigateTo).toHaveBeenCalledWith('/team/12/roster'));
    expect(sent).toEqual({ name: 'Reds', favouriteTeamCode: 'OLY' });
  });

  it('shows a taken name next to the field', async () => {
    const user = userEvent.setup();
    show([], () => HttpResponse.json({ error: 'Check the form.', fields: { name: ['This team name is taken.'] } }, { status: 400 }));

    await user.type(await screen.findByLabelText('Team name'), 'Galis Fans');
    await user.selectOptions(await screen.findByLabelText('Favourite team'), 'PAN');
    await user.click(screen.getByRole('button', { name: 'Next: pick your players' }));
    expect(await screen.findByText('This team name is taken.')).toBeTruthy();
    expect(navigateTo).not.toHaveBeenCalled();
  });

  it('stops at the team limit', async () => {
    show([TEAM, { ...TEAM, id: 10, teamNumber: 2, name: 'Second' }]);

    expect(await screen.findByText('You already have 2 teams, the most a player can have.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Next: pick your players' })).toBeNull();
  });
});
