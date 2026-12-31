// Player suggestions: the rules (app/utils/suggestions.ts) and the Suggestions tab of the Stats centre, on a made-up season.
import { render, screen, waitFor, within } from '@testing-library/vue';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { reactive } from 'vue';
import { L, LINE_LENGTH, STATS_PAYLOAD_VERSION, type ScheduleResponse, type SeasonStats, type StatsGame, type StatsPlayer } from '@shared/stats';
import type { MarketPlayer } from '@shared/userteams';
import { AVAILABILITY_VALUE } from '../../src/game/rules';
import { resetGameState } from '~/composables/useGameState';
import StatsPage from '~/pages/stats.vue';
import { indexStats } from '~/utils/stats';
import { AVAILABILITY, buildSuggestions, drawSuggestions, suggestionPools, suggestionRound, type Suggestion } from '~/utils/suggestions';
import { CSRF, server, url } from './setup';

// ---------------------------------------------------------------------------
// Twelve clubs, C01–C12; C01 plays C02, C03 plays C04 and so on in every Round, the odd club at home in odd Rounds.
// Rounds 1–10 are played, 11 and 12 are to come. Every club has a guard with 10 points a game (a draw, so no bonus).
// ---------------------------------------------------------------------------

const PLAYED = 10;
const CLUBS = Array.from({ length: 12 }, (_, i) => `C${String(i + 1).padStart(2, '0')}`);
const clubName = (code: string) => `Club ${Number(code.slice(1))}`;

interface Man {
  id: number;
  club: string;
  position?: StatsPlayer['position'];
  price?: number;
  /** Points and seconds of each Round (1 = the first); undefined: he didn't play. */
  points?: (round: number) => number | undefined;
  seconds?: (round: number) => number;
  market?: Partial<MarketPlayer>;
}
/** The home club's points minus the away club's, for one game. */
type Margin = (home: string, away: string, round: number) => number;

function world(men: Man[], margin: Margin = () => 0) {
  // Priced so high that ten points are never worth it, and enough of them that 10 is no top-ten average by itself.
  const crowd: Man[] = CLUBS.map((club, i) => ({ id: 900 + i, club, price: 30 }));
  const everyone = [...crowd, ...men];
  const players: StatsPlayer[] = everyone.map((m) => ({
    id: m.id,
    code: `P${m.id}`,
    surname: `PLAYER${m.id}`,
    firstName: 'TEST',
    position: m.position ?? 'G',
    club: m.club,
    price: m.price ?? 20,
    initialValue: m.price ?? 20,
    plus: 0,
    availabilityStatus: 'READY',
    availability: 'Ready',
    active: true,
    headshotUrl: null,
  }));
  const games: StatsGame[] = [];
  const lines: number[][] = [];
  for (let round = 1; round <= PLAYED + 2; round++) {
    for (let i = 0; i < CLUBS.length; i += 2) {
      const [home, away] = round % 2 ? [CLUBS[i]!, CLUBS[i + 1]!] : [CLUBS[i + 1]!, CLUBS[i]!];
      const played = round <= PLAYED;
      games.push({ code: `E_${games.length + 1}`, round, turn: 1, home, away, homeScore: played ? 80 + margin(home, away, round) : null, awayScore: played ? 80 : null, overtimes: 0, played, tipOffAt: null, confirmed: true });
      if (!played) continue;
      everyone.forEach((m, pi) => {
        const points = (m.points ?? (() => 10))(round);
        if (m.position === 'HC' || points === undefined || (m.club !== home && m.club !== away)) return;
        const l = new Array<number>(LINE_LENGTH).fill(0);
        l[L.game] = games.length - 1;
        l[L.player] = pi;
        l[L.home] = m.club === home ? 1 : 0;
        l[L.seconds] = (m.seconds ?? (() => 1200))(round);
        l[L.pts] = points;
        lines.push(l);
      });
    }
  }
  const data: SeasonStats = {
    version: STATS_PAYLOAD_VERSION,
    season: 'E2026',
    clubs: CLUBS.map((code) => ({ code, name: clubName(code), shortName: clubName(code), tvCode: code, crestUrl: null })),
    rounds: [],
    games,
    players,
    lines,
    coachLines: [],
  };
  const market: MarketPlayer[] = everyone.map((m, i) => ({
    ...players[i]!,
    teamCode: m.club,
    teamTag: m.club,
    teamName: clubName(m.club),
    crestUrl: null,
    avgScore: null,
    games: PLAYED,
    pickedPct: 50,
    ...m.market,
  }));
  return { data, market, ix: indexStats(data) };
}

const NEXT = PLAYED + 1;
/** The suggestion of player 1, alone in a world of equals. */
function only(man: Partial<Man>, margin?: Margin) {
  const { ix, market } = world([{ id: 1, club: 'C12', ...man }], margin);
  return buildSuggestions(ix, market, NEXT).find((s) => s.player.id === 1);
}
const reasons = (man: Partial<Man>, margin?: Margin) => only(man, margin)?.reasons ?? [];

describe('the reasons of a player', () => {
  // Club 12 is away in Round 11 and its opponent, Club 11, allows guards less than the others: no reason by itself.
  const FORM = 'In great form: his last five games are well above his season';
  const MINUTES = 'Playing more minutes than earlier in the season';

  it('needs a last five 20% and 2 points above the season', () => {
    // Season 10, last five 12 or a little less.
    expect(reasons({ position: 'F', points: (r) => (r > 5 ? 12 : 8) })).toContain(FORM);
    expect(reasons({ position: 'F', points: (r) => (r > 5 ? 11.9 : 8.1) })).not.toContain(FORM);
    // Half as much again, but only one point.
    expect(reasons({ position: 'F', points: (r) => (r > 5 ? 3 : 1) })).not.toContain(FORM);
  });

  it('needs 15% more minutes in the last three games', () => {
    const minutes = (last: number) => (r: number) => (r > 7 ? last : 1000);
    expect(reasons({ position: 'F', seconds: minutes(1240) })).toContain(MINUTES); // 1240 against 1072
    expect(reasons({ position: 'F', seconds: minutes(1220) })).not.toContain(MINUTES);
  });

  it('names a home game only for a player who is better at home', () => {
    const HOME = 'Plays at home, where he is clearly better';
    const better = (r: number) => (r % 2 ? 12 : 10);
    expect(reasons({ club: 'C11', position: 'F', points: better })).toContain(HOME); // odd Rounds at home
    expect(reasons({ club: 'C11', position: 'F', points: (r) => (r % 2 ? 11.9 : 10) })).not.toContain(HOME);
    expect(reasons({ club: 'C12', position: 'F', points: (r) => (r % 2 ? 10 : 12) })).not.toContain(HOME); // away now
  });

  it('counts how often he was worth his price', () => {
    // 1.1 points per credit: 11 for a price of 10.
    expect(reasons({ position: 'F', price: 10, points: () => 11 })).toContain('Worth his price in each of his last five games');
    expect(reasons({ position: 'F', price: 10, points: (r) => (r === 8 ? 10 : 11) })).toContain('Worth his price in four of his last five games');
    expect(reasons({ position: 'F', price: 10, points: (r) => (r > 8 ? 10 : 11) }).join()).not.toContain('Worth his price');
  });

  it('names the four easiest opponents of his position, the easiest first', () => {
    // The guards of the even clubs score more and more, so clubs 11, 9, 7 and 5 allow the most.
    const men = CLUBS.filter((_, i) => i % 2).map((club, i): Man => ({ id: i + 1, club, points: () => 11 + i }));
    const { ix, market } = world(men);
    const named = buildSuggestions(ix, market, NEXT).filter((s) => s.player.id <= 6 && s.reasons.some((r) => r.includes('easiest opponents')));
    expect(named.map((s) => s.player.teamCode).sort()).toEqual(['C06', 'C08', 'C10', 'C12']);
    expect(named.find((s) => s.player.teamCode === 'C12')!.reasons[0]).toBe('Club 11 are among the easiest opponents for guards');
  });

  it('names the ten best averages of a position', () => {
    const men = Array.from({ length: 11 }, (_, i): Man => ({ id: i + 1, club: CLUBS[i]!, position: 'C', points: () => 20 - i }));
    const { ix, market } = world(men);
    const best = buildSuggestions(ix, market, NEXT).filter((s) => s.reasons.includes('One of the best centers this season'));
    expect(best.map((s) => s.player.id).sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  });

  it('gives at most three, the strongest first', () => {
    // Form +67%, minutes, the easiest opponent, a price beaten and a top average at once.
    const list = reasons({ position: 'F', price: 4, points: (r) => (r > 5 ? 25 : 5), seconds: (r) => (r > 7 ? 1800 : 900) });
    expect(list).toHaveLength(3);
    expect(list[0]).toBe(FORM);
    expect(list).toContain('Club 11 are among the easiest opponents for forwards');
    expect(list).toContain(MINUTES);
  });
});

describe('who can be suggested', () => {
  const good: Partial<Man> = { position: 'F', price: 5, points: () => 20 };

  it('leaves out players with no reason, few games, out, inactive or not playing lately', () => {
    expect(only(good)).toBeTruthy();
    const { ix, market } = world([]);
    // 12 equal guards: ten of them are the "best", the last two have no reason unless their opponent is easy.
    expect(buildSuggestions(ix, market, NEXT).every((s) => s.reasons.length > 0)).toBe(true);
    expect(only({ ...good, points: (r) => (r > 6 ? 20 : undefined) })).toBeUndefined(); // 4 games
    expect(only({ ...good, points: (r) => (r > 5 ? 20 : undefined) })).toBeTruthy(); // 5 games
    expect(only({ ...good, points: (r) => (r > 8 ? undefined : 20) })).toBeUndefined(); // missed the last two
    expect(only({ ...good, points: (r) => (r > 9 ? undefined : 20) })).toBeTruthy();
    expect(only({ ...good, market: { availabilityStatus: 'OUT', availability: 'Out' } })).toBeUndefined();
    expect(only({ ...good, market: { active: false } })).toBeUndefined();
  });

  it('leaves out a club without a game in the Round and both clubs of a postponed one', () => {
    const { ix, market, data } = world([{ id: 1, club: 'C12', ...good }]);
    const code = data.games.find((g) => g.round === NEXT && g.away === 'C12')!.code;
    const clubs = new Set(buildSuggestions(ix, market, NEXT, new Set([code])).map((s) => s.player.teamCode));
    expect(clubs.has('C12')).toBe(false);
    expect(clubs.has('C11')).toBe(false);
    expect(clubs.size).toBeGreaterThan(0);
    expect(buildSuggestions(ix, market, 99)).toEqual([]);
  });

  it('says where and against whom the next game is', () => {
    expect(only(good)).toMatchObject({ club: 'Club 12', opponent: 'Club 11', home: false });
  });
});

describe('the estimate', () => {
  it('uses the same availability values as the server', () => {
    expect(AVAILABILITY).toEqual(AVAILABILITY_VALUE);
  });

  it('lowers a player who may not play', () => {
    const good: Partial<Man> = { position: 'F', price: 5, points: () => 20 };
    const ready = only(good)!.value;
    expect(only({ ...good, market: { availabilityStatus: 'DOUBTFUL', availability: 'Doubtful' } })!.value).toBeCloseTo(ready * 0.25);
  });

  it('trusts few games less than many', () => {
    // Both average 20 with a price of 5 (break-even 5.5).
    const many = only({ position: 'F', price: 5, points: () => 20 })!.value;
    const few = only({ position: 'F', price: 5, points: (r) => (r > 5 ? 20 : undefined) })!.value;
    expect(few).toBeLessThan(many);
  });

  it('moves at most 15% for the opponent', () => {
    // The only forward of the league: his opponent allows forwards twelve times the average.
    const value = only({ position: 'F', price: 20 / 1.1, points: () => 20 })!.value;
    expect(value / 20).toBeCloseTo(1.15, 1);
    expect(value).toBeLessThan(20 * 1.15 * 1.05);
  });
});

describe('head coaches', () => {
  const coach = (club: string): Partial<Man> => ({ club, position: 'HC', price: 5 });
  /** `club` wins the Rounds from `from` on and loses the others; the rest draw. */
  const winsFrom = (club: string, from: number): Margin => (home, away, round) => {
    if (home !== club && away !== club) return 0;
    return (round >= from ? 10 : -10) * (home === club ? 1 : -1);
  };

  it('name winning and losing runs from three games on, with the number in words', () => {
    const three = reasons(coach('C11'), winsFrom('C11', 8));
    expect(three).toContain('His team have won their last three games');
    expect(three).toContain('Club 12 have lost their last three games');
    expect(reasons(coach('C11'), winsFrom('C11', 9)).join()).not.toContain('last two');
  });

  it('name a far better record and a strong home', () => {
    const list = reasons(coach('C11'), winsFrom('C11', 1));
    expect(list).toHaveLength(3);
    expect(list[0]).toBe('His team have won their last ten games');
    expect(only(coach('C11'), winsFrom('C11', 1))!.value).toBeCloseTo(23.5); // +10 against −10, at home
    // Five wins to three: a better record, not far better; at home they won all their games.
    const home = reasons(coach('C11'), (h, a, r) => (h === 'C11' ? 10 : a === 'C11' && r < 7 ? 5 : 0));
    expect(home).toContain('Plays at home, where his team have won most of their games');
    expect(home.join()).not.toContain('far more games');
  });

  it('only reach the list when their team should win', () => {
    const { ix, market } = world([{ id: 1, ...coach('C11') } as Man, { id: 2, ...coach('C12') } as Man], winsFrom('C11', 1));
    expect(suggestionPools(buildSuggestions(ix, market, NEXT), 'ALL').coaches.map((s) => s.player.id)).toEqual([1]);
  });
});

describe('the lists', () => {
  const suggestion = (id: number, value: number, over: Partial<MarketPlayer> = {}): Suggestion => ({
    player: { ...world([{ id, club: 'C01' }]).market.at(-1)!, teamCode: `T${id}`, price: 10, ...over },
    club: '',
    opponent: '',
    home: true,
    value,
    reasons: ['x'],
  });
  const ids = (list: Suggestion[]) => list.map((s) => s.player.id);

  it('put every player in one list only, ten in each', () => {
    // 40 players, the best first; the later ones are cheaper and in fewer teams.
    const all = Array.from({ length: 40 }, (_, i) => suggestion(i + 1, 50 - i, { price: 25 - i / 2, pickedPct: 80 - i }));
    const pools = suggestionPools(all, 'ALL');
    expect(ids(pools.top)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    const everyone = [...ids(pools.top), ...ids(pools.value), ...ids(pools.gems)];
    expect(everyone).toHaveLength(30);
    expect(new Set(everyone).size).toBe(30);
    // Fewest teams first, among those left.
    const picked = pools.gems.map((s) => s.player.pickedPct);
    expect(picked).toEqual([...picked].sort((a, b) => a - b));
  });

  it('take two players of a club at most, and nobody poor as a bargain', () => {
    const all = [suggestion(1, 30, { teamCode: 'X' }), suggestion(2, 29, { teamCode: 'X' }), suggestion(3, 28, { teamCode: 'X' }), suggestion(4, 9, { price: 1 })];
    const pools = suggestionPools(all, 'ALL');
    expect(ids(pools.top)).toEqual([1, 2, 4]);
    expect(ids(pools.value)).toEqual([3]);
    expect(ids(suggestionPools([suggestion(9, 9, { price: 1 })], 'ALL').value)).toEqual([]);
  });

  it('follow the position: six players each, coaches only with All and Coaches', () => {
    const all = [
      ...Array.from({ length: 20 }, (_, i) => suggestion(i + 1, 50 - i, { position: i % 2 ? 'G' : 'F' })),
      suggestion(50, 5, { position: 'HC' }),
    ];
    const guards = suggestionPools(all, 'G');
    expect(guards.top).toHaveLength(6);
    expect(guards.top.every((s) => s.player.position === 'G')).toBe(true);
    expect(guards.coaches).toEqual([]);
    expect(ids(suggestionPools(all, 'ALL').coaches)).toEqual([50]);
    expect(suggestionPools(all, 'HC')).toMatchObject({ top: [], value: [], gems: [] });
    expect(ids(suggestionPools(all, 'HC').coaches)).toEqual([50]);
  });

  it('draw the same players for the same seed and others for another, in the order of the list', () => {
    const pool = Array.from({ length: 10 }, (_, i) => i);
    const first = drawSuggestions(pool, 5, '7:21:top');
    expect(first).toHaveLength(5);
    expect(new Set(first).size).toBe(5);
    expect(first).toEqual([...first].sort((a, b) => a - b));
    expect(drawSuggestions(pool, 5, '7:21:top')).toEqual(first);
    const seen = new Set(Array.from({ length: 50 }, (_, user) => drawSuggestions(pool, 5, `${user}:21:top`).join()));
    expect(seen.size).toBeGreaterThan(20);
    expect(drawSuggestions([1, 2], 5, 'x')).toEqual([1, 2]);
    expect(drawSuggestions([], 5, 'x')).toEqual([]);
  });

  it('show the best of a list to more users than the last of it', () => {
    const pool = Array.from({ length: 10 }, (_, i) => i);
    const draws = Array.from({ length: 1000 }, (_, user) => drawSuggestions(pool, 5, `${user}:21:top`));
    const share = (item: number) => draws.filter((d) => d.includes(item)).length / draws.length;
    expect(share(0)).toBeGreaterThan(0.6);
    expect(share(9)).toBeLessThan(0.35);
    expect(share(9)).toBeGreaterThan(0.02);
  });
});

describe('the Round', () => {
  it('is the current one while trades are open, else the next with games', () => {
    const { ix } = world([]);
    expect(suggestionRound(ix, 'TRADES_OPEN', 11)).toBe(11);
    expect(suggestionRound(ix, 'LIVE', 11)).toBe(12);
    expect(suggestionRound(ix, 'SUBS_OPEN', 12)).toBeNull();
    expect(suggestionRound(ix, null, null)).toBe(11);
  });
});

// ---------------------------------------------------------------------------
// The tab
// ---------------------------------------------------------------------------

const route = reactive({ hash: '#suggestions', path: '/stats', query: {} });
const navigate = vi.fn();
const POSITIONS = ['G', 'F', 'C'] as const;

describe('Suggestions tab', () => {
  let data: SeasonStats;
  let players: MarketPlayer[];
  let outcomes: Record<string, string>;
  let user: { id: number } | null;

  const schedule = (): ScheduleResponse => ({
    season: 'E2026',
    currentRound: NEXT,
    clubs: data.clubs,
    rounds: [{ number: NEXT, name: 'Round 11', phase: 'RS', status: 'OPEN', turns: [{ number: 1, gameDate: '2027-01-06', lockAt: null, games: data.games.filter((g) => g.round === NEXT).map((g) => ({ ...g, outcome: outcomes[g.code] ?? 'PLAYED' })) }] }],
  });
  const game = (status: string) => ({ status, statusChangedAt: null, round: { number: NEXT, name: 'Round 11', turnCount: 1 }, turn: null, liveGames: 0, firstGame: null, sponsor: null });

  beforeEach(() => {
    setActivePinia(createPinia());
    resetGameState();
    route.hash = '#suggestions';
    vi.stubGlobal('definePageMeta', () => {});
    vi.stubGlobal('useHead', () => {});
    vi.stubGlobal('navigateTo', navigate);
    vi.stubGlobal('useRoute', () => route);
    // 36 players (three per club) who are worth their price, and a coach whose team wins every game.
    const men = Array.from({ length: 36 }, (_, i): Man => ({ id: i + 1, club: CLUBS[i % 12]!, position: POSITIONS[i % 3]!, price: 6 + (i % 7), points: () => 16 + (i % 9), market: { pickedPct: i } }));
    const made = world([...men, { id: 100, club: 'C01', position: 'HC', price: 7 }], (home, away) => (home === 'C01' ? 10 : away === 'C01' ? -10 : 0));
    data = made.data;
    players = made.market;
    outcomes = {};
    user = { id: 7 };
    document.cookie = `csrf_token=${CSRF}; path=/`;
    server.use(
      http.get(url('/api/public/game-state'), () => HttpResponse.json(game('TRADES_OPEN'))),
      http.get(url('/api/public/stats/season'), () => HttpResponse.json(data)),
      http.get(url('/api/public/market'), () => HttpResponse.json({ season: 'E2026', round: { number: NEXT, name: 'Round 11' }, fixtures: {}, players })),
      http.get(url('/api/public/schedule'), () => HttpResponse.json(schedule())),
      http.get(url('/api/auth/me'), () => (user ? HttpResponse.json({ user: { ...user, name: 'Test', email: 'test@example.com', role: 'USER' } }) : HttpResponse.json({ error: 'Sign in.' }, { status: 401 }))),
      http.post(url('/api/auth/refresh'), () => HttpResponse.json({ error: 'Sign in.' }, { status: 401 })),
    );
  });
  afterEach(() => vi.unstubAllGlobals());

  async function open() {
    render(StatsPage, { global: { plugins: [createPinia()] } });
    await screen.findByRole('heading', { level: 2, name: /^Suggestions for Round/ });
    return userEvent.setup();
  }
  const list = (title: string) => screen.getByRole('list', { name: title });
  const rows = (title: string) => [...list(title).children] as HTMLElement[];
  const shown = (title: string) => within(list(title)).getAllByRole('button').map((b) => b.textContent?.replace(/\s+/g, ' ').trim());

  it('opens from its address, with four lists, each player with his reasons', async () => {
    await open();
    expect(screen.getByRole('tab', { name: 'Suggestions' }).getAttribute('aria-selected')).toBe('true');
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('Suggestions for Round 11');
    expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual(['Top picks', 'Best value', 'Hidden gems', 'Head coaches']);
    expect(rows('Top picks')).toHaveLength(5);
    expect(rows('Head coaches')).toHaveLength(1);
    for (const row of rows('Top picks')) expect(within(within(row).getByRole('list', { name: 'Why' })).getAllByRole('listitem').length).toBeGreaterThan(0);
    expect(rows('Head coaches')[0]!.textContent).toContain('home to Club 2');
    expect(screen.getByText(/this is your selection/)).toBeTruthy();
    // Reasons in words: no points, averages or popularity.
    expect(screen.queryByText(/FPT|%|average/)).toBeNull();
  });

  it('shows the whole list and back, keeping the focus', async () => {
    const mouse = await open();
    const before = shown('Top picks');
    const button = screen.getByRole('button', { name: 'Show all 10: Top picks' });
    expect(button.getAttribute('aria-expanded')).toBe('false');
    await mouse.click(button);
    expect(rows('Top picks')).toHaveLength(10);
    const fewer = screen.getByRole('button', { name: 'Show fewer: Top picks' });
    expect(fewer.getAttribute('aria-expanded')).toBe('true');
    expect(document.activeElement).toBe(fewer);
    await mouse.click(fewer);
    expect(shown('Top picks')).toEqual(before);
  });

  it('filters by position', async () => {
    const mouse = await open();
    await mouse.click(screen.getByRole('button', { name: 'Centers' }));
    expect(screen.getByRole('button', { name: 'Centers' }).getAttribute('aria-pressed')).toBe('true');
    expect(rows('Top picks').every((row) => row.textContent?.includes('Center,'))).toBe(true);
    expect(screen.queryByRole('heading', { name: 'Head coaches' })).toBeNull();
    await mouse.click(screen.getByRole('button', { name: 'HC, head coaches' }));
    expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual(['Head coaches']);
  });

  it('gives a visitor one selection and a link to sign in', async () => {
    user = null;
    await open();
    expect((await screen.findByRole('link', { name: 'Sign in' })).getAttribute('href')).toBe('/login?next=%2Fstats%23suggestions');
    expect(screen.queryByText(/this is your selection/)).toBeNull();
    expect(rows('Top picks')).toHaveLength(5);
  });

  it('shows the status and the comment of a player who may not play', async () => {
    players = players.map((p) => (p.id === 9 ? { ...p, price: 1, availabilityStatus: 'EXPECTED', availability: 'Expected', availabilityNote: 'Ankle' } : p));
    const mouse = await open();
    for (const button of screen.getAllByRole('button', { name: /^Show all/ })) await mouse.click(button);
    expect(screen.getByText('Expected').closest('p')?.textContent).toBe('Expected: Ankle');
  });

  it('leaves out the clubs of a postponed game', async () => {
    const off = data.games.find((g) => g.round === NEXT && g.home === 'C01')!;
    outcomes = { [off.code]: 'POSTPONED' };
    const mouse = await open();
    for (const button of screen.getAllByRole('button', { name: /^Show all/ })) await mouse.click(button);
    expect(screen.queryByText(/, Club (1|2)$/)).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Head coaches' })).toBeNull();
  });

  it('looks at the next Round once the trades are closed', async () => {
    server.use(http.get(url('/api/public/game-state'), () => HttpResponse.json(game('LIVE'))));
    await open();
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('Suggestions for Round 12');
  });

  it('opens the player pop-up', async () => {
    let asked = '';
    server.use(
      http.get(url('/api/public/players/:code/card'), ({ params }) => {
        asked = String(params.code);
        return HttpResponse.json({ error: 'Player not found.' }, { status: 404 });
      }),
    );
    const mouse = await open();
    await mouse.click(within(rows('Top picks')[0]!).getByRole('button'));
    await waitFor(() => expect(asked).toMatch(/^P\d+$/));
    expect(screen.getByRole('dialog')).toBeTruthy();
  });

  it('says so when the players cannot be loaded, and before anyone can be suggested', async () => {
    server.use(http.get(url('/api/public/market'), () => HttpResponse.json({ error: 'No.' }, { status: 500 })));
    const { unmount } = render(StatsPage, { global: { plugins: [createPinia()] } });
    expect((await screen.findByRole('alert')).textContent).toContain('could not be loaded');
    unmount();
    server.use(http.get(url('/api/public/market'), () => HttpResponse.json({ season: 'E2026', round: null, fixtures: {}, players: [] })));
    await open();
    expect(screen.getByText(/Nobody to suggest here yet/)).toBeTruthy();
  });

  it('is the last tab for the arrow keys', async () => {
    const mouse = await open();
    screen.getByRole('tab', { name: 'Suggestions' }).focus();
    await mouse.keyboard('{ArrowRight}');
    expect(navigate).toHaveBeenLastCalledWith({ hash: '' }, { replace: true });
    await mouse.keyboard('{ArrowLeft}');
    expect(navigate).toHaveBeenLastCalledWith({ hash: '#suggestions' }, { replace: true });
  });
});
