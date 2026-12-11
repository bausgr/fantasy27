import { cleanup, render, screen } from '@testing-library/vue';
import { http, HttpResponse } from 'msw';
import { createPinia, setActivePinia } from 'pinia';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetGameState } from '~/composables/useGameState';
import HomePage from '~/pages/index.vue';
import { useSessionStore } from '~/stores/session';
import type { GameState, HomeData } from '~/types/api';
import { server, url } from './setup';

const NOW = new Date('2026-12-15T15:00:00Z');
const HOME: HomeData = { round: null, leaders: { night: null, round: null }, news: [] };
const team = (code: string, name: string) => ({ code, name, shortName: name, crestUrl: null });

function gameState(over: Partial<GameState> = {}): GameState {
  return {
    status: 'TRADES_OPEN',
    statusChangedAt: null,
    round: { number: 17, name: 'Round 17', turnCount: 2 },
    turn: { number: 1, lockAt: new Date(NOW.getTime() + (5 * 3600 + 4 * 60 + 3) * 1000).toISOString(), confirmed: true },
    firstGame: { home: team('OLY', 'Olympiacos'), away: team('PAN', 'Panathinaikos'), tipOffAt: new Date(NOW.getTime() + (5 * 3600 + 4 * 60 + 3) * 1000).toISOString() },
    sponsor: null,
    ...over,
  };
}

// Nuxt macros the page calls; the Nuxt runtime isn't loaded in these tests.
beforeAll(() => {
  vi.stubGlobal('definePageMeta', () => {});
  vi.stubGlobal('useHead', () => {});
});
afterAll(() => vi.unstubAllGlobals());

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
});
afterEach(() => {
  cleanup(); // unmount before the shared state is reset
  resetGameState();
  vi.useRealTimers();
});

function show(state: GameState, user: { id: number; name: string; email: string; role: 'USER' } | null = null) {
  server.use(
    http.get(url('/api/public/game-state'), () => HttpResponse.json(state)),
    http.get(url('/api/public/home'), () => HttpResponse.json(HOME)),
  );
  const pinia = createPinia();
  setActivePinia(pinia);
  const session = useSessionStore();
  if (user) session.signedIn(user);
  else session.$patch({ checked: true });
  return render(HomePage, { global: { plugins: [pinia] } });
}

describe('home hero', () => {
  it('counts down to a confirmed lock and invites a visitor in', async () => {
    show(gameState());

    expect(await screen.findByRole('heading', { level: 1, name: 'Round 17, Turn 1 of 2 locks in' })).toBeTruthy();
    expect(screen.getByText(/^5/).textContent?.replace(/\s+/g, '')).toBe('5h04m03s');
    expect(screen.getByText(/Make your trades before then/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'How to play' }).getAttribute('href')).toBe('/rules');
    expect(screen.queryByRole('link', { name: 'My team' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Create account' })).toBeTruthy();
  });

  it('shows TBC while the lock time is not confirmed, with substitutions open', async () => {
    show(gameState({ status: 'SUBS_OPEN', turn: { number: 2, lockAt: null, confirmed: false } }));

    expect(await screen.findByText('TBC')).toBeTruthy();
    expect(screen.getByText(/time to be confirmed\. Make your substitutions before then\./)).toBeTruthy();
  });

  it('shows Games on while the game is locked', async () => {
    show(gameState({ status: 'GAME_LOCKED' }));

    expect(await screen.findByText('Games on')).toBeTruthy();
    expect(screen.getByText(/The game is locked/)).toBeTruthy();
  });

  it('shows the intro before a Round is set, and My team and Create team to a player', async () => {
    show(gameState({ round: null, turn: null, firstGame: null }), { id: 5, name: 'Nikos Galis', email: 'nikos@example.com', role: 'USER' });

    expect(await screen.findByRole('heading', { level: 1, name: /Your team\.\s*Every game counts\./ })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'My team' }).getAttribute('href')).toBe('/team');
    expect(screen.getByRole('link', { name: /Create team/ }).textContent).toContain('0 of 2 teams used');
    expect(screen.queryByRole('link', { name: 'Create account' })).toBeNull();
  });
});
