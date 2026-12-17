// Phase 7 in the player app: the season stats helpers (app/utils/stats.ts), the stats store (ETag revalidation),
// and the Stats, Lineups, Schedule and Standings pages, on a small hand-made season.
import { cleanup, render, screen, waitFor, within } from '@testing-library/vue';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { createPinia, setActivePinia } from 'pinia';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { reactive } from 'vue';
import { L, LINE_LENGTH, STATS_PAYLOAD_VERSION, type ScheduleResponse, type SeasonStats, type StandingsResponse, type StatsGame, type StatsPlayer } from '@shared/stats';
import { resetGameState } from '~/composables/useGameState';
import LineupsPage from '~/pages/lineups.vue';
import SchedulePage from '~/pages/schedule.vue';
import StandingsPage from '~/pages/standings.vue';
import StatsPage from '~/pages/stats.vue';
import { useSeasonStatsStore } from '~/stores/seasonStats';
import {
  allowedByPosition,
  coachBand,
  DEFAULT_FILTERS,
  difficulty,
  filterRows,
  indexStats,
  keyPlayers,
  niceTicks,
  placeLabels,
  playerRows,
  playerTotals,
  possessions,
  seasonAverages,
  sortRows,
  teamRatings,
} from '~/utils/stats';
import { displayName } from '~/utils/team';
import { server, url } from './setup';

// ---------------------------------------------------------------------------
// A small season: 4 clubs, Rounds 1–2 played, Round 3 to come.
// ---------------------------------------------------------------------------

type Stat = Partial<Record<Exclude<keyof typeof L, 'game' | 'player' | 'home'>, number>>;
function line(game: number, player: number, home: boolean, s: Stat): number[] {
  const l = new Array<number>(LINE_LENGTH).fill(0);
  l[L.game] = game;
  l[L.player] = player;
  l[L.home] = home ? 1 : 0;
  for (const [k, v] of Object.entries(s)) l[L[k as keyof typeof L]] = v;
  return l;
}

const club = (code: string, name: string) => ({ code, name, shortName: name, tvCode: code, crestUrl: null });
const game = (code: string, round: number, turn: number, home: string, away: string, hs: number | null, as: number | null, over: Partial<StatsGame> = {}): StatsGame => ({
  code,
  round,
  turn,
  home,
  away,
  homeScore: hs,
  awayScore: as,
  overtimes: 0,
  played: hs !== null,
  tipOffAt: `2026-12-${String(round * 7).padStart(2, '0')}T19:00:00.000Z`,
  confirmed: true,
  ...over,
});
const player = (id: number, surname: string, firstName: string, position: StatsPlayer['position'], club: string, price: number | null, over: Partial<StatsPlayer> = {}): StatsPlayer => ({
  id,
  code: `P${id}`,
  surname,
  firstName,
  position,
  club,
  price,
  initialValue: price,
  plus: price === null ? null : 0,
  availabilityStatus: 'READY',
  availability: 'Ready',
  active: true,
  headshotUrl: null,
  ...over,
});

function season(): SeasonStats {
  const games = [
    game('E_1', 1, 1, 'AAA', 'BBB', 80, 70), // 0: AAA win
    game('E_2', 1, 2, 'CCC', 'DDD', 90, 95, { overtimes: 1 }), // 1: DDD win in OT
    game('E_3', 2, 1, 'BBB', 'AAA', 75, 90), // 2: AAA win away
    game('E_4', 2, 1, 'DDD', 'CCC', 60, 85), // 3: CCC win by 25
    game('E_5', 3, 1, 'AAA', 'DDD', null, null), // 4
    game('E_6', 3, 2, 'BBB', 'CCC', null, null, { confirmed: false }), // 5
  ];
  const players = [
    player(10, 'PAPADAKIS', 'NIKOS', 'G', 'AAA', 10, { initialValue: 9, plus: 1 }), // 0
    player(11, 'JOHNSON', 'MARK', 'F', 'AAA', 8, { availabilityStatus: 'OUT', availability: 'Out' }), // 1
    player(12, 'DIALLO', 'ALI', 'C', 'AAA', 12), // 2
    player(13, 'COACH', 'ANNA', 'HC', 'AAA', 5), // 3
    player(14, 'ŠARIĆ', 'DARIO', 'F', 'BBB', 14, { initialValue: 15, plus: -1 }), // 4
    player(15, 'BROWN', 'TOM', 'C', 'BBB', null), // 5: no price
    player(16, 'SMITH', 'JOE', 'G', 'CCC', 6, { active: false }), // 6
    player(17, 'LEE', 'KIM', 'F', 'DDD', 7), // 7
    player(18, 'WALKER IV', 'LONNIE', 'G', 'AAA', 9), // 8
    player(19, 'KOVAC', 'IVAN', 'G', 'AAA', 11), // 9
  ];
  const lines = [
    // Out of game order on purpose: the helpers sort by game.
    line(2, 0, false, { seconds: 600, pts: 5, fgm2: 2, fga2: 3, ftm: 1, fta: 1 }), // PIR 4, win → 4.4
    line(0, 0, true, { seconds: 1200, pts: 10, fgm2: 3, fga2: 5, fgm3: 1, fga3: 2, ftm: 1, fta: 2, oreb: 1, dreb: 3, ast: 2, stl: 1, to: 1, fc: 2, fr: 1 }), // PIR 11 → 12.1
    line(0, 1, true, { seconds: 0 }), // DNP
    line(0, 2, true, { seconds: 1500, pts: 8, fgm2: 4, fga2: 6, dreb: 5, blk: 2 }), // PIR 13 → 14.3
    line(0, 4, false, { seconds: 1800, pts: 20, fgm2: 7, fga2: 10, fgm3: 2, fga3: 4, dreb: 2, ast: 3 }), // PIR 20, loss
    line(0, -1, false, { seconds: 900, pts: 50, fgm2: 25, fga2: 40, to: 5 }), // not a game player: club totals only
    line(2, 4, true, { seconds: 1700, pts: 12, fgm2: 6, fga2: 8 }), // PIR 10, loss
    line(1, 6, true, { seconds: 1000, pts: 6, fgm2: 3, fga2: 3 }), // PIR 6, loss
    line(1, 7, false, { seconds: 2000, pts: 15, fgm2: 6, fga2: 9, ftm: 3, fta: 3 }), // PIR 12, win → 13.2
    line(3, 7, true, { seconds: 1500, pts: 2, fgm2: 1, fga2: 4 }), // PIR −1, loss
    line(3, 6, false, { seconds: 800, pts: 9, fgm2: 3, fga2: 3, fgm3: 1, fga3: 1 }), // PIR 9, win → 9.9
  ];
  return {
    version: STATS_PAYLOAD_VERSION,
    season: 'E2026',
    clubs: [club('AAA', 'Alpha'), club('BBB', 'Bravo'), club('CCC', 'Charlie'), club('DDD', 'Delta')],
    rounds: [1, 2, 3].map((n) => ({ number: n, name: `Round ${n}`, phase: 'RS', turns: [{ number: 1, gameDate: `2026-12-${String(n * 7).padStart(2, '0')}` }] })),
    games,
    players,
    lines,
    // Anna coaches AAA: two wins by 10 and 15.
    coachLines: [
      [2, 3, 20],
      [0, 3, 10],
    ],
  };
}

describe('season stats helpers', () => {
  it('computes FPT per line and finds the last played and the next Round', () => {
    const ix = indexStats(season());
    expect(ix.fpt.slice(0, 4)).toEqual([4.4, 12.1, 0, 14.3]);
    expect(ix.playedRounds).toEqual([1, 2]);
    expect(ix.lastRound).toBe(2);
    expect(ix.nextRound).toBe(3);
  });

  it('ignores a postponed game of an old Round for the next Round', () => {
    const data = season();
    data.games.push(game('E_7', 1, 1, 'AAA', 'CCC', null, null)); // postponed from Round 1
    expect(indexStats(data).nextRound).toBe(3);
  });

  it('totals a player over a Round range, in game order, without the games he missed', () => {
    const ix = indexStats(season());
    const all = playerTotals(ix, 1, 2).get(0)!;
    expect(all.gp).toBe(2);
    expect(all.fpt).toBeCloseTo(16.5);
    expect(all.log).toEqual([12.1, 4.4]);
    expect(all.fgx).toBe(2 + 1 + 1);
    expect(all.ftx).toBe(1);
    expect(all.reb).toBe(4);
    expect(playerTotals(ix, 2, 2).get(0)!.gp).toBe(1);
    expect(playerTotals(ix, 1, 2).has(1)).toBe(false); // DNP only
  });

  it('gives coaches their result bands', () => {
    expect(coachBand(10, 0)).toBe('W 1-10');
    expect(coachBand(10, 1)).toBe('W OT');
    expect(coachBand(25, 0)).toBe('W 21+');
    expect(coachBand(-5, 1)).toBe('L OT');
    expect(coachBand(-10, 0)).toBe('L 11-20');
    expect(coachBand(0, 0)).toBeNull();
    const coach = playerTotals(indexStats(season()), 1, 2).get(3)!;
    expect(coach.bands).toEqual({ 'W 1-10': 1, 'W 11-20': 1 });
    expect(coach.log).toEqual([10, 20]);
  });

  it('builds rows as averages or totals, with FPT in wins and losses and the next game', () => {
    const ix = indexStats(season());
    const avg = playerRows(ix, 1, 2, 'AVG');
    expect(avg.map((r) => r.player.id)).not.toContain(15); // no price
    const nikos = avg.find((r) => r.player.id === 10)!;
    expect(nikos.fpt).toBeCloseTo(8.25);
    expect(nikos.pts).toBeCloseTo(7.5);
    expect(nikos.min).toBeCloseTo(15);
    expect(nikos.vpc).toBeCloseTo(0.825);
    expect(nikos.wfpt).toBeCloseTo(8.25);
    expect(nikos.lfpt).toBeNull();
    expect(nikos.next).toEqual({ opponent: 'DDD', home: true, round: 3, turn: 1 });
    const tot = playerRows(ix, 1, 2, 'TOT').find((r) => r.player.id === 10)!;
    expect(tot.fpt).toBeCloseTo(16.5);
    expect(tot.pts).toBe(15);
    const anna = avg.find((r) => r.player.id === 13)!;
    expect(anna.pts).toBeNull();
    expect(anna.min).toBeNull();
    expect(anna.fpt).toBe(15);
    const johnson = avg.find((r) => r.player.id === 11)!;
    expect(johnson.gp).toBe(0);
    expect(johnson.fpt).toBeNull();
  });

  it('filters by role, club, availability, price, games, activity and an accent-free search', () => {
    const rows = playerRows(indexStats(season()), 1, 2, 'AVG');
    const ids = (f: Partial<typeof DEFAULT_FILTERS>) => filterRows(rows, { ...DEFAULT_FILTERS, ...f }).map((r) => r.player.id).sort();
    expect(ids({})).not.toContain(16); // inactive
    expect(ids({ activeOnly: false })).toContain(16);
    expect(ids({ role: 'HC' })).toEqual([13]);
    expect(ids({ club: 'BBB' })).toEqual([14]);
    expect(ids({ availability: 'OUT' })).toEqual([11]);
    expect(ids({ maxPrice: 8 })).toEqual([11, 13, 17]);
    expect(ids({ minGames: 2 })).toEqual([10, 13, 14, 17]);
    expect(ids({ search: 'saric' })).toEqual([14]);
    expect(ids({ search: 'Dario Šar' })).toEqual([14]);
  });

  it('sorts with empty values last and ties by FPT', () => {
    const rows = playerRows(indexStats(season()), 1, 2, 'AVG');
    const byPts = sortRows(rows, 'pts', -1).map((r) => r.player.id);
    expect(byPts[0]).toBe(14); // 16 points a game
    // No points: the coach and the players without a game, last, by FPT (the coach first), then payload order.
    expect(sortRows(rows, 'pts', -1).filter((r) => r.pts === null).map((r) => r.player.id)).toEqual([13, 11, 18, 19]);
    expect(sortRows(rows, 'pts', 1).at(-1)!.player.id).toBe(19);
    expect(sortRows(rows, 'name', 1)[0]!.player.surname).toBe('COACH');
    expect(sortRows(rows, 'band:W 1-10', -1)[0]!.player.id).toBe(13);
  });

  it('rates clubs from the sums of the player lines', () => {
    const ix = indexStats(season());
    const r1 = teamRatings(ix, 1, 1);
    const aaa = r1.find((r) => r.club === 'AAA')!;
    const own = { fga2: 11, fga3: 2, oreb: 1, to: 1, fta: 2, fgm2: 7, fgm3: 1, dreb: 8, ast: 2 };
    const opp = { fga2: 50, fga3: 4, oreb: 0, to: 5, fta: 0, fgm2: 32, fgm3: 2, dreb: 2, ast: 3 };
    expect(aaa.games).toBe(1);
    expect(aaa.ppg).toBe(80);
    expect(aaa.oppg).toBe(70);
    expect(aaa.rpg).toBe(9);
    expect(aaa.ortg).toBeCloseTo((100 * 80) / possessions(own));
    expect(aaa.drtg).toBeCloseTo((100 * 70) / possessions(opp));
    expect(aaa.fg2).toBeCloseTo((100 * 7) / 11);
    // Overtime: pace per 40 minutes of a 45-minute game.
    const ddd = r1.find((r) => r.club === 'DDD')!;
    expect(ddd.pace).toBeCloseTo((possessions({ ...own, fga2: 9, fga3: 0, oreb: 0, to: 0, fta: 3 }) * 40) / 45);
    expect(teamRatings(ix, 3, 3)).toEqual([]);
  });

  it('measures what each club allows per position and colours the next Rounds', () => {
    const ix = indexStats(season());
    const allowed = allowedByPosition(ix);
    // AAA played BBB twice: Šarić (F) 20 + 10 FPT.
    expect(allowed.get('AAA')).toEqual({ G: 0, F: 15, C: 0 });
    // CCC allowed Lee 13.2 and −1 in two games.
    expect(allowed.get('CCC')!.F).toBeCloseTo(6.1);
    const d = difficulty(ix, 'F');
    expect(d.rounds).toEqual([3]);
    // BBB meets CCC (6.1 allowed to F), AAA meets DDD (0 allowed to F: Smith is a guard).
    expect(d.rows.find((r) => r.club === 'AAA')!.cells[0]).toMatchObject({ opponent: 'DDD', home: true, round: 3, band: 'Very hard' });
    expect(d.rows[0]!.club).toBe('DDD'); // meets AAA, who allow 15 to forwards
    // Bands by place among the clubs: with 4 clubs the most generous is only in the 4th fifth.
    expect(d.rows[0]!.cells[0]!.band).toBe('Easy');
    expect(d.rows.find((r) => r.club === 'BBB')!.cells[0]!.band).toBe('Average');
  });

  it('picks key players: that game once played, else the season averages', () => {
    const ix = indexStats(season());
    const avgs = seasonAverages(ix);
    expect(keyPlayers(ix, 'E_1', 'AAA', avgs).map((k) => [k.player.id, k.fpt])).toEqual([
      [12, 14.3],
      [10, 12.1],
      [11, 0],
    ]);
    const next = keyPlayers(ix, 'E_5', 'AAA', avgs);
    expect(next.map((k) => k.player.id)).toEqual([12, 10, 11]); // ties at 0 keep the payload order
    expect(next.every((k) => !k.played)).toBe(true);
    expect(keyPlayers(ix, 'nope', 'AAA', avgs)).toEqual([]);
  });

  it('finds round axis ticks and keeps name numerals', () => {
    expect(niceTicks(78, 92, 4)).toEqual({ ticks: [75, 80, 85, 90, 95], step: 5 });
    expect(niceTicks(0.4, 1.6, 5).step).toBe(0.25);
    expect(displayName('WALKER IV')).toBe('Walker IV');
    expect(displayName("O'NEALE")).toBe("O'Neale");
  });

  it('places scatter labels so close clubs do not overlap', () => {
    const plot = { left: 0, right: 400, top: 0, bottom: 300 };
    // A tight cluster: no label overlaps another label or another club's dot.
    const dots = [
      { cx: 100, cy: 100, chars: 3 },
      { cx: 106, cy: 102, chars: 3 },
      { cx: 112, cy: 96, chars: 3 },
      { cx: 98, cy: 110, chars: 3 },
    ];
    const box = (l: { x: number; y: number; anchor: string }) => {
      const left = l.anchor === 'start' ? l.x : l.anchor === 'end' ? l.x - 24 : l.x - 12;
      return { l: left, r: left + 24, t: l.y - 9, b: l.y + 3 };
    };
    const hit = (a: ReturnType<typeof box>, c: ReturnType<typeof box>) => a.l < c.r && c.l < a.r && a.t < c.b && c.t < a.b;
    const boxes = placeLabels(dots, plot).map(box);
    boxes.forEach((a, i) => {
      boxes.forEach((c, j) => j > i && expect(hit(a, c)).toBe(false));
      dots.forEach((d, j) => j !== i && expect(hit(a, { l: d.cx - 6, r: d.cx + 6, t: d.cy - 6, b: d.cy + 6 })).toBe(false));
    });
    // An isolated dot keeps the default spot, right of the dot; at the right edge it goes left.
    expect(placeLabels([{ cx: 100, cy: 100, chars: 3 }], plot)[0]).toEqual({ x: 109, y: 104, anchor: 'start' });
    expect(placeLabels([{ cx: 395, cy: 150, chars: 3 }], plot)[0]!.anchor).toBe('end');
  });
});

// ---------------------------------------------------------------------------
// Store and pages
// ---------------------------------------------------------------------------

const route = reactive({ hash: '', params: {} as Record<string, string> });
const navigate = vi.fn(async (to: { hash?: string }) => {
  route.hash = to.hash ?? '';
});
beforeAll(() => {
  vi.stubGlobal('definePageMeta', () => {});
  vi.stubGlobal('useHead', () => {});
  vi.stubGlobal('navigateTo', navigate);
  vi.stubGlobal('useRoute', () => route);
});
afterAll(() => vi.unstubAllGlobals());
beforeEach(() => {
  setActivePinia(createPinia());
  route.hash = '';
  navigate.mockClear();
});
afterEach(() => {
  cleanup();
  resetGameState();
});

const ETAG = '"s1-abc"';
function serveStats(data: SeasonStats = season()) {
  const seen: (string | null)[] = [];
  server.use(
    http.get(url('/api/public/stats/season'), ({ request }) => {
      const tag = request.headers.get('If-None-Match');
      seen.push(tag);
      if (tag === ETAG) return new HttpResponse(null, { status: 304 });
      return HttpResponse.json(data, { headers: { ETag: ETAG } });
    }),
  );
  return seen;
}

describe('season stats store', () => {
  it('loads once, then revalidates with the ETag and keeps its copy on 304', async () => {
    const seen = serveStats();
    const store = useSeasonStatsStore();
    await store.load();
    expect(store.stats?.lastRound).toBe(2);
    const first = store.stats;
    await store.load(); // still fresh: no request
    expect(seen).toEqual([null]);
    await store.load(true);
    expect(seen).toEqual([null, ETAG]);
    expect(store.stats).toBe(first);
  });

  it('refuses a payload of another version', async () => {
    serveStats({ ...season(), version: 99 });
    const store = useSeasonStatsStore();
    await store.load();
    expect(store.stats).toBeNull();
    expect(store.error).toContain('Reload the page');
  });
});

describe('Stats page', () => {
  it('lists players by FPT, sorts, filters by role and search, and opens the player card', async () => {
    serveStats();
    let cards = 0;
    server.use(
      http.get(url('/api/public/players/:code/card'), () => {
        cards++;
        return HttpResponse.json({ averages: { games: 2, score: 8.3, points: 7.5, rebounds: 2, assists: 1, minutes: 15 }, last: [], next: [] });
      }),
    );
    render(StatsPage, { global: { plugins: [createPinia()] } });
    const user = userEvent.setup();
    const table = await screen.findByRole('table', { name: /Player stats/ });
    // The name only (the photo fallback shows the position, hidden from screen readers).
    const names = () => within(table).getAllByRole('rowheader').map((th) => th.querySelector('.font-semibold')?.textContent);
    expect(names().slice(0, 3)).toEqual(['A. Coach', 'D. Šarić', 'A. Diallo']); // 15, 15, 14.3
    expect(screen.getByText('EuroLeague 2026–27, after Round 2.')).toBeTruthy();
    expect(screen.getByText('8 players')).toBeTruthy(); // active and priced, the coach too

    await user.click(within(table).getByRole('button', { name: /^PTS/ }));
    expect(names()[0]).toBe('D. Šarić');
    expect(within(table).getByRole('columnheader', { name: /PTS/ }).getAttribute('aria-sort')).toBe('descending');

    await user.click(screen.getByRole('button', { name: 'HC' }));
    expect(names()).toEqual(['A. Coach']);
    expect(within(table).getByRole('button', { name: /W 11-20/ })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'All' }));

    await user.type(screen.getByRole('searchbox', { name: 'Search players' }), 'saric');
    expect(names()).toEqual(['D. Šarić']);

    await user.click(within(table).getByRole('button', { name: 'D. Šarić' }));
    expect(await screen.findByRole('heading', { name: 'Dario Šarić' })).toBeTruthy();
    await waitFor(() => expect(cards).toBe(1));
  });

  it('shows the Teams charts with table views, and arrow keys switch tabs', async () => {
    serveStats();
    route.hash = '#teams';
    render(StatsPage, { global: { plugins: [createPinia()] } });
    expect(await screen.findByRole('heading', { name: 'Points per game' })).toBeTruthy();
    expect(screen.getAllByRole('img', { name: /by club/ })).toHaveLength(11);
    expect(screen.getAllByRole('img', { name: /for every club/ })).toHaveLength(2);
    const ppg = screen.getByRole('table', { name: 'Points per game' });
    expect(within(ppg).getAllByRole('rowheader').map((th) => th.textContent)).toEqual(['Charlie', 'Alpha', 'Delta', 'Bravo']); // 87.5, 85, 77.5, 72.5

    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Last 3' }));
    expect(screen.getByText(/Rounds 1–2, from the box scores/)).toBeTruthy();
    screen.getByRole('tab', { name: 'Teams' }).focus();
    await user.keyboard('{ArrowLeft}');
    expect(navigate).toHaveBeenLastCalledWith({ hash: '' }, { replace: true });
    expect(await screen.findByRole('table', { name: /Player stats/ })).toBeTruthy();
  });

  it('says so when the stats cannot be loaded', async () => {
    server.use(http.get(url('/api/public/stats/season'), () => HttpResponse.json({ error: 'Too many requests.' }, { status: 429 })));
    render(StatsPage, { global: { plugins: [createPinia()] } });
    expect((await screen.findByRole('alert')).textContent).toContain('Too many requests.');
  });
});

describe('Lineups page', () => {
  it("shows the current Round's games and the selected game's expected lineups", async () => {
    serveStats();
    server.use(http.get(url('/api/public/game-state'), () => HttpResponse.json({ status: 'TRADES_OPEN', round: { number: 3, name: 'Round 3', turnCount: 2 } })));
    route.hash = '#E_5';
    render(LineupsPage, { global: { plugins: [createPinia()] } });
    expect(await screen.findByRole('heading', { level: 1, name: 'Lineups Round 3' })).toBeTruthy();
    const nav = screen.getByRole('navigation', { name: 'Round 3 games' });
    expect(within(nav).getAllByRole('link')).toHaveLength(2);
    expect(within(nav).getByRole('link', { name: /Alpha against Delta/ }).getAttribute('aria-current')).toBe('true');
    expect(within(nav).getByRole('link', { name: /Bravo against Charlie, TBC/ })).toBeTruthy();

    const alpha = screen.getByRole('region', { name: 'Alpha' });
    const lists = within(alpha).getAllByRole('list');
    // Starters: G Kovač 11, G Papadakis 10, C Diallo 12; Johnson (F) is Out, so the most valuable fit player left
    // (Walker IV, G) takes a forward spot. Johnson goes to the bench.
    expect(within(lists[0]!).getAllByRole('button').map((b) => b.textContent)).toEqual([
      expect.stringContaining('Kovac'),
      expect.stringContaining('Papadakis'),
      expect.stringContaining('Walker IV'),
      expect.stringContaining('Diallo'),
    ]);
    expect(within(lists[1]!).getByRole('button').textContent).toContain('Johnson');
    expect(within(lists[1]!).getByText('Out')).toBeTruthy();
  });
});

describe('Standings page', () => {
  it('lists the clubs with records, zones and streaks', async () => {
    const data: StandingsResponse = {
      season: 'E2026',
      afterRound: 2,
      clubs: season().clubs,
      rows: [
        { rank: 1, club: 'AAA', played: 2, wins: 2, losses: 0, winPct: 100, pointsFor: 170, pointsAgainst: 145, diff: 25, home: { w: 1, l: 0 }, away: { w: 1, l: 0 }, overtime: { w: 0, l: 0 }, last10: { w: 2, l: 0 }, streak: 'W2' },
        { rank: 2, club: 'DDD', played: 2, wins: 1, losses: 1, winPct: 50, pointsFor: 155, pointsAgainst: 175, diff: -20, home: { w: 0, l: 1 }, away: { w: 1, l: 0 }, overtime: { w: 1, l: 0 }, last10: { w: 1, l: 1 }, streak: 'L1' },
      ],
    };
    server.use(http.get(url('/api/public/standings'), () => HttpResponse.json(data)));
    render(StandingsPage);
    const table = await screen.findByRole('table', { name: /EuroLeague standings/ });
    const rows = within(table).getAllByRole('row').slice(1);
    expect(within(rows[0]!).getByRole('rowheader').textContent).toContain('Alpha');
    expect(rows[0]!.textContent).toContain('100%');
    expect(rows[0]!.textContent).toContain('+25');
    expect(within(rows[0]!).getByText('Won 2 in a row')).toBeTruthy();
    // The zone is in words too, not only the border colour.
    expect(within(rows[0]!).getByText(', Playoffs')).toBeTruthy();
    expect(rows[1]!.textContent).toContain('1-0'); // overtime record
    expect(screen.getByText('EuroLeague regular season 2026-27 after Round 2')).toBeTruthy();
  });
});

describe('Schedule page', () => {
  const schedule = (): ScheduleResponse => ({
    season: 'E2026',
    currentRound: 2,
    clubs: season().clubs,
    rounds: [1, 2, 3].map((n) => ({
      number: n,
      name: `Round ${n}`,
      phase: 'RS',
      status: n < 3 ? 'COMPLETED' : 'UPCOMING',
      turns: [
        {
          number: 1,
          gameDate: `2026-12-${String(n * 7).padStart(2, '0')}`,
          lockAt: null,
          games: season()
            .games.filter((g) => g.round === n)
            .map((g) => ({ code: g.code, home: g.home, away: g.away, homeScore: g.homeScore, awayScore: g.awayScore, overtimes: g.overtimes, played: g.played, outcome: 'PLAYED', tipOffAt: g.tipOffAt, confirmed: g.confirmed })),
        },
      ],
    })),
  });

  it('opens at the current Round, shows key players, and switches Rounds', async () => {
    serveStats();
    server.use(http.get(url('/api/public/schedule'), () => HttpResponse.json(schedule())));
    render(SchedulePage, { global: { plugins: [createPinia()] } });
    const user = userEvent.setup();
    const r2 = await screen.findByRole('button', { name: /, Round 2$/ });
    expect(r2.getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByText('Bravo 75, Alpha 90, final')).toBeTruthy();
    const keys = await screen.findByRole('list', { name: 'Alpha key players' });
    expect(within(keys).getByText('N. Papadakis')).toBeTruthy();
    expect(within(keys).getByText('4.4')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: /, Round 3$/ }));
    expect(screen.getByText('Bravo against Charlie, time to be confirmed')).toBeTruthy();
    expect(within(screen.getByRole('list', { name: 'Alpha key players' })).getAllByText('avg FPT')).toHaveLength(3);
  });

  it('shows the difficulty of the next Rounds per position', async () => {
    serveStats();
    server.use(http.get(url('/api/public/schedule'), () => HttpResponse.json(schedule())));
    route.hash = '#difficulty';
    render(SchedulePage, { global: { plugins: [createPinia()] } });
    expect(await screen.findByRole('heading', { name: 'Fixture difficulty for guards' })).toBeTruthy();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Forwards' }));
    const grid = screen.getByRole('table', { name: /allows per game to forwards/ });
    const first = within(grid).getAllByRole('row')[1]!;
    expect(within(first).getByRole('rowheader').textContent).toContain('Delta');
    expect(first.textContent).toContain('@AAA');
    expect(first.textContent).toContain('away, easy');
  });
});
