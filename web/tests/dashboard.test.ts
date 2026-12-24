// The admin Dashboard: the note that its numbers stop at the simulated Turn shows only during a season simulation.
import { screen } from '@testing-library/vue';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import type { Dashboard } from '@/api/types';
import { server } from './setup';
import { renderApp, signedIn, url } from './helpers';

const dashboard = (over: Partial<Dashboard> = {}): Dashboard => ({
  season: 'E2026',
  simulation: null,
  game: { configured: true, seasonCode: 'E2026', status: 'TRADES_OPEN', statusChangedAt: null, nextLock: null },
  newMessages: 0,
  userteams: { total: 2, complete: 1 },
  scoreCheck: { count: 0, games: [] },
  games: { played: 10, remaining: 370, total: 380, next: { gameday: 2, date: '2026-09-29T00:00:00.000Z' } },
  lastSyncAt: null,
  locked: { teams: 0, players: 0, rosters: 0, games: 0, statLines: 0, total: 0 },
  topPlayers: [],
  topMinGames: 3,
  recentGames: [],
  ...over,
});

async function open(data: Dashboard) {
  signedIn();
  server.use(
    http.get(url('/api/dashboard'), () => HttpResponse.json(data)),
    http.get(url('/api/teams'), () => HttpResponse.json({ items: [], total: 0, page: 1, pageSize: 100, pages: 1 })),
  );
  await renderApp('/');
  await screen.findByText('Games played');
}

describe('Dashboard during a season simulation', () => {
  it('says up to which Turn the numbers go', async () => {
    await open(dashboard({ simulation: { round: 'Round 2', turn: 1 } }));
    expect(screen.getByText(/showing the season up to Round 2, Turn 1\./)).toBeTruthy();
  });

  it('says it without a Turn number when the game has no current Turn', async () => {
    await open(dashboard({ simulation: { round: null, turn: null } }));
    expect(screen.getByText(/showing the season up to the simulated Turn\./)).toBeTruthy();
  });

  it('shows no note otherwise', async () => {
    await open(dashboard());
    expect(screen.queryByText(/showing the season up to/)).toBeNull();
  });
});
