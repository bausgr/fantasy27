import { render, screen, within } from '@testing-library/vue';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { nextTick } from 'vue';
import MainNav from '~/components/shell/MainNav.vue';
import MoreDrawer from '~/components/shell/MoreDrawer.vue';
import PhoneNav from '~/components/shell/PhoneNav.vue';
import StatusStrip from '~/components/shell/StatusStrip.vue';
import { useUserteamsStore } from '~/stores/userteams';
import type { GameState } from '~/types/api';

// The nav reads the player's teams from the userteams store.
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
    expect(timer.textContent).toBe('28:13:05');
    expect(timer.getAttribute('aria-label')).toBe('Locks in 1 day 4 hours 13 minutes');

    await vi.advanceTimersByTimeAsync(1000);
    expect(screen.getByRole('timer').textContent).toBe('28:13:04');
  });

  it('shows LIVE and no countdown while the game is locked', () => {
    render(StatusStrip, { props: { state: state({ status: 'GAME_LOCKED' }) } });

    expect(screen.getByTestId('status-label').textContent).toContain('Live games');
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

  it('leaves the status out on the team page, which has its own', () => {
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
    render(MainNav, { props: { current: '/news/some-story', signedIn: false } });

    expect(screen.getByRole('link', { name: 'News' }).getAttribute('aria-current')).toBe('page');
    expect(screen.getByRole('link', { name: 'Home' }).getAttribute('aria-current')).toBeNull();
    expect(screen.getByRole('link', { name: 'Create team' }).textContent).not.toContain('0 of 2');
  });

  it('lists a signed-in player\'s teams and the team count', () => {
    useUserteamsStore().list = {
      items: [{ id: 7, teamNumber: 1, name: 'Galis Fans', favouriteTeamCode: 'OLY', bank: 0.5, value: 104.5, saved: true, seasonScore: 0, globalRank: null, roundScore: null, roundRank: null, latestRound: null }],
      maxTeams: 2,
      newTeamBudget: 104.5,
      roundsPlayed: 0,
      joiningRound: null,
      budget: 100,
      lateJoinPerRound: 0.3,
      maxPerClub: 4,
    };
    render(MainNav, { props: { current: '/team/7', signedIn: true } });

    expect(screen.getByRole('link', { name: 'Galis Fans' }).getAttribute('aria-current')).toBe('page');
    expect(screen.getByRole('link', { name: 'Galis Fans' }).getAttribute('href')).toBe('/team/7');
    expect(screen.getByRole('link', { name: /Create team/ }).textContent).toContain('1 of 2');
  });

  it('opens the roster directly for a team that was never saved', () => {
    useUserteamsStore().list = {
      items: [{ id: 8, teamNumber: 1, name: 'New Fans', favouriteTeamCode: 'OLY', bank: 100, value: 100, saved: false, seasonScore: 0, globalRank: null, roundScore: null, roundRank: null, latestRound: null }],
      maxTeams: 2,
      newTeamBudget: 100,
      roundsPlayed: 0,
      joiningRound: null,
      budget: 100,
      lateJoinPerRound: 0.3,
      maxPerClub: 4,
    };
    render(MainNav, { props: { current: '/', signedIn: true } });

    expect(screen.getByRole('link', { name: 'New Fans' }).getAttribute('href')).toBe('/team/8/roster');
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
