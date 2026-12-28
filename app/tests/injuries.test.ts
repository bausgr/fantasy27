// The Injuries page: every active player who is not Ready, with the status and comment, the most serious first, filtered by club and status.
import { render, screen, within } from '@testing-library/vue';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MarketPlayer } from '@shared/userteams';
import { resetGameState } from '~/composables/useGameState';
import InjuriesPage from '~/pages/injuries.vue';
import { server, url } from './setup';

const player = (id: number, surname: string, teamCode: string, status: string, label: string, over: Partial<MarketPlayer> = {}): MarketPlayer => ({
  id,
  code: `P${id}`,
  surname,
  firstName: 'TEST',
  position: 'G',
  teamCode,
  teamTag: teamCode,
  teamName: teamCode === 'OLY' ? 'Olympiacos' : 'Real Madrid',
  crestUrl: null,
  headshotUrl: null,
  price: 10,
  active: true,
  availabilityStatus: status,
  availability: label,
  avgScore: null,
  games: 0,
  pickedPct: 0,
  ...over,
});

const PLAYERS = [
  player(1, 'READYMAN', 'OLY', 'READY', 'Ready'),
  player(2, 'UNSURE', 'MAD', 'UNCERTAIN', 'Uncertain', { teamTag: 'RMB' }),
  player(3, 'HURT', 'OLY', 'OUT', 'Out', { availabilityNote: 'Knee, back in January' }),
  player(4, 'COACH', 'OLY', 'READY', 'Ready', { position: 'HC' }),
];

beforeEach(() => {
  setActivePinia(createPinia());
  resetGameState();
  vi.stubGlobal('definePageMeta', () => {});
  vi.stubGlobal('useHead', () => {});
  server.use(
    http.get(url('/api/public/game-state'), () => HttpResponse.json({ status: 'TRADES_OPEN', statusChangedAt: null, round: null, turn: null, liveGames: 0, firstGame: null, sponsor: null })),
    http.get(url('/api/public/market'), () => HttpResponse.json({ season: 'E2026', round: null, fixtures: {}, players: PLAYERS })),
  );
});
afterEach(() => vi.unstubAllGlobals());

const names = () => within(screen.getByRole('list', { name: 'Players' })).getAllByRole('button').map((b) => /Hurt|Unsure|Readyman|Coach/i.exec(b.textContent ?? '')?.[0].toUpperCase());

describe('Injuries page', () => {
  it('leaves out Ready players and coaches, the most serious status first, with the comment', async () => {
    render(InjuriesPage);

    await screen.findByRole('list', { name: 'Players' });
    expect(names()).toEqual(['HURT', 'UNSURE']);
    expect(screen.getByText('Knee, back in January')).toBeTruthy();
    expect(screen.getByText('2 players')).toBeTruthy();
  });

  it('filters by club and status together, and resets', async () => {
    const user = userEvent.setup();
    render(InjuriesPage);
    await screen.findByRole('list', { name: 'Players' });

    await user.selectOptions(screen.getByLabelText('Team'), 'Olympiacos');
    expect(names()).toEqual(['HURT']);
    expect(screen.getByRole('option', { name: 'Uncertain (0)' })).toBeTruthy();
    expect(screen.queryByRole('option', { name: /Ready/ })).toBeNull();
    await user.selectOptions(screen.getByLabelText('Status'), 'OUT');
    expect(names()).toEqual(['HURT']);
    await user.selectOptions(screen.getByLabelText('Status'), 'UNCERTAIN');
    expect(screen.getByText('No injured or doubtful players here.')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Reset filters' }));
    expect(names()).toEqual(['HURT', 'UNSURE']);
  });

  it('says when the players could not be loaded', async () => {
    server.use(http.get(url('/api/public/market'), () => HttpResponse.json({ error: 'x' }, { status: 500 })));
    render(InjuriesPage);

    expect((await screen.findByRole('alert')).textContent).toContain('could not be loaded');
  });
});
