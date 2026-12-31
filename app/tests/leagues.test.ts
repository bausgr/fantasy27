// The league pages: the public list, creating a league, and one league for its owner, a member and a visitor.
import { cleanup, render, screen, waitFor, within } from '@testing-library/vue';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { createPinia, setActivePinia } from 'pinia';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LeagueStanding, LeagueView, PublicLeagueItem, PublicLeagues } from '@shared/leagues';
import type { UserteamList } from '@shared/userteams';
import { resetGameState } from '~/composables/useGameState';
import LeaguePage from '~/pages/leagues/[leagueId].vue';
import LeaguesPage from '~/pages/leagues/index.vue';
import NewLeaguePage from '~/pages/leagues/new.vue';
import { useSessionStore } from '~/stores/session';
import type { GameState } from '~/types/api';
import { parseMaxTeams } from '~/utils/leagues';
import { CSRF, server, url } from './setup';

const navigateTo = vi.fn(async () => {});
let query: Record<string, string> = {};
beforeAll(() => {
  vi.stubGlobal('definePageMeta', () => {});
  vi.stubGlobal('useHead', () => {});
  vi.stubGlobal('navigateTo', navigateTo);
  vi.stubGlobal('useRoute', () => ({ params: { leagueId: '3' }, query, fullPath: '/leagues/3' }));
});
afterAll(() => vi.unstubAllGlobals());
beforeEach(() => {
  setActivePinia(createPinia());
  document.cookie = `csrf_token=${CSRF}; path=/`;
  query = {};
  navigateTo.mockClear();
  server.use(
    http.get(url('/api/public/game-state'), () => HttpResponse.json(GAME)),
    http.get(url('/api/auth/me'), () => HttpResponse.json({ error: 'Not signed in.' }, { status: 401 })),
    http.post(url('/api/auth/refresh'), () => HttpResponse.json({ error: 'Not signed in.' }, { status: 401 })),
    http.get(url('/api/leagues/options'), () => HttpResponse.json({ rounds: [21, 22, 23] })),
  );
});
afterEach(() => {
  cleanup(); // unmount before the shared game state is reset
  resetGameState();
});

const GAME: GameState = { status: 'TRADES_OPEN', statusChangedAt: null, round: { number: 21, name: 'Round 21', turnCount: 2 }, turn: null, liveGames: 0, firstGame: null, sponsor: null };
const TEAM = { teamNumber: 1, favouriteTeamCode: 'OLY', bank: 0.5, value: 103.4, saved: true, seasonScore: 1284.5, globalRank: 9, roundScore: 96.4, roundRank: 42, latestRound: null };
const team = (id: number, name: string, over = {}) => ({ ...TEAM, id, name, ...over });

function signedIn(items = [team(7, 'Galis Fans')]) {
  useSessionStore().signedIn({ id: 5, name: 'Nikos Galis', email: 'nikos@example.com', role: 'USER' });
  const list = { items, maxTeams: 2, totalTeams: 100, newTeamBudget: 100, roundsPlayed: 0, joiningRound: null, budget: 100, lateJoinPerRound: 0.3, maxPerClub: 4 } as UserteamList;
  server.use(http.get(url('/api/userteams'), () => HttpResponse.json(list)));
}

const publicLeague = (id: number, name: string, over: Partial<PublicLeagueItem> = {}): PublicLeagueItem => ({ id, name, firstRound: 18, started: true, teams: 12, maxTeams: null, mine: false, ...over });
const LIST: PublicLeagues = {
  items: [publicLeague(1, 'Hoops Open', { mine: true }), publicLeague(2, 'Tiny Cup', { teams: 8, maxTeams: 8 }), publicLeague(3, 'Late Starters', { started: false, firstRound: 23 })],
  total: 3,
  page: 1,
  pageSize: 50,
  pages: 1,
};
/** Serves the list and keeps the query of every request. */
function serveList(data = LIST) {
  const asked: URLSearchParams[] = [];
  server.use(
    http.get(url('/api/public/leagues'), ({ request }) => {
      asked.push(new URL(request.url).searchParams);
      return HttpResponse.json(data);
    }),
  );
  return asked;
}

describe('public leagues', () => {
  it('offers Open, Full or Join, and sends a visitor to sign in first', async () => {
    const asked = serveList();
    render(LeaguesPage);

    expect((await screen.findByRole('link', { name: 'Open Hoops Open' })).getAttribute('href')).toBe('/leagues/1');
    expect(screen.queryByRole('button', { name: 'Join Tiny Cup' })).toBeNull();
    expect(screen.getByText('Full')).toBeTruthy();
    expect(screen.getByText('Classic · starts in Round 23')).toBeTruthy();
    expect(asked[0]!.has('signedIn')).toBe(false);

    await userEvent.click(screen.getByRole('button', { name: 'Join Late Starters' }));
    expect(navigateTo).toHaveBeenCalledWith({ path: '/login', query: { next: '/leagues/3' } });
  });

  it('lets a player with two teams choose which one joins', async () => {
    signedIn([team(7, 'Galis Fans'), team(8, 'Paint Wolves')]);
    query = { team: '8' };
    const asked = serveList();
    let sent: unknown;
    server.use(
      http.post(url('/api/leagues/join'), async ({ request }) => {
        sent = await request.json();
        return HttpResponse.json({ id: 3 });
      }),
    );
    render(LeaguesPage);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Join Late Starters' }));

    const dialog = within(screen.getByRole('dialog', { name: 'Join Late Starters?' }));
    const choice = await dialog.findByLabelText<HTMLSelectElement>('Your team');
    expect(choice.selectedOptions[0]!.textContent).toBe('Paint Wolves');
    await user.selectOptions(choice, 'Galis Fans');
    await user.click(dialog.getByRole('button', { name: 'Join league' }));
    await waitFor(() => expect(sent).toEqual({ teamId: 7, leagueId: 3 }));
    // The list is read again, so the league shows Open.
    await waitFor(() => expect(asked.length).toBeGreaterThan(1));
    expect(asked[0]!.get('signedIn')).toBe('true');
  });

  it('keeps the dialog open when joining is refused, and sends a player without a team to create one', async () => {
    signedIn();
    serveList();
    server.use(http.post(url('/api/leagues/join'), () => HttpResponse.json({ error: 'The league is full.' }, { status: 409 })));
    render(LeaguesPage);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Join Late Starters' }));
    await user.click(await screen.findByRole('button', { name: 'Join league' }));
    expect(await screen.findByText('The league is full.')).toBeTruthy();

    cleanup();
    setActivePinia(createPinia());
    signedIn([]);
    render(LeaguesPage);
    await user.click(await screen.findByRole('button', { name: 'Join Late Starters' }));
    expect((await screen.findByRole('link', { name: 'Create team' })).getAttribute('href')).toBe('/create-team');
    expect(screen.queryByRole('button', { name: 'Join league' })).toBeNull();
  });

  it('searches and hides the full ones', async () => {
    const asked = serveList({ ...LIST, items: [], total: 0 });
    render(LeaguesPage);
    const user = userEvent.setup();
    await screen.findByText('No public leagues yet. Create the first one.');
    await user.click(screen.getByLabelText('Hide full leagues'));
    await user.type(screen.getByLabelText('Search leagues'), 'hoops');
    await waitFor(() => expect(asked.at(-1)!.get('q')).toBe('hoops'));
    expect(asked.at(-1)!.get('hideFull')).toBe('true');
    expect(await screen.findByText(/No league matches/)).toBeTruthy();
  });

  it('keeps the focus on the page buttons at the first and the last page, where they do nothing', async () => {
    const asked: string[] = [];
    server.use(
      http.get(url('/api/public/leagues'), ({ request }) => {
        const page = Number(new URL(request.url).searchParams.get('page') ?? 1);
        asked.push(String(page));
        return HttpResponse.json({ ...LIST, total: 60, page, pages: 2 });
      }),
    );
    render(LeaguesPage);
    const user = userEvent.setup();
    const next = await screen.findByRole('button', { name: 'Next leagues' });
    const previous = screen.getByRole('button', { name: 'Previous leagues' });
    expect([next, previous].map((b) => b.getAttribute('aria-disabled'))).toEqual(['false', 'true']);
    await user.click(previous); // nothing before the first page

    next.focus();
    await user.keyboard('{Enter}');
    await waitFor(() => expect(next.getAttribute('aria-disabled')).toBe('true'));
    expect(document.activeElement).toBe(next);
    await user.keyboard('{Enter}'); // nothing after the last page
    expect(asked).toEqual(['1', '2']);

    await user.click(screen.getByRole('button', { name: 'First leagues' }));
    await waitFor(() => expect(asked).toEqual(['1', '2', '1']));
  });
});

describe('create a league', () => {
  it('shows the errors at their fields and sends nothing', async () => {
    signedIn();
    render(NewLeaguePage);
    const user = userEvent.setup();
    const name = await screen.findByLabelText<HTMLInputElement>('League name');
    await user.type(name, 'ab');
    await user.type(screen.getByLabelText('Most teams (optional)'), 'ten');
    await user.click(screen.getByRole('button', { name: 'Create league' }));

    expect(await screen.findByText('Use at least 3 characters.')).toBeTruthy();
    expect(screen.getByText('Enter a number, or leave it empty.')).toBeTruthy();
    expect(document.activeElement).toBe(name);
  });

  it('creates a private league, shows and copies its code, then opens the league', async () => {
    signedIn();
    let sent: unknown;
    server.use(
      http.post(url('/api/leagues'), async ({ request }) => {
        sent = await request.json();
        return HttpResponse.json({ id: 3, code: 'K7QM2-XB9TR' }, { status: 201 });
      }),
    );
    const user = userEvent.setup();
    render(NewLeaguePage);
    await user.type(await screen.findByLabelText('League name'), 'Office League');
    expect(await screen.findByRole('option', { name: 'Round 21 (now)' })).toBeTruthy();
    await user.selectOptions(screen.getByLabelText('First Round'), 'Round 22');
    expect(screen.getByText(/points since Round 22 count/)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Create league' }));

    const dialog = within(await screen.findByRole('dialog', { name: 'Your league is ready' }));
    expect(sent).toEqual({ teamId: 7, name: 'Office League', visibility: 'PRIVATE', firstRound: 22, maxTeams: null });
    await user.click(dialog.getByRole('button', { name: 'Copy' }));
    expect(await dialog.findByText('Code copied.')).toBeTruthy();
    expect(await navigator.clipboard.readText()).toBe('K7QM2-XB9TR');

    await user.click(dialog.getByRole('button', { name: 'Go to the league' }));
    expect(navigateTo).toHaveBeenCalledWith('/leagues/3', { replace: true });
  });

  it('shows a taken name at the field', async () => {
    signedIn();
    server.use(http.post(url('/api/leagues'), () => HttpResponse.json({ error: 'Please check the form.', fields: { name: ['This name is taken.'] } }, { status: 400 })));
    render(NewLeaguePage);
    const user = userEvent.setup();
    const name = await screen.findByLabelText('League name');
    await screen.findByRole('option', { name: 'Round 21 (now)' });
    await user.type(name, 'Hoops Open');
    await user.click(screen.getByRole('radio', { name: /Public/ }));
    await user.click(screen.getByRole('button', { name: 'Create league' }));
    expect(await screen.findByText('This name is taken.')).toBeTruthy();
    expect(name.getAttribute('aria-invalid')).toBe('true');
  });

  it('sends a player with an unsaved team to its roster', async () => {
    signedIn([team(9, 'New Team', { saved: false })]);
    render(NewLeaguePage);
    expect((await screen.findByRole('link', { name: 'Pick your players' })).getAttribute('href')).toBe('/team/9/roster');
    expect(screen.queryByLabelText('League name')).toBeNull();
  });

  it('reads the most teams field', () => {
    expect(parseMaxTeams(' ')).toBeNull();
    expect(parseMaxTeams('12')).toBe(12);
    expect(parseMaxTeams('1e3')).toBeNaN();
  });
});

const row = (memberId: number, name: string, rank: number, points: number): LeagueStanding => ({ memberId, teamId: memberId + 100, rank, name, ownerName: `Owner ${memberId}`, favouriteTeamTag: 'PAO', crestUrl: null, points });
const league = (over: Partial<LeagueView> = {}): LeagueView => ({
  id: 3,
  name: 'Office League',
  visibility: 'PRIVATE',
  firstRound: 19,
  started: true,
  maxTeams: null,
  teams: 2,
  rounds: [{ number: 20, name: 'Round 20' }, { number: 19, name: 'Round 19' }],
  you: { memberId: 1, teamId: 7, owner: true, rank: 2, points: 300.5, toFirst: 12.4 },
  code: 'K7QM2-XB9TR',
  scope: 'total',
  round: null,
  items: [row(2, 'Paint Wolves', 1, 312.9), row(1, 'Galis Fans', 2, 300.5)],
  total: 2,
  page: 1,
  pageSize: 50,
  pages: 1,
  ...over,
});
/** Serves the league; the Round view has other numbers. */
function serveLeague(data = league()) {
  const asked: URLSearchParams[] = [];
  server.use(
    http.get(url('/api/leagues/3'), ({ request }) => {
      const params = new URL(request.url).searchParams;
      asked.push(params);
      if (params.get('scope') !== 'round') return HttpResponse.json(data);
      const number = Number(params.get('round') ?? 20);
      return HttpResponse.json({ ...data, scope: 'round', round: { number, name: `Round ${number}`, provisional: false }, items: [row(1, 'Galis Fans', 1, 161.2)], total: 1 });
    }),
  );
  return asked;
}
const title = () => screen.findByRole('heading', { level: 1, name: 'Office League' });

describe('a league', () => {
  it('shows the owner the ranking, their own place, Invite and Manage', async () => {
    signedIn();
    serveLeague();
    render(LeaguePage);
    await title();

    expect(screen.getByText('Classic · Private · 2 teams · from Round 19')).toBeTruthy();
    expect(screen.getByText('To first place').parentElement!.textContent).toContain('−12.4');
    expect(screen.getByRole('row', { name: /Paint Wolves/ }).textContent).toMatch(/1.*312\.9/s);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Invite' }));
    expect(within(screen.getByRole('dialog', { name: 'Invite' })).getByText('K7QM2-XB9TR')).toBeTruthy();

    const manage = screen.getByRole('button', { name: 'Manage league' });
    await user.click(manage);
    expect(manage.getAttribute('aria-expanded')).toBe('true');
    for (const name of ['Settings', 'Remove participants', 'Leave league', 'Delete league']) expect(screen.getByRole('button', { name })).toBeTruthy();
    await user.keyboard('{Escape}');
    expect(manage.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(manage);
  });

  it('gives a member only Options, to leave', async () => {
    signedIn();
    serveLeague(league({ code: null, you: { memberId: 1, teamId: 7, owner: false, rank: 1, points: 300.5, toFirst: 0 } }));
    let left = false;
    server.use(
      http.delete(url('/api/leagues/3/members/1'), () => {
        left = true;
        return new HttpResponse(null, { status: 204 });
      }),
    );
    render(LeaguePage);
    await title();
    const user = userEvent.setup();
    expect(screen.getByText('You lead')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Invite' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Manage league' })).toBeNull();

    await user.click(screen.getByRole('button', { name: 'League options' }));
    expect(screen.queryByRole('button', { name: 'Delete league' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Leave league' }));
    const dialog = within(screen.getByRole('dialog', { name: 'Leave the league?' }));
    expect(dialog.getByText(/You can join again with the code/)).toBeTruthy();
    await user.click(dialog.getByRole('button', { name: 'Leave league' }));
    await waitFor(() => expect(navigateTo).toHaveBeenCalledWith('/team/7', { replace: true }));
    expect(left).toBe(true);
  });

  it('switches between the total and a Round', async () => {
    signedIn();
    const asked = serveLeague();
    render(LeaguePage);
    await title();
    const user = userEvent.setup();
    await user.click(screen.getByRole('tab', { name: 'Round' }));
    expect(await screen.findByText('161.2')).toBeTruthy();
    await user.selectOptions(screen.getByLabelText('Round', { selector: 'select' }), 'Round 19');
    await waitFor(() => expect(asked.at(-1)!.get('round')).toBe('19'));
    await user.click(screen.getByRole('tab', { name: 'Total' }));
    expect(await screen.findByText('312.9')).toBeTruthy();
  });

  it('removes a team only after a second yes', async () => {
    signedIn();
    serveLeague();
    const removed: string[] = [];
    server.use(
      http.delete(url('/api/leagues/3/members/:memberId'), ({ params }) => {
        removed.push(String(params['memberId']));
        return new HttpResponse(null, { status: 204 });
      }),
    );
    render(LeaguePage);
    await title();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Manage league' }));
    await user.click(screen.getByRole('button', { name: 'Remove participants' }));
    await user.click(await screen.findByRole('button', { name: 'Remove Paint Wolves' }));
    // The owner's own team isn't in the list.
    expect(screen.queryByRole('button', { name: 'Remove Galis Fans' })).toBeNull();
    expect(removed).toEqual([]);
    await user.click(within(await screen.findByRole('dialog', { name: 'Remove Paint Wolves?' })).getByRole('button', { name: 'Remove team' }));
    expect(await screen.findByText('Paint Wolves was removed.')).toBeTruthy();
    expect(removed).toEqual(['2']);
  });

  it('sends only the changed settings, and keeps the first Round once started', async () => {
    signedIn();
    serveLeague();
    let sent: unknown;
    server.use(
      http.patch(url('/api/leagues/3'), async ({ request }) => {
        sent = await request.json();
        return new HttpResponse(null, { status: 204 });
      }),
    );
    render(LeaguePage);
    await title();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Manage league' }));
    await user.click(screen.getByRole('button', { name: 'Settings' }));
    const dialog = within(screen.getByRole('dialog', { name: 'Settings' }));
    expect(dialog.getByLabelText<HTMLSelectElement>('First Round').disabled).toBe(true);
    await user.type(dialog.getByLabelText('Most teams'), '12');
    await user.click(dialog.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(sent).toEqual({ maxTeams: 12 }));
  });

  it('offers a visitor Join on a public league, and nothing when it is full', async () => {
    serveLeague(league({ visibility: 'PUBLIC', you: null, code: null }));
    render(LeaguePage);
    await title();
    await userEvent.click(screen.getByRole('button', { name: 'Join league' }));
    expect(navigateTo).toHaveBeenCalledWith({ path: '/login', query: { next: '/leagues/3' } });

    cleanup();
    serveLeague(league({ visibility: 'PUBLIC', you: null, code: null, maxTeams: 2 }));
    render(LeaguePage);
    await title();
    expect(screen.getByText('Full')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Join league' })).toBeNull();
  });

  it('says when it starts, without ranks, and when it is not found', async () => {
    signedIn();
    serveLeague(league({ started: false, firstRound: 22, rounds: [], you: { memberId: 1, teamId: 7, owner: true, rank: null, points: 0, toFirst: 0 } }));
    render(LeaguePage);
    await title();
    expect(screen.getByText(/The league starts in Round 22/)).toBeTruthy();
    expect(screen.queryByRole('tab')).toBeNull();
    expect(screen.queryByText('Your rank')).toBeNull();

    cleanup();
    server.use(http.get(url('/api/leagues/3'), () => HttpResponse.json({ error: 'No league found.' }, { status: 404 })));
    render(LeaguePage);
    expect(await screen.findByText(/No league found/)).toBeTruthy();
  });
});
