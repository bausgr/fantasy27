// Phase 6 in the player app: the live and check banners, Create team outside trades, rankings, another team's view,
// the home hero and Classic card while scores are checked, and the Round reminders switch.
import { cleanup, render, screen, waitFor, within } from '@testing-library/vue';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { createPinia, setActivePinia } from 'pinia';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Rankings, TeamPlayerView, TeamView, UserteamList } from '@shared/userteams';
import CreateTeamLink from '~/components/CreateTeamLink.vue';
import StatusStrip from '~/components/shell/StatusStrip.vue';
import { resetGameState } from '~/composables/useGameState';
import AppLayout from '~/layouts/app.vue';
import AccountPage from '~/pages/account.vue';
import HomePage from '~/pages/index.vue';
import RankingsPage from '~/pages/rankings.vue';
import TeamViewPage from '~/pages/teams/[teamId].vue';
import { useSessionStore } from '~/stores/session';
import type { AccountView, GameState } from '~/types/api';
import { CSRF, server, url } from './setup';

const NOW = Date.now();
function gameState(over: Partial<GameState> = {}): GameState {
  return {
    status: 'TRADES_OPEN',
    statusChangedAt: null,
    round: { number: 16, name: 'Round 16', turnCount: 2 },
    turn: { number: 1, lockAt: new Date(NOW + 3_600_000).toISOString(), confirmed: true },
    liveGames: 0,
    firstGame: null,
    sponsor: null,
    ...over,
  };
}

const USER = { id: 5, name: 'Nikos Galis', email: 'nikos@example.com', role: 'USER' as const };
const LIST: UserteamList = {
  items: [{ id: 7, teamNumber: 1, name: 'Galis Fans', favouriteTeamCode: 'OLY', bank: 0.5, value: 103.4, saved: true, seasonScore: 1284.5, globalRank: 61594, globalRankBefore: 54781, roundScore: 96.4, roundRank: 4212, latestRound: { number: 16, points: 96.4, rank: 4212, rankBefore: 72430, live: false, final: false } }],
  maxTeams: 2,
  totalTeams: 155618, newTeamBudget: 100,
  roundsPlayed: 0,
  joiningRound: null,
  budget: 100,
  lateJoinPerRound: 0.3,
  maxPerClub: 4,
};

/** The address's ?query, as the pages read it. */
let query: Record<string, string> = {};
beforeAll(() => {
  vi.stubGlobal('definePageMeta', () => {});
  vi.stubGlobal('useHead', () => {});
  vi.stubGlobal('navigateTo', vi.fn(async () => {}));
  vi.stubGlobal('useRoute', () => ({ params: { teamId: '42' }, query }));
});
afterAll(() => vi.unstubAllGlobals());
beforeEach(() => {
  setActivePinia(createPinia());
  document.cookie = `csrf_token=${CSRF}; path=/`;
});
afterEach(() => {
  cleanup(); // unmount before the shared game state is reset
  resetGameState();
});

function signedIn() {
  const pinia = createPinia();
  setActivePinia(pinia);
  useSessionStore().signedIn(USER);
  return pinia;
}

describe('status strip, Phase 6', () => {
  it('shows a pulsing live banner with the games on, and no countdown, while the game is locked', () => {
    render(StatusStrip, { props: { state: gameState({ status: 'GAME_LOCKED', liveGames: 3 }) } });

    const banner = screen.getByTestId('live-banner');
    expect(banner.textContent).toContain('Live');
    expect(banner.textContent).toContain('3 games on');
    expect(banner.querySelector('.live-dot.pulse')).toBeTruthy();
    expect(screen.queryByRole('timer')).toBeNull();
  });

  it('shows only a steady amber banner while the final scores are checked', () => {
    render(StatusStrip, { props: { state: gameState({ status: 'CHECK_LIVE_SCORES' }) } });

    expect(screen.queryByTestId('status-label')).toBeNull();
    const banner = screen.getByTestId('check-banner');
    expect(banner.textContent).toContain('All games over, checking results');
    expect(banner.querySelector('.pulse')).toBeNull();
    expect(screen.queryByTestId('live-banner')).toBeNull();
    expect(screen.queryByRole('timer')).toBeNull();
  });
});

describe('Create team outside trades', () => {
  it('links to Create team while trades are open', async () => {
    server.use(http.get(url('/api/public/game-state'), () => HttpResponse.json(gameState())));
    render(CreateTeamLink, { slots: { default: '+ Create team' } });

    await waitFor(() => expect(screen.getByRole('link', { name: '+ Create team' }).getAttribute('href')).toBe('/create-team'));
  });

  it('opens the "Team creation is closed" dialog in any other status', async () => {
    server.use(http.get(url('/api/public/game-state'), () => HttpResponse.json(gameState({ status: 'SUBS_OPEN' }))));
    render(CreateTeamLink, { slots: { default: '+ Create team' } });
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: '+ Create team' }));
    const dialog = screen.getByRole('dialog', { name: 'Team creation is closed' });
    expect(within(dialog).getByText('Substitutions open now.')).toBeTruthy();
    expect(within(dialog).getByText(/after Round 16 is completed/)).toBeTruthy();
    await user.click(within(dialog).getByRole('button', { name: 'Got it' }));
    expect(dialog.hasAttribute('open')).toBe(false);
    expect(screen.queryByRole('link', { name: '+ Create team' })).toBeNull();
  });
});

describe('rankings', () => {
  const rankings = (over: Partial<Rankings> = {}): Rankings => ({
    scope: 'season',
    league: null,
    round: null,
    rounds: [
      { number: 16, name: 'Round 16' },
      { number: 15, name: 'Round 15' },
    ],
    items: [
      { rank: 1, teamId: 42, name: 'Downtown Kings', ownerName: 'Maria Georgiou', favouriteTeamTag: 'OLY', crestUrl: null, score: 2048.6 },
      { rank: 2, teamId: 43, name: 'Paint Wolves', ownerName: 'Luka Petrovic', favouriteTeamTag: null, crestUrl: null, score: 2040.1 },
      { rank: 3, teamId: 7, name: 'Galis Fans', ownerName: 'Nikos Galis', favouriteTeamTag: 'OLY', crestUrl: null, score: 1284.5 },
    ],
    total: 128431,
    page: 1,
    pageSize: 50,
    pages: 2569,
    ...over,
  });

  it('lists the Global League with full names, marks your team, switches to a Round and searches', async () => {
    const queries: URLSearchParams[] = [];
    server.use(
      http.get(url('/api/public/game-state'), () => HttpResponse.json(gameState({ status: 'SUBS_OPEN', turn: { number: 2, lockAt: null, confirmed: false } }))),
      http.get(url('/api/userteams'), () => HttpResponse.json(LIST)),
      http.get(url('/api/public/rankings'), ({ request }) => {
        const q = new URL(request.url).searchParams;
        queries.push(q);
        return HttpResponse.json(
          q.get('scope') === 'round' ? rankings({ scope: 'round', round: { number: 16, name: 'Round 16', provisional: true } }) : rankings(),
        );
      }),
    );
    render(RankingsPage, { global: { plugins: [signedIn()] } });
    const user = userEvent.setup();

    const link = await screen.findByRole('link', { name: /Downtown Kings/ });
    expect(link.getAttribute('href')).toBe('/teams/42');
    expect(within(link).getByText('Maria Georgiou')).toBeTruthy();
    expect(screen.getByText('2,048.6')).toBeTruthy();
    expect(screen.getByText('Season ranking · 128,431 teams')).toBeTruthy();
    expect(screen.getByText('1–50 of 128,431')).toBeTruthy();
    // Your own row is marked, the others aren't, and nothing is pinned above the table.
    const row = (name: RegExp) => screen.getByRole('row', { name });
    await waitFor(() => expect(row(/Galis Fans/).classList.contains('rank-me')).toBe(true));
    expect(row(/Downtown Kings/).classList.contains('rank-me')).toBe(false);
    expect(screen.getAllByText('Galis Fans')).toHaveLength(1);

    await user.click(screen.getByRole('tab', { name: 'Round' }));
    expect(await screen.findByText(/Round 16 · provisional · 128,431 teams/)).toBeTruthy();
    expect(queries.at(-1)?.get('scope')).toBe('round');
    expect(screen.getByRole('option', { name: 'Round 16 (provisional)' })).toBeTruthy();

    await user.selectOptions(screen.getByRole('combobox', { name: 'Round' }), '15');
    await waitFor(() => expect(queries.at(-1)?.get('round')).toBe('15'));

    await user.type(screen.getByLabelText('Search teams or managers'), 'maria');
    await waitFor(() => expect(queries.at(-1)?.get('q')).toBe('maria'));
    expect(queries.at(-1)?.get('page')).toBe('1');
  });

  it('shows one league from the address: its name, your team marked, and the way back', async () => {
    query = { country: 'GR' };
    const queries: URLSearchParams[] = [];
    server.use(
      http.get(url('/api/public/game-state'), () => HttpResponse.json(gameState())),
      http.get(url('/api/userteams'), () => HttpResponse.json(LIST)),
      http.get(url('/api/public/rankings'), ({ request }) => {
        queries.push(new URL(request.url).searchParams);
        return HttpResponse.json(rankings({ league: { kind: 'country', code: 'GR', name: 'Greece' }, total: 31870 }));
      }),
    );
    render(RankingsPage, { global: { plugins: [signedIn()] } });
    query = {};

    expect(await screen.findByRole('heading', { level: 1, name: 'Greece' })).toBeTruthy();
    expect(screen.getByText('Country league · Season ranking · 31,870 teams')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Global League' }).getAttribute('href')).toBe('/rankings');
    expect(queries[0]?.get('country')).toBe('GR');
    await waitFor(() => expect(screen.getByRole('row', { name: /Galis Fans/ }).classList.contains('rank-me')).toBe(true));
  });

  it('pages through 50 teams at a time and says ranks wait for the Turn while games are on', async () => {
    const pages: string[] = [];
    server.use(
      http.get(url('/api/public/game-state'), () => HttpResponse.json(gameState({ status: 'GAME_LOCKED' }))),
      http.get(url('/api/public/rankings'), ({ request }) => {
        pages.push(new URL(request.url).searchParams.get('page') ?? '');
        return HttpResponse.json(rankings({ page: Number(pages.at(-1)) }));
      }),
    );
    render(RankingsPage, { global: { plugins: [createPinia()] } });
    const user = userEvent.setup();

    expect(await screen.findByText('Games are on. Ranks update when Turn 1 is completed.')).toBeTruthy();
    // Signed out: no row is yours.
    expect((await screen.findByRole('row', { name: /Galis Fans/ })).classList.contains('rank-me')).toBe(false);
    await user.click(await screen.findByRole('button', { name: 'Next 50 teams' }));
    await waitFor(() => expect(pages.at(-1)).toBe('2'));
    expect(await screen.findByText('51–100 of 128,431')).toBeTruthy();
  });
});

describe('another team, read-only', () => {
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
  const VIEW: TeamView = {
    team: { id: 42, name: 'Downtown Kings', ownerName: 'Maria Georgiou', favouriteTeamTag: 'OLY', crestUrl: null, seasonScore: 2048.6, globalRank: 1 },
    turn: { roundNumber: 16, roundName: 'Round 16', number: 1, live: true },
    slots: [
      { slot: 1, position: 'G', role: 'STARTER', player: p(1, 'G', 'WALKUP', { hot: true }), base: 15, points: 30, dnp: false, playing: true, earlier: null, roundPoints: 30, roundDnp: false },
      { slot: 5, position: 'F', role: 'STARTER', player: p(5, 'F', 'VEZENKOV'), base: null, points: 0, dnp: true, earlier: null, roundPoints: 0, roundDnp: true },
      { slot: 9, position: 'C', role: 'STARTER', player: p(9, 'C', 'MILUTINOV', { teamCode: 'PAN', teamTag: 'PAO' }), base: null, points: null, dnp: false, earlier: null, roundPoints: null, roundDnp: false },
      { slot: 3, position: 'G', role: 'SIXTH', player: p(3, 'G', 'DORSEY'), base: 8, points: 8, dnp: false, earlier: null, roundPoints: 8, roundDnp: false },
      { slot: 4, position: 'G', role: 'BENCH', player: p(4, 'G', 'LARENTZAKIS'), base: 4, points: 2, dnp: false, earlier: null, roundPoints: 2, roundDnp: false },
      { slot: 11, position: 'HC', role: 'COACH', player: p(11, 'HC', 'BARTZOKAS'), base: 10, points: 10, dnp: false, earlier: null, roundPoints: 10, roundDnp: false },
    ],
    captainPlayerId: 1,
    formation: '1-1-1',
    turnScore: 50,
    roundScore: 50,
    roundRank: null,
    final: false,
  };

  it('shows the team at the latest lock with its owner, Round points (0 for one who did not play) and the price of players still to play', async () => {
    server.use(
      http.get(url('/api/public/game-state'), () => HttpResponse.json(gameState({ status: 'GAME_LOCKED' }))),
      http.get(url('/api/userteam-views/42'), () => HttpResponse.json(VIEW)),
      http.get(url('/api/public/market'), () =>
        HttpResponse.json({ season: 'E2026', round: null, fixtures: { PAN: [{ turn: 1, opponentTag: 'OLY', home: true }] }, players: [] }),
      ),
    );
    render(TeamViewPage, { global: { plugins: [signedIn()] } });

    expect(await screen.findByRole('heading', { level: 1, name: 'Downtown Kings' })).toBeTruthy();
    expect(screen.getByText('Maria Georgiou')).toBeTruthy();
    expect((await screen.findByText('Live games')).querySelector('.live-dot.pulse[aria-hidden="true"]')).toBeTruthy();
    expect(screen.queryByText('Read-only')).toBeNull();
    expect(screen.queryByText(/^Lineup at the Turn/)).toBeNull();
    expect(screen.getByText('2,048.6')).toBeTruthy();
    const points = screen.getAllByTestId('token-points').map((t) => t.textContent?.replace(/\s+/g, ' ').trim());
    // Points sit in the name plate; a player who hasn't played yet shows his price and Turn instead.
    expect(points).toEqual(['Round points: 30.0FPT', 'Round points: 0FPT', 'Round points: 8.0FPT', 'Round points: 10.0FPT', 'Round points: 2.0FPT']);
    const milutinov = screen.getByRole('button', { name: 'Open Test Milutinov player card' }).closest('[data-slot]')!;
    expect(milutinov.textContent).toContain('10.0');
    expect(screen.getByRole('button', { name: 'Open Test Walkup player card' }).closest('[data-slot]')!.textContent).toContain('Test Walkup is on fire right now!');
    expect(screen.getByLabelText('Captain')).toBeTruthy();
    // Only the player whose game is on has the dot.
    expect(screen.getAllByTestId('playing-now').map((d) => d.closest('[data-slot]')!.getAttribute('data-slot'))).toEqual(['1']);
    expect(await screen.findAllByText('home against')).toBeTruthy();
    // Nothing to change: no sell, swap or captain buttons.
    expect(screen.queryByRole('button', { name: /^Sell |^Swap / })).toBeNull();
  });

  it('says when the team was not found', async () => {
    server.use(
      http.get(url('/api/public/game-state'), () => HttpResponse.json(gameState())),
      http.get(url('/api/userteam-views/42'), () => HttpResponse.json({ error: 'Team not found.' }, { status: 404 })),
    );
    render(TeamViewPage, { global: { plugins: [signedIn()] } });

    expect(await screen.findByText('Team not found.')).toBeTruthy();
  });
});

describe('home while the final scores are checked', () => {
  it('shows the check hero and the team scores in the Classic card', async () => {
    server.use(
      http.get(url('/api/public/game-state'), () => HttpResponse.json(gameState({ status: 'CHECK_LIVE_SCORES' }))),
      http.get(url('/api/public/home'), () => HttpResponse.json({ round: null, leaders: { night: null, round: null }, news: [] })),
      http.get(url('/api/userteams'), () => HttpResponse.json(LIST)),
    );
    render(HomePage, { global: { plugins: [signedIn()] } });
    const user = userEvent.setup();

    expect(await screen.findByText('being checked')).toBeTruthy();
    expect(screen.getByRole('heading', { level: 1, name: 'Round 16, Turn 1 of 2' }).className).toBe('sr-only');
    expect(screen.queryByText(/then points and rankings are updated/)).toBeNull();
    const scores = await screen.findByTestId('team-scores');
    expect(scores.textContent).toMatch(/^R16(?! so far)/);
    expect(scores.textContent).toContain('96.4');
    expect(scores.textContent).toContain('1,284.5');
    // The change since the last Round, not the number of teams.
    expect(scores.textContent).toContain('61,5946,813, down 6,813 places since the last Round');
    expect(scores.textContent).toContain('4,21268,218, up 68,218 places since the last Round');
    expect(scores.textContent).not.toContain('155,618');
    // Team creation waits for trades to open.
    await user.click(screen.getByRole('button', { name: /Create team/ }));
    expect(screen.getByRole('dialog', { name: 'Team creation is closed' })).toBeTruthy();
  });
});

describe('a page left open while a Turn is completed', () => {
  let state: GameState;
  let list: UserteamList;
  const scored = (seasonScore: number, globalRank: number): UserteamList => ({ ...LIST, items: [{ ...LIST.items[0]!, seasonScore, globalRank, roundScore: null, roundRank: null, latestRound: null }] });

  beforeEach(() => {
    vi.stubGlobal('useRoute', () => ({ params: {}, query, path: '/', fullPath: '/' }));
    state = gameState({ status: 'CHECK_LIVE_SCORES', turn: { number: 2, lockAt: null, confirmed: false } });
    list = scored(42.9, 11);
    server.use(
      http.get(url('/api/public/game-state'), () => HttpResponse.json(state)),
      http.get(url('/api/userteams'), () => HttpResponse.json(list)),
      http.get(url('/api/auth/me'), () => HttpResponse.json({ user: USER })),
    );
  });
  afterEach(() => vi.stubGlobal('useRoute', () => ({ params: { teamId: '42' }, query })));

  /** The next Round opens; the tab coming back makes the page read the game state at once. */
  function complete() {
    state = gameState({ round: { number: 17, name: 'Round 17', turnCount: 2 } });
    list = scored(80.2, 5);
    document.dispatchEvent(new Event('visibilitychange'));
  }

  it('moves the Round and the season total together on the Home card while the games are on', async () => {
    const live = (points: number, seasonScore: number): UserteamList => ({ ...LIST, items: [{ ...LIST.items[0]!, seasonScore, latestRound: { number: 16, points, rank: null, live: true, final: false } }] });
    list = live(9.1, 309.1);
    state = gameState({ status: 'GAME_LOCKED', turn: { number: 2, lockAt: null, confirmed: false } });
    server.use(http.get(url('/api/public/home'), () => HttpResponse.json({ round: null, leaders: { night: null, round: null }, news: [] })));
    render(HomePage, { global: { plugins: [signedIn()] } });
    expect(await screen.findByText('309.1')).toBeTruthy();
    expect(screen.getByText('9.1')).toBeTruthy();
    expect(screen.getByTestId('team-scores').textContent).not.toContain('R16 rank'); // no Round rank during live games

    list = live(5.5, 305.5);
    await waitFor(() => {
      document.dispatchEvent(new Event('visibilitychange'));
      expect(screen.getByText('305.5')).toBeTruthy();
    });
    expect(screen.getByText('5.5')).toBeTruthy();
  });

  it('keeps the last Round played on the Home card once the next one opens', async () => {
    list = { ...LIST, items: [{ ...LIST.items[0]!, roundScore: null, roundRank: null, latestRound: { number: 16, points: 88.1, rank: 3, live: false, final: true } }] };
    state = gameState({ round: { number: 17, name: 'Round 17', turnCount: 2 } });
    server.use(http.get(url('/api/public/home'), () => HttpResponse.json({ round: null, leaders: { night: null, round: null }, news: [] })));
    render(HomePage, { global: { plugins: [signedIn()] } });

    const card = await screen.findByTestId('team-scores');
    expect(card.textContent).toMatch(/(?<!Round )R1688\.1/);
    expect(card.textContent).toContain('R16 rank3');
    expect(card.textContent).not.toContain('so far');
    expect(screen.queryByText(/Team value/)).toBeNull();
  });

  it('shows the new season total, rank and Leaders on Home without a reload', async () => {
    let night = 'DORSEY';
    server.use(
      http.get(url('/api/public/home'), () =>
        HttpResponse.json({
          round: null,
          leaders: { night: { date: '2026-12-12', score: [{ playerCode: '1', surname: night, firstName: 'Test', teamTag: 'OLY', headshotUrl: null, value: 20 }], points: [], rebounds: [], assists: [] }, round: null },
          news: [],
        }),
      ),
    );
    render(AppLayout, { slots: { default: HomePage }, global: { plugins: [signedIn()] } });

    const card = await screen.findByTestId('team-scores');
    expect(card.textContent).toContain('42.9');
    expect(await screen.findByText(/DORSEY/i)).toBeTruthy();

    night = 'BROOKS';
    complete();
    await waitFor(() => expect(screen.getByTestId('team-scores').textContent).toContain('80.2'));
    expect(screen.getByTestId('team-scores').textContent).not.toContain('42.9');
    expect(await screen.findByText(/BROOKS/i)).toBeTruthy();
  });

  it('shows the new ranking on Rankings without a reload', async () => {
    let score = 90.1;
    server.use(
      http.get(url('/api/public/rankings'), () =>
        HttpResponse.json({
          scope: 'season',
          round: null,
          rounds: [],
          items: [{ rank: 1, teamId: 42, name: 'Downtown Kings', ownerName: 'Maria Georgiou', favouriteTeamTag: null, crestUrl: null, score }],
          total: 1,
          page: 1,
          pageSize: 50,
          pages: 1,
        }),
      ),
    );
    render(AppLayout, { slots: { default: RankingsPage }, global: { plugins: [signedIn()] } });

    expect(await screen.findByText('90.1')).toBeTruthy();

    score = 98.1;
    complete();
    expect(await screen.findByText('98.1')).toBeTruthy();
  });
});

describe('account: Round reminders', () => {
  it('switches the Round reminders on and says so', async () => {
    const account: AccountView = {
      id: 5,
      email: 'nikos@example.com',
      role: 'USER',
      firstName: 'Nikos',
      lastName: 'Galis',
      countryCode: 'GR',
      dateOfBirth: '1990-05-14',
      city: 'Athens',
      favouriteTeamCode: 'OLY',
      marketingOptIn: false,
      roundReminders: false,
      hasPassword: true,
      google: null,
      googleConfirmed: false,
    };
    const patches: unknown[] = [];
    server.use(
      http.get(url('/api/account'), () => HttpResponse.json(account)),
      http.get(url('/api/public/teams'), () => HttpResponse.json({ items: [] })),
      http.get(url('/api/public/config'), () => HttpResponse.json({ googleSignIn: false })),
      http.patch(url('/api/account'), async ({ request }) => {
        const body = (await request.json()) as Partial<AccountView>;
        patches.push(body);
        return HttpResponse.json({ ...account, ...body });
      }),
    );
    render(AccountPage, { global: { plugins: [signedIn()] } });
    const user = userEvent.setup();

    const reminders = await screen.findByRole('switch', { name: /Email me before each Round's deadline/ });
    expect((reminders as HTMLInputElement).checked).toBe(false);
    await user.click(reminders);
    await waitFor(() => expect(patches).toEqual([{ roundReminders: true }]));
    expect(await screen.findByText('Round reminders on.')).toBeTruthy();
    expect((screen.getByRole('switch', { name: 'Prize news and offers' }) as HTMLInputElement).checked).toBe(false);
  });
});
