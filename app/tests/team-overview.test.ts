// The team overview page: points and ranks per status, the leagues, the way to the roster, and the pencil's dialog.
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/vue';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { createPinia, setActivePinia } from 'pinia';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TeamOverview, UserteamList } from '@shared/userteams';
import { resetGameState } from '~/composables/useGameState';
import TeamOverviewPage from '~/pages/team/[teamId]/index.vue';
import type { GameState, GameStatus } from '~/types/api';
import { CSRF, server, url } from './setup';

const navigateTo = vi.fn(async () => {});
let teamId = '7';
beforeAll(() => {
  vi.stubGlobal('definePageMeta', () => {});
  vi.stubGlobal('useHead', () => {});
  vi.stubGlobal('navigateTo', navigateTo);
  vi.stubGlobal('useRoute', () => ({ params: { teamId } }));
});
afterAll(() => vi.unstubAllGlobals());
beforeEach(() => {
  setActivePinia(createPinia());
  document.cookie = `csrf_token=${CSRF}; path=/`;
  teamId = '7';
  navigateTo.mockClear();
});
afterEach(() => {
  cleanup(); // unmount before the shared game state is reset
  resetGameState();
});

const LIST: UserteamList = { items: [], maxTeams: 2, totalTeams: 155618, newTeamBudget: 100, roundsPlayed: 0, joiningRound: null, budget: 100, lateJoinPerRound: 0.3, maxPerClub: 4 };
const overview = (over: Partial<TeamOverview> = {}): TeamOverview => ({
  team: { id: 7, name: 'Galis Fans', saved: true, favouriteTeamTag: 'PAO', crestUrl: null },
  round: { number: 19, points: 159.4, rank: 95507, live: false, final: true },
  seasonScore: 2903,
  leagues: [
    { kind: 'global', code: null, name: 'Global League', rank: 29174, total: 525111 },
    { kind: 'country', code: 'GR', name: 'Greece', rank: 12534, total: 201455 },
    { kind: 'club', code: 'PAN', name: 'Panathinaikos', rank: 5202, total: 80120 },
  ],
  personalLeagues: [],
  ...over,
});
const gameState = (status: GameStatus): GameState => ({
  status,
  statusChangedAt: null,
  round: { number: 20, name: 'Round 20', turnCount: 2 },
  turn: { number: 1, lockAt: new Date(Date.now() + 6.5 * 86_400_000).toISOString(), confirmed: true },
  liveGames: 0,
  firstGame: null,
  sponsor: null,
});

function show(data: TeamOverview = overview(), status: GameStatus = 'TRADES_OPEN') {
  server.use(
    http.get(url('/api/public/game-state'), () => HttpResponse.json(gameState(status))),
    http.get(url('/api/userteams'), () => HttpResponse.json(LIST)),
    http.get(url('/api/userteams/7/overview'), () => HttpResponse.json(data)),
  );
  render(TeamOverviewPage);
  return userEvent.setup();
}
const heading = () => screen.findByRole('heading', { level: 1, name: 'Galis Fans' });

describe('team overview', () => {
  it('shows the last Round, the total, the game status and the way to the roster', async () => {
    show();
    await heading();

    expect(screen.getByText('Rank R19').parentElement!.textContent).toContain('95,507');
    expect(screen.getByText('FPT R19').parentElement!.textContent).toContain('159.4');
    expect(screen.getByText('FPT total').parentElement!.textContent).toContain('2,903.0');
    const status = await screen.findByRole('group', { name: 'Game status' });
    expect(within(status).getByText('Trades open')).toBeTruthy();
    expect(within(status).getByText('Round 20')).toBeTruthy();
    expect(within(status).getByRole('timer').textContent).toContain('6 days');
    expect(screen.getByRole('link', { name: 'Manage team' }).getAttribute('href')).toBe('/team/7/roster');
  });


  it('links each main league to its rankings, and says what comes later', async () => {
    show();
    await heading();

    const leagues = within(screen.getByRole('region', { name: 'Main leagues' }));
    const links = leagues.getAllByRole('link');
    expect(links.map((l) => l.getAttribute('href'))).toEqual(['/rankings', '/rankings?country=GR', '/rankings?club=PAN']);
    expect(links[1]!.textContent).toMatch(/Greece.*12,534.*over 201,455/s);
    // The country's flag, from our own site; its letters if the flag can't load.
    const flag = links[1]!.querySelector('img')!;
    expect(flag.getAttribute('src')).toBe('/flags/gr.svg');
    await fireEvent.error(flag);
    expect(links[1]!.textContent).toContain('GR');
    // The club's code is never shown, only its tag.
    expect(links[2]!.textContent).not.toContain('PAN');
    expect(leagues.getByRole('heading', { name: 'Trophy Cup' })).toBeTruthy();
  });

  it('lists the personal leagues with the team\'s rank, and the ways into a league', async () => {
    show(
      overview({
        personalLeagues: [
          { id: 3, name: 'Office League', visibility: 'PRIVATE', firstRound: 18, started: true, rank: 2, teams: 14 },
          { id: 4, name: 'Hoops Open', visibility: 'PUBLIC', firstRound: 21, started: false, rank: null, teams: 1 },
        ],
      }),
    );
    await heading();

    const section = within(screen.getByRole('region', { name: 'Personal leagues' }));
    expect(section.getByText('2 of 20')).toBeTruthy();
    expect(section.getAllByRole('link').map((l) => l.getAttribute('href'))).toEqual(['/leagues/new?team=7', '/leagues?team=7', '/leagues/3', '/leagues/4']);
    expect(section.getByRole('link', { name: /Office League/ }).textContent).toMatch(/Private · since Round 18.*2.*over 14/s);
    expect(section.getByRole('link', { name: /Hoops Open/ }).textContent).toMatch(/Public · starts in Round 21.*none yet.*over 1/s);
  });

  it('joins with a code: a wrong one keeps the dialog open with the message, a good one opens the league', async () => {
    const user = show();
    const sent: unknown[] = [];
    server.use(
      http.post(url('/api/leagues/join'), async ({ request }) => {
        const body = (await request.json()) as { code: string };
        sent.push(body);
        return body.code === 'k7qm2-xb9tr' ? HttpResponse.json({ id: 3 }) : HttpResponse.json({ error: 'No league found.' }, { status: 404 });
      }),
    );
    await heading();
    expect(screen.getByText(/You aren't in a personal league yet/)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Join with a code' }));
    const dialog = within(screen.getByRole('dialog', { name: 'Join with a code' }));
    const code = dialog.getByLabelText<HTMLInputElement>('League code');

    await user.type(code, 'nonsense');
    await user.click(dialog.getByRole('button', { name: 'Join league' }));
    expect(await dialog.findByText(/No league has this code/)).toBeTruthy();
    expect(sent).toEqual([]);

    await user.clear(code);
    await user.type(code, 'AAAAA-AAAAA');
    await user.click(dialog.getByRole('button', { name: 'Join league' }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(await dialog.findByText(/No league has this code/)).toBeTruthy();
    expect(code.getAttribute('aria-invalid')).toBe('true');
    expect(navigateTo).not.toHaveBeenCalled();

    await user.clear(code);
    await user.type(code, 'k7qm2-xb9tr');
    await user.click(dialog.getByRole('button', { name: 'Join league' }));
    await waitFor(() => expect(navigateTo).toHaveBeenCalledWith('/leagues/3'));
    expect(sent[1]).toEqual({ teamId: 7, code: 'k7qm2-xb9tr' });
  });

  it('asks for the country when the manager has none', async () => {
    show(overview({ leagues: overview().leagues.filter((l) => l.kind !== 'country') }));
    await heading();
    expect(screen.getByRole('link', { name: /Add your country/ }).getAttribute('href')).toBe('/account');
  });

  it('marks Live games with the pulsing dot, the other modes without', async () => {
    show(overview(), 'GAME_LOCKED');
    expect((await screen.findByText('Live games')).querySelector('.live-dot.pulse[aria-hidden="true"]')).toBeTruthy();
    cleanup();
    resetGameState();
    show(overview(), 'TRADES_OPEN');
    expect((await screen.findByText('Trades open')).querySelector('.live-dot')).toBeNull();
  });

  it('says "so far" and "View team" while games are on, and locks the name and delete', async () => {
    const user = show(overview({ round: { number: 20, points: 61.5, rank: null, live: true, final: false } }), 'GAME_LOCKED');
    await heading();

    expect(await screen.findByRole('link', { name: 'View team' })).toBeTruthy();
    expect(screen.getByText('so far')).toBeTruthy();
    expect(screen.getByText('after this Turn')).toBeTruthy();
    expect(screen.queryByRole('timer')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Edit team: name, delete' }));
    expect(screen.getByLabelText<HTMLInputElement>('Team name').disabled).toBe(true);
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Delete team' }).disabled).toBe(true);
    expect(screen.getByText(/Live games: the team can't be changed now/)).toBeTruthy();
  });

  it('tells a new team to pick its players', async () => {
    show(overview({ team: { ...overview().team, saved: false }, round: null, seasonScore: 0 }));
    await heading();
    expect(screen.getByText('Pick your players')).toBeTruthy();
    expect(screen.queryByText('FPT total')).toBeNull();
    expect(screen.getByText(/Save your team first/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Join with a code' })).toBeNull();
  });

  it('says so when the team does not exist', async () => {
    teamId = 'abc';
    show();
    expect(await screen.findByText('This team does not exist.')).toBeTruthy();
  });
});

describe('the pencil', () => {
  it('changes the name', async () => {
    const user = show();
    let sent: unknown;
    server.use(
      http.patch(url('/api/userteams/7'), async ({ request }) => {
        sent = await request.json();
        return HttpResponse.json({});
      }),
    );
    await heading();
    await user.click(screen.getByRole('button', { name: 'Edit team: name, delete' }));
    const name = screen.getByLabelText<HTMLInputElement>('Team name');
    expect(name.value).toBe('Galis Fans');
    await user.clear(name);
    await user.click(screen.getByRole('button', { name: 'Save name' }));
    expect(sent).toBeUndefined();
    expect(name.getAttribute('aria-invalid')).toBe('true');

    await user.type(name, 'Paint Wolves');
    await user.click(screen.getByRole('button', { name: 'Save name' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Paint Wolves' })).toBeTruthy();
    expect(sent).toEqual({ name: 'Paint Wolves' });
    expect(screen.getByText('Team name saved.')).toBeTruthy();
  });

  it('shows a refused name at the field', async () => {
    const user = show();
    server.use(http.patch(url('/api/userteams/7'), () => HttpResponse.json({ error: 'Check the fields.', fields: { name: ['This name is taken. Try another one.'] } }, { status: 400 })));
    await heading();
    await user.click(screen.getByRole('button', { name: 'Edit team: name, delete' }));
    await user.type(screen.getByLabelText('Team name'), ' 2');
    await user.click(screen.getByRole('button', { name: 'Save name' }));
    expect(await screen.findByText('This name is taken. Try another one.')).toBeTruthy();
    expect(screen.getByRole('heading', { level: 1, name: 'Galis Fans' })).toBeTruthy();
  });

  it('deletes the team only after its name is typed, then goes home', async () => {
    const user = show();
    const sent: unknown[] = [];
    server.use(
      http.delete(url('/api/userteams/7'), async ({ request }) => {
        sent.push(await request.json());
        return new HttpResponse(null, { status: 204 });
      }),
    );
    await heading();
    await screen.findByText('Trades open');
    await user.click(screen.getByRole('button', { name: 'Edit team: name, delete' }));
    await user.click(screen.getByRole('button', { name: 'Delete team' }));

    const typed = await screen.findByLabelText('Type Galis Fans to confirm');
    await user.type(typed, 'galis');
    await user.click(screen.getByRole('button', { name: 'Delete team' }));
    expect(await screen.findByText('The name does not match.')).toBeTruthy();
    expect(sent).toEqual([]);

    await user.clear(typed);
    await user.type(typed, 'Galis Fans');
    await user.click(screen.getByRole('button', { name: 'Delete team' }));
    await waitFor(() => expect(navigateTo).toHaveBeenCalledWith('/', { replace: true }));
    expect(sent).toEqual([{ confirm: 'Galis Fans' }]);
  });

  it('has delete switched off during Substitutions open', async () => {
    const user = show(overview(), 'SUBS_OPEN');
    await heading();
    await screen.findByText('Substitutions open');
    await user.click(screen.getByRole('button', { name: 'Edit team: name, delete' }));
    expect(screen.getByLabelText<HTMLInputElement>('Team name').disabled).toBe(false);
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Delete team' }).disabled).toBe(true);
    expect(screen.getByText('You can delete a team when trades are open.')).toBeTruthy();
  });
});
