import { cleanup, render, screen, within } from '@testing-library/vue';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { nextTick } from 'vue';
import AppHeader from '~/components/shell/AppHeader.vue';
import MainNav from '~/components/shell/MainNav.vue';
import MoreDrawer from '~/components/shell/MoreDrawer.vue';
import PhoneNav from '~/components/shell/PhoneNav.vue';
import StatusStrip from '~/components/shell/StatusStrip.vue';
import { resetGameState } from '~/composables/useGameState';
import { useUserteamsStore } from '~/stores/userteams';
import type { GameState } from '~/types/api';
import { teamPath } from '~/utils/team';
import { server, url } from './setup';

// A player's teams stay out of the nav: one test fills the userteams store to prove it.
beforeEach(() => setActivePinia(createPinia()));

const NOW = new Date('2026-12-15T15:00:00Z');

function state(overrides: Partial<GameState> = {}): GameState {
  return {
    status: 'TRADES_OPEN',
    statusChangedAt: null,
    round: { number: 16, name: 'Round 16', turnCount: 2 },
    turn: { number: 1, lockAt: new Date(NOW.getTime() + (28 * 3600 + 13 * 60 + 5) * 1000).toISOString(), confirmed: true },
    liveGames: 0,
    firstGame: null,
    sponsor: null,
    ...overrides,
  };
}

describe('AppHeader', () => {
  afterEach(() => {
    cleanup(); // first: a header that is still there counts as a user of the state
    resetGameState();
    vi.unstubAllGlobals();
  });

  it.each([
    ['/team/7/roster', true],
    ['/team/7', false],
  ])('on %s shows the game status in the top bar: %s', async (path, shown) => {
    vi.stubGlobal('useRoute', () => ({ path }));
    server.use(http.get(url('/api/public/game-state'), () => HttpResponse.json(state())));
    render(AppHeader);

    await screen.findByRole('group', { name: 'Game status' });
    expect(screen.queryByTestId('status-label') !== null).toBe(shown);
  });
});

describe('StatusStrip', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  it('shows the Round, Turn, status and a ticking countdown while trades are open', async () => {
    render(StatusStrip, { props: { state: state() } });

    const strip = screen.getByRole('group', { name: 'Game status' });
    expect(strip.textContent).toContain('Round 16');
    expect(strip.textContent).toContain('Turn 1 of 2');
    expect(within(strip).getByTestId('status-label').textContent).toContain('Trades open');
    const timer = screen.getByRole('timer');
    expect(timer.textContent).toBe('1d 04h 13m 05s');
    expect(timer.getAttribute('aria-label')).toBe('Locks in 1 day 4 hours 13 minutes');

    await vi.advanceTimersByTimeAsync(1000);
    expect(screen.getByRole('timer').textContent).toBe('1d 04h 13m 04s');
  });

  it('leaves out the seconds on phones only while days are left', () => {
    const { unmount } = render(StatusStrip, { props: { state: state() } });
    expect(screen.getByText('05s').className).toContain('max-sm:hidden');
    unmount();

    const lockAt = new Date(Date.now() + 65_000).toISOString();
    render(StatusStrip, { props: { state: state({ turn: { number: 1, lockAt, confirmed: true } }) } });
    expect(screen.getByText('05s').className).not.toContain('max-sm:hidden');
  });

  it('shows LIVE and no countdown while the game is locked', () => {
    render(StatusStrip, { props: { state: state({ status: 'GAME_LOCKED' }) } });

    expect(screen.queryByTestId('status-label')).toBeNull();
    expect(screen.getByTestId('live-banner').textContent).toContain('Live');
    expect(screen.getByText('Live')).toBeTruthy();
    expect(screen.queryByRole('timer')).toBeNull();
  });

  it('shows TBC while the first tip-off is not confirmed', () => {
    render(StatusStrip, { props: { state: state({ status: 'SUBS_OPEN', turn: { number: 2, lockAt: null, confirmed: false } }) } });

    expect(screen.getByTestId('status-label').textContent).toContain('Substitutions open');
    expect(screen.getByText('Lock time to be confirmed')).toBeTruthy();
    expect(screen.queryByRole('timer')).toBeNull();
  });

  it('shows only the status before a Round is set', () => {
    render(StatusStrip, { props: { state: state({ round: null, turn: null }) } });

    expect(screen.getByRole('group', { name: 'Game status' }).textContent).not.toContain('Round');
    expect(screen.queryByRole('timer')).toBeNull();
  });

  it('leaves the status out on the team overview, which has its own', () => {
    render(StatusStrip, { props: { state: state(), hideStatus: true } });

    expect(screen.queryByTestId('status-label')).toBeNull();
    expect(screen.getByRole('timer')).toBeTruthy();
  });

  it('emits expired once when the countdown reaches zero', async () => {
    const lockAt = new Date(NOW.getTime() + 2000).toISOString();
    const { emitted } = render(StatusStrip, { props: { state: state({ turn: { number: 1, lockAt, confirmed: true } }) } });

    await vi.advanceTimersByTimeAsync(4000);
    expect(emitted('expired')).toHaveLength(1);
  });
});

describe('navigation', () => {
  it('marks the current page in the sidebar, including sub-pages', () => {
    render(MainNav, { props: { current: '/news/some-story' } });

    expect(screen.getByRole('link', { name: 'News' }).getAttribute('aria-current')).toBe('page');
    expect(screen.getByRole('link', { name: 'Home' }).getAttribute('aria-current')).toBeNull();
  });

  it('lists the pages with Rankings after Standings, and no teams or Create team (they are on Home)', () => {
    useUserteamsStore().list = {
      items: [{ id: 7, teamNumber: 1, name: 'Galis Fans', favouriteTeamCode: 'OLY', bank: 0.5, value: 104.5, saved: true, seasonScore: 0, globalRank: null, roundScore: null, roundRank: null, latestRound: null }],
      maxTeams: 2,
      totalTeams: 155618, newTeamBudget: 104.5,
      roundsPlayed: 0,
      joiningRound: null,
      budget: 100,
      lateJoinPerRound: 0.3,
      maxPerClub: 4,
    };
    render(MainNav, { props: { current: '/rankings' } });

    expect(screen.getAllByRole('link').map((l) => l.textContent?.trim())).toEqual(['Home', 'Stats centre', 'Lineups', 'Injuries', 'News', 'Schedule', 'Standings', 'Rankings', 'Leagues', 'Rules', 'Prizes', 'Contact us']);
    expect(screen.getByRole('link', { name: 'Rankings' }).getAttribute('aria-current')).toBe('page');
    expect(screen.queryByText('Classic fantasy')).toBeNull();
  });

  it('opens a team on its overview, and one that was never saved on its roster', () => {
    expect(teamPath({ id: 7, saved: true })).toBe('/team/7');
    expect(teamPath({ id: 8, saved: false })).toBe('/team/8/roster');
  });

  it('marks the current page in the phone bar and asks to open the menu', async () => {
    const user = userEvent.setup();
    const { emitted } = render(PhoneNav, { props: { current: '/stats', moreOpen: false } });

    expect(screen.getByRole('link', { name: 'Stats' }).getAttribute('aria-current')).toBe('page');
    const more = screen.getByRole('button', { name: 'More' });
    expect(more.getAttribute('aria-expanded')).toBe('false');
    expect(more.getAttribute('aria-controls')).toBe('more-menu');
    await user.click(more);
    expect(emitted('more')).toHaveLength(1);
  });
});

describe('MoreDrawer', () => {
  const props = { current: '/rules', user: null, checked: true };

  it('opens as a modal, focuses the close button and closes from it', async () => {
    const user = userEvent.setup();
    const onUpdate = vi.fn();
    render(MoreDrawer, { props: { ...props, open: true, 'onUpdate:open': onUpdate } });
    await nextTick();

    const dialog = document.getElementById('more-menu') as HTMLDialogElement;
    expect(dialog.open).toBe(true);
    const close = screen.getByRole('button', { name: 'Close menu' });
    expect(document.activeElement).toBe(close);
    expect(screen.getByRole('link', { name: 'Rules' }).getAttribute('aria-current')).toBe('page');
    expect(screen.getByRole('link', { name: 'Sign in' })).toBeTruthy();

    await user.click(close);
    expect(onUpdate).toHaveBeenCalledWith(false);
  });

  it('closes on a backdrop click and stays shut when the parent closes it', async () => {
    const user = userEvent.setup();
    const onUpdate = vi.fn();
    const { rerender } = render(MoreDrawer, { props: { ...props, open: true, 'onUpdate:open': onUpdate } });
    const dialog = document.getElementById('more-menu') as HTMLDialogElement;

    await user.click(dialog);
    expect(onUpdate).toHaveBeenCalledWith(false);

    await rerender({ ...props, open: false });
    expect(dialog.open).toBe(false);
  });
});
