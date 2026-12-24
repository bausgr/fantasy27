// The own team in a completed Round: its numbers, the read-only lineup with every player's points, and the Round menu.
import { cleanup, render, screen, within } from '@testing-library/vue';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { createPinia, setActivePinia } from 'pinia';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TeamPlayerView, TeamRound } from '@shared/userteams';
import { resetGameState } from '~/composables/useGameState';
import RoundPage from '~/pages/team/[teamId]/round/[roundNumber].vue';
import { CSRF, server, url } from './setup';

let params = { teamId: '7', roundNumber: '2' };
beforeAll(() => {
  vi.stubGlobal('definePageMeta', () => {});
  vi.stubGlobal('useHead', () => {});
  vi.stubGlobal('useRoute', () => ({ params }));
});
afterAll(() => vi.unstubAllGlobals());
beforeEach(() => {
  params = { teamId: '7', roundNumber: '2' };
  setActivePinia(createPinia());
  document.cookie = `csrf_token=${CSRF}; path=/`;
  server.use(
    http.get(url('/api/public/game-state'), () =>
      HttpResponse.json({ status: 'TRADES_OPEN', statusChangedAt: null, round: null, turn: null, liveGames: 0, firstGame: null, sponsor: null }),
    ),
  );
});
afterEach(() => {
  cleanup(); // unmount before the shared game state is reset
  resetGameState();
});

const p = (id: number, position: TeamPlayerView['position'], surname: string, over: Partial<TeamPlayerView> = {}): TeamPlayerView => ({
  id,
  code: `P${id}`,
  surname,
  firstName: 'TEST',
  position,
  teamCode: 'OLY',
  teamTag: 'OLY',
  teamName: 'Olympiacos',
  crestUrl: null,
  headshotUrl: null,
  price: 10,
  active: true,
  availabilityStatus: 'READY',
  availability: 'Ready',
  ...over,
});
const ROUND: TeamRound = {
  team: { id: 7, name: 'Galis Fans' },
  round: { number: 2, name: 'Round 2' },
  currentRound: 3,
  points: 138.5,
  rank: 2,
  tradesUsed: 3,
  creditsChange: -0.4,
  slots: [
    { slot: 1, position: 'G', role: 'STARTER', player: p(1, 'G', 'WALKUP', { hot: true }), base: null, points: null, dnp: false, earlier: { turns: [1], base: 15, points: 30, dnp: false }, roundPoints: 30, roundDnp: false },
    { slot: 9, position: 'C', role: 'STARTER', player: p(9, 'C', 'MILUTINOV'), base: null, points: null, dnp: false, earlier: null, roundPoints: null, roundDnp: false },
    { slot: 4, position: 'G', role: 'BENCH', player: p(4, 'G', 'LARENTZAKIS'), base: 4, points: 2, dnp: false, earlier: null, roundPoints: 2, roundDnp: false },
  ],
  captainPlayerId: 1,
  playedRounds: [{ number: 2, points: 138.5, rank: 2 }, { number: 1, points: 80.2, rank: 5 }],
};

describe('a past Round of my team', () => {
  it('shows the Round\'s numbers and every player\'s points, 0 for one without any', async () => {
    server.use(http.get(url('/api/userteams/7/rounds/2'), () => HttpResponse.json(ROUND)));
    render(RoundPage);

    expect((await screen.findByRole('heading', { level: 1 })).textContent).toBe('Galis Fans · Round 2');
    const numbers = [...document.querySelectorAll('dl > div:not([data-testid])')].map((d) => [d.querySelector('dt')!.textContent, d.querySelector('dd')!.textContent]);
    expect(numbers).toEqual([['FPT', '138.5'], ['Rank', '2nd'], ['Trades', '3'], ['Credits', '−0.4']]);
    const points = screen.getAllByTestId('token-points').map((t) => t.textContent?.replace(/\s+/g, ' ').trim());
    expect(points).toEqual(['Round points: 30.0FPT', 'Round points: 0.0FPT', 'Round points: 2.0FPT']);
    expect(screen.getByLabelText('Captain')).toBeTruthy();
    // Today's hot badge doesn't belong to a past Round, and nothing can be changed.
    expect(document.querySelector('[title^="Hot"]')).toBeNull();
    expect(screen.queryByRole('button', { name: /^Sell |^Swap |^Save / })).toBeNull();
  });

  it('goes to another Round, or back to the current one, from the Round menu', async () => {
    server.use(http.get(url('/api/userteams/7/rounds/2'), () => HttpResponse.json(ROUND)));
    render(RoundPage);
    await userEvent.setup().click(within(await screen.findByTestId('round-box')).getByRole('button'));

    const links = within(screen.getByRole('list', { name: 'Rounds' })).getAllByRole('link');
    expect(links.map((l) => l.getAttribute('href'))).toEqual(['/team/7/roster', '/team/7/round/2', '/team/7/round/1']);
    expect(links[0]!.textContent).toContain('Round 3');
  });

  it('says when the team has no such Round', async () => {
    params.roundNumber = '9';
    server.use(http.get(url('/api/userteams/7/rounds/9'), () => HttpResponse.json({ error: 'This team has no completed Round with that number.' }, { status: 404 })));
    render(RoundPage);
    expect(await screen.findByText('This team has no completed Round with that number.')).toBeTruthy();
  });

  it('asks the server for nothing when the address is not a Round', async () => {
    params.roundNumber = 'abc';
    render(RoundPage);
    expect(await screen.findByText('This Round does not exist.')).toBeTruthy();
  });
});
