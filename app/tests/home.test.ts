import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/vue';
import { http, HttpResponse } from 'msw';
import { createPinia, setActivePinia } from 'pinia';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetGameState } from '~/composables/useGameState';
import HomePage from '~/pages/index.vue';
import { useSessionStore } from '~/stores/session';
import type { GameState, HomeData, NewsCard, PublicGame } from '~/types/api';
import { server, url } from './setup';

const NOW = new Date('2026-12-15T15:00:00Z');
const HOME: HomeData = { round: null, leaders: { night: null, round: null }, news: [] };
const team = (code: string, name: string) => ({ code, tag: code, name, shortName: name, crestUrl: null });

function gameState(over: Partial<GameState> = {}): GameState {
  return {
    status: 'TRADES_OPEN',
    statusChangedAt: null,
    round: { number: 17, name: 'Round 17', turnCount: 2 },
    turn: { number: 1, lockAt: new Date(NOW.getTime() + (5 * 3600 + 4 * 60 + 3) * 1000).toISOString(), confirmed: true },
    firstGame: { home: team('OLY', 'Olympiacos'), away: team('PAN', 'Panathinaikos'), tipOffAt: new Date(NOW.getTime() + (5 * 3600 + 4 * 60 + 3) * 1000).toISOString() },
    liveGames: 0,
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

function show(state: GameState, user: { id: number; name: string; email: string; role: 'USER' } | null = null, home: HomeData = HOME, news: NewsCard[] = []) {
  server.use(
    http.get(url('/api/public/game-state'), () => HttpResponse.json(state)),
    http.get(url('/api/public/home'), () => HttpResponse.json(home)),
    http.get(url('/api/public/news'), () => HttpResponse.json({ items: news, total: news.length, page: 1, pageSize: 9, pages: 1 })),
  );
  const pinia = createPinia();
  setActivePinia(pinia);
  const session = useSessionStore();
  if (user) session.signedIn(user);
  else session.$patch({ checked: true });
  return render(HomePage, { global: { plugins: [pinia] } });
}

describe('the scrolling headlines on Home', () => {
  const news = ['One', 'Two'].map((title) => ({ slug: title.toLowerCase(), title, summary: '', imageUrl: null, publishedAt: NOW.toISOString() }));

  it('links each headline once for the keyboard and screen readers, and can be paused', async () => {
    show(gameState(), null, HOME, news);

    const line = within(await screen.findByRole('region', { name: 'Headlines' }));
    await line.findByRole('link', { name: 'One' });
    expect(line.getAllByRole('link').map((l) => [l.textContent, l.getAttribute('href')])).toEqual([['News', '/news'], ['One', '/news/one'], ['Two', '/news/two']]);
    // The copy that fills the gap: seen and clicked, but not read out or reached with Tab.
    const copy = line.getAllByRole('link', { hidden: true }).slice(3);
    expect(copy.map((l) => l.getAttribute('tabindex'))).toEqual(['-1', '-1']);
    await fireEvent.click(line.getByRole('button', { name: 'Pause headlines' }));
    expect(line.getByRole('button', { name: 'Play headlines' })).toBeTruthy();
  });

  it('is left out when there is no news', async () => {
    show(gameState());
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Headlines' })).toBeNull());
  });
});

describe('Leaders on Home', () => {
  it('lists the top players of each category, of the night or of the Round', async () => {
    const leader = (surname: string, value: number) => [{ playerCode: surname, surname, firstName: 'Test', teamCode: 'PAN', teamTag: 'PAO', jerseyNumber: '4', value }];
    const night = { date: '2026-12-14', score: leader('FRANCISCO', 27.5), points: leader('BROWN', 20), rebounds: leader('LESSORT', 8), assists: leader('DOTSON', 4) };
    const round = { number: 16, score: leader('BRYANT', 34), points: leader('PUNTER', 25), rebounds: leader('VEZENKOV', 12), assists: leader('JONES', 9) };
    show(gameState(), null, { ...HOME, leaders: { night, round } });
    const list = (name: string) => {
      const region = within(screen.getByRole('region', { name }));
      return [region.getByRole('button').querySelector('.uppercase')!.textContent, region.getAllByRole('cell')[1]!.textContent];
    };

    // The Round comes first.
    const rebounds = await screen.findByRole('region', { name: 'Rebounds' });
    // His club's jersey with his number, never a photo.
    expect([...rebounds.querySelectorAll('svg text')].map((t) => t.textContent)).toEqual(['PAO', '4']);
    expect(rebounds.querySelector('img')).toBeNull();
    expect(screen.getByRole('button', { name: 'Round 16' }).getAttribute('aria-pressed')).toBe('true');
    expect(list('Fantasy score')).toEqual(['BRYANT Test', '34']);
    await fireEvent.click(screen.getByRole('button', { name: 'Of the night' }));
    expect(list('Fantasy score')).toEqual(['FRANCISCO Test', '27.5']);
    expect(list('Points')).toEqual(['BROWN Test', '20']);
    expect(list('Rebounds')).toEqual(['LESSORT Test', '8']);
    expect(list('Assists')).toEqual(['DOTSON Test', '4']);

    await fireEvent.click(screen.getByRole('button', { name: 'Round 16' }));
    expect(screen.getByRole('button', { name: 'Round 16' }).getAttribute('aria-pressed')).toBe('true');
    expect(list('Fantasy score')).toEqual(['BRYANT Test', '34']);
    expect(list('Assists')).toEqual(['JONES Test', '9']);

    // A click asks for the player's card; one that can't be loaded says so on the page.
    server.use(http.get(url('/api/public/players/JONES/card'), () => HttpResponse.json({ error: 'Player not found.' }, { status: 404 })));
    await fireEvent.click(within(screen.getByRole('region', { name: 'Assists' })).getByRole('button', { name: /JONES Test/ }));
    expect((await screen.findByRole('alert')).textContent).toBe('Player not found.');
  });
});

describe('home hero', () => {
  it('counts down to a confirmed lock and invites a visitor in', async () => {
    show(gameState());

    expect(await screen.findByRole('heading', { level: 1, name: 'Round 17, Turn 1 of 2 locks in' })).toBeTruthy();
    expect(screen.getByText(/^5/).textContent?.replace(/\s+/g, '')).toBe('5h04m03s');
    expect(screen.getByText(/^First tip-off:/).textContent?.trim()).toMatch(/^First tip-off: .+ vs .+, \d{2}\/\d{2}\/\d{4}, \d{2}:\d{2}$/);
    expect(screen.getByRole('link', { name: 'How to play' }).getAttribute('href')).toBe('/rules');
    expect(screen.queryByRole('link', { name: 'My team' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Create account' })).toBeTruthy();
  });

  it('counts the days and leaves out a unit at 0', async () => {
    const lockAt = new Date(NOW.getTime() + ((6 * 24 * 60 + 11) * 60 + 12) * 1000).toISOString();
    show(gameState({ turn: { number: 1, lockAt, confirmed: true } }));

    expect((await screen.findByText(/^6/)).textContent?.trim()).toBe('6d 11m 12s');
  });

  it('shows TBC while the lock time is not confirmed, with substitutions open', async () => {
    show(gameState({ status: 'SUBS_OPEN', turn: { number: 2, lockAt: null, confirmed: false } }));

    expect(await screen.findByText('TBC')).toBeTruthy();
    expect(screen.getByText(/^First tip-off:/).textContent?.trim()).toMatch(/ vs .+, time to be confirmed$/);
  });

  it('shows Games on while the game is locked', async () => {
    show(gameState({ status: 'GAME_LOCKED' }));

    expect(await screen.findByText('Games on')).toBeTruthy();
    expect(document.querySelector('.live-dot.signal')).toBeTruthy();
    // The Round and Turn are in the status strip: here for screen readers only.
    expect(screen.getByRole('heading', { level: 1, name: 'Round 17, Turn 1 of 2' }).className).toBe('sr-only');
    expect(screen.queryByText(/The game is locked/)).toBeNull();
  });

  it('never shows Create team to a player who already has 2 teams, not even while the teams load', async () => {
    let answer!: () => void;
    const loaded = new Promise<void>((resolve) => (answer = resolve));
    const team = (id: number, teamNumber: number) => ({
      id,
      teamNumber,
      name: `Team ${id}`,
      favouriteTeamCode: 'OLY',
      bank: 0,
      value: 100,
      saved: true,
      seasonScore: 0,
      globalRank: null,
      roundScore: null,
      roundRank: null,
      latestRound: null,
    });
    server.use(
      http.get(url('/api/userteams'), async () => {
        await loaded;
        return HttpResponse.json({ items: [team(7, 1), team(8, 2)], maxTeams: 2, totalTeams: 155618, newTeamBudget: 100, roundsPlayed: 0, joiningRound: null, budget: 100, lateJoinPerRound: 0.3, maxPerClub: 4 });
      }),
    );
    show(gameState(), { id: 5, name: 'Nikos Galis', email: 'nikos@example.com', role: 'USER' });

    expect(await screen.findByRole('heading', { level: 1, name: /Round 17/ })).toBeTruthy();
    expect(screen.queryByRole('link', { name: /Create team/ })).toBeNull();
    answer();
    expect(await screen.findByRole('link', { name: /Team 8/ })).toBeTruthy();
    expect(screen.queryByRole('link', { name: /Create team/ })).toBeNull();
  });

  it('shows the intro before a Round is set, and the player\'s teams and Create team to a player', async () => {
    server.use(
      http.get(url('/api/userteams'), () =>
        HttpResponse.json({
          items: [{ id: 7, teamNumber: 1, name: 'Galis Fans', favouriteTeamCode: 'OLY', bank: 0.5, value: 104.5, saved: true, seasonScore: 0, globalRank: null, roundScore: null, roundRank: null, latestRound: null }],
          maxTeams: 2,
          totalTeams: 155618, newTeamBudget: 104.5,
          roundsPlayed: 0,
          joiningRound: null,
          budget: 100,
          lateJoinPerRound: 0.3,
          maxPerClub: 4,
        }),
      ),
    );
    show(gameState({ round: null, turn: null, firstGame: null }), { id: 5, name: 'Nikos Galis', email: 'nikos@example.com', role: 'USER' });

    expect(await screen.findByRole('heading', { level: 1, name: /Your team\.\s*Every game counts\./ })).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'My team' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'How to play' })).toBeNull();
    expect((await screen.findByRole('link', { name: /Galis Fans/ })).getAttribute('href')).toBe('/team/7');
    expect(screen.getByRole('link', { name: /Create team/ }).textContent).toContain('1 of 2 teams used');
    expect(screen.queryByRole('link', { name: 'Create account' })).toBeNull();
  });
});

describe('home Round games', () => {
  const game = (gameCode: string, home: string, away: string): PublicGame => ({
    gameCode,
    home: team(home, `${home} full name`),
    away: team(away, `${away} full name`),
    tipOffAt: null,
    confirmed: false,
    played: false,
    homeScore: null,
    awayScore: null,
  });
  const turn1 = { number: 1, gameDate: '2026-12-15', games: [game('E2026_1', 'OLY', 'PAN')] };
  const turn2 = { number: 2, gameDate: '2026-12-16', games: [game('E2026_2', 'BAR', 'PAR')] };

  it('gives each Turn a column of its own on large screens, Turn 1 first, after Leaders in reading order', async () => {
    show(gameState(), null, { ...HOME, round: { number: 17, name: 'Round 17', turns: [turn1, turn2] } });

    const games = await screen.findByRole('region', { name: 'Round 17 games' });
    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual(['Classic fantasy', 'Leaders', 'Round 17 games']);
    const [first, second] = within(games).getAllByRole('list');
    expect(within(first!).getByRole('listitem', { name: /^OLY full name against PAN full name/ })).toBeTruthy();
    expect(within(second!).getByRole('listitem', { name: /^BAR full name against PAR full name/ })).toBeTruthy();
    expect(games.querySelector('.xl\\:grid-cols-2')?.children).toHaveLength(2);
    expect(screen.queryByRole('link', { name: 'Round 17 games' })).toBeNull();
  });

  it('shows the score so far of a game that is on, and Final once it is over', async () => {
    const games = [
      { ...game('E2026_1', 'OLY', 'PAN'), live: true, homeScore: 41, awayScore: 38 },
      { ...game('E2026_2', 'BAR', 'PAR'), played: true, homeScore: 80, awayScore: 75 },
    ];
    show(gameState(), null, { ...HOME, round: { number: 17, name: 'Round 17', turns: [{ ...turn1, games }] } });

    const live = await screen.findByRole('listitem', { name: 'OLY full name 41, PAN full name 38, live' });
    expect(live.textContent).toMatch(/41\s*-\s*38\s*Live/);
    expect(screen.getByRole('listitem', { name: /, final$/ }).textContent).toMatch(/80\s*-\s*75\s*Final/);
  });

  it('keeps the full width for a Round with one Turn', async () => {
    show(gameState(), null, { ...HOME, round: { number: 17, name: 'Round 17', turns: [turn1] } });

    const games = await screen.findByRole('region', { name: 'Round 17 games' });
    expect(games.querySelector('.xl\\:grid-cols-2')).toBeNull();
  });
});
