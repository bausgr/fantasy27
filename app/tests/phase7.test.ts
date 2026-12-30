// Phase 7 in the player app: the season stats helpers (app/utils/stats.ts), the stats store (ETag revalidation),
// and the Stats, Lineups, Schedule and Standings pages, on a small hand-made season.
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/vue';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { createPinia, setActivePinia } from 'pinia';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { defineComponent, h, reactive } from 'vue';
import { L, LINE_LENGTH, STATS_PAYLOAD_VERSION, type ScheduleResponse, type SeasonStats, type StandingsResponse, type StatsGame, type StatsPlayer } from '@shared/stats';
import type { CardGame, PlayerCard, TeamPlayerView } from '@shared/userteams';
import PlayerCardDialog from '~/components/team/PlayerCardDialog.vue';
import { resetGameState, useGameState } from '~/composables/useGameState';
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

/** The same season with only these games played, as during a simulation: the others have no score and no box score. */
function seasonAt(played: string[]): SeasonStats {
  const data = season();
  const done = (gi: number) => played.includes(data.games[gi]!.code);
  return {
    ...data,
    lines: data.lines.filter((l) => done(l[L.game]!)),
    coachLines: data.coachLines.filter(([gi]) => done(gi)),
    games: data.games.map((g) => (played.includes(g.code) ? g : { ...g, played: false, homeScore: null, awayScore: null, overtimes: 0 })),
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

  it('builds rows as averages or totals', () => {
    const ix = indexStats(season());
    const avg = playerRows(ix, 1, 2, 'AVG');
    expect(avg.map((r) => r.player.id)).not.toContain(15); // no price
    const nikos = avg.find((r) => r.player.id === 10)!;
    expect(nikos.fpt).toBeCloseTo(8.25);
    expect(nikos.pts).toBeCloseTo(7.5);
    expect(nikos.min).toBeCloseTo(15);
    expect(nikos.vpc).toBeCloseTo(0.825);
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

  it('gives no difficulty before a club has played', () => {
    const before = difficulty(indexStats(seasonAt([])), 'F');
    expect(before.rounds).toEqual([1, 2, 3]);
    expect(before.leagueAverage).toBeNull();
    expect(before.rows.map((r) => r.run)).toEqual([null, null, null, null]);
    expect(before.rows[0]!.cells[0]).toMatchObject({ opponent: 'BBB', allowed: null, band: null });

    // Only AAA–BBB of Round 1 played: AAA allowed 20 to forwards, BBB none. CCC and DDD don't count as 0.
    const d = difficulty(indexStats(seasonAt(['E_1'])), 'F');
    expect(d.leagueAverage).toBeCloseTo(10);
    const row = (club: string) => d.rows.find((r) => r.club === club)!;
    expect(d.rounds).toEqual([1, 2, 3]);
    expect(row('BBB').cells.map((c) => c && [c.opponent, c.allowed])).toEqual([null, ['AAA', 20], ['CCC', null]]);
    expect(row('BBB').run).toBeCloseTo(20); // the opponent without games is left out
    expect(row('AAA').cells[1]).toMatchObject({ opponent: 'BBB', allowed: 0, band: 'Very hard' });
    // Rounds 1 and 2 only: CCC and DDD meet each other twice, so they have no number and go last.
    const short = difficulty(indexStats(seasonAt(['E_1'])), 'F', 2).rows;
    expect(short.map((r) => [r.club, r.run])).toEqual([['BBB', 20], ['AAA', 0], ['CCC', null], ['DDD', null]]);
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

// ---------------------------------------------------------------------------
// The player pop-up
// ---------------------------------------------------------------------------

const cardTeam = (code: string, tag: string) => ({ code, tag, shortName: `${tag} Club`, crestUrl: null });
const VIEWED: TeamPlayerView = {
  id: 1, code: 'P1', surname: 'ŠARIĆ', firstName: 'Dario', position: 'F', teamCode: 'AAA', teamTag: 'AAA', teamName: 'Alpha', crestUrl: null, headshotUrl: null,
  price: 9.7, active: true, availabilityStatus: 'READY', availability: 'Ready',
};
const cardGame = (round: number, over: Partial<CardGame> = {}): CardGame => ({
  gameCode: `G${round}`, round, turn: 1, date: '2026-12-01T18:00:00.000Z', home: true, team: cardTeam('AAA', 'AAA'), opponent: cardTeam('MAD', 'RMB'), teamScore: 90, opponentScore: 80,
  won: true, dnp: false, score: 13.2, pir: 12, seconds: 1241, starter: true,
  stats: { points: 10, rebounds: 4, assists: 2, steals: 0, blocks: 0, foulsDrawn: 0, turnovers: 0, blocksAgainst: 0, foulsCommitted: 0, missedShots: 3, missedFreeThrows: 1 },
  price: 9.5, priceChange: 0.2, ...over,
});
const DNP = { dnp: true, score: 0, pir: null, seconds: 0, starter: false, stats: null } as const;
const CARD: PlayerCard = {
  player: VIEWED,
  gain: 1.2,
  pickedPct: 38,
  averages: { games: 2, season: 8.3, last5: 8.3, last10: 8.3 },
  games: [cardGame(3, { ...DNP, plusMinus: null, price: 9.7, priceChange: -0.1 }), cardGame(2, { plusMinus: 5 }), cardGame(1, { plusMinus: -7, score: -4, pir: -4, won: false, teamScore: 70, home: false, price: null, priceChange: null })],
  next: [{ gameCode: 'G4', round: 4, date: '2026-12-30T19:00:00.000Z', confirmed: false, home: false, opponent: cardTeam('PAN', 'PAO') }],
};

describe('player pop-up', () => {
  async function open(card: PlayerCard, player = VIEWED) {
    server.use(http.get(url('/api/public/players/:code/card'), () => HttpResponse.json(card)));
    const { rerender } = render(PlayerCardDialog, { props: { player: null } });
    await rerender({ player });
    return userEvent.setup();
  }

  it('says Inactive, not Ready, for a player who left the EuroLeague, without his old club\'s next games', async () => {
    const gone = { ...VIEWED, active: false };
    await open({ ...CARD, player: gone }, gone);
    const dialog = await screen.findByRole('dialog', { name: /Šarić/i });
    expect(await within(dialog).findByText('No games scheduled.')).toBeTruthy();
    expect(within(dialog).getByText('Inactive')).toBeTruthy();
    expect(within(dialog).queryByText('Ready')).toBeNull();
    expect(within(dialog).queryByText('@ PAO')).toBeNull();
    expect(within(dialog).getByRole('table', { name: /Round by Round/ })).toBeTruthy();
  });

  it('opens at once with what the page knows, and fills in his numbers when they arrive', async () => {
    let answer = () => {};
    const waiting = new Promise<void>((resolve) => (answer = resolve));
    server.use(http.get(url('/api/public/players/:code/card'), async () => {
      await waiting;
      return HttpResponse.json({ ...CARD, player: { ...VIEWED, jerseyNumber: '7' } });
    }));
    const { rerender } = render(PlayerCardDialog, { props: { player: null } });
    await rerender({ player: VIEWED });
    const dialog = await screen.findByRole('dialog', { name: /Šarić/i });
    expect(within(dialog).getByText('Credits').parentElement!.textContent).toContain('9.7');
    expect(within(dialog).getByText('Popularity').parentElement!.textContent).toContain('–');
    expect(within(dialog).getByRole('status').textContent).toBe('Loading his numbers…');
    // His club's jersey, never a photo; the number comes with the card when the page didn't know it.
    expect(dialog.querySelector('img')).toBeNull();
    expect([...dialog.querySelectorAll('svg text')].map((t) => t.textContent)).toEqual(['AAA']);

    answer();
    expect(await within(dialog).findByRole('table', { name: /Round by Round/ })).toBeTruthy();
    expect(within(dialog).getByText('38%')).toBeTruthy();
    expect(within(dialog).getByRole('status').textContent).toBe('');
    expect([...dialog.querySelectorAll('.pc-head svg text')].map((t) => t.textContent)).toEqual(['AAA', '7']);
  });

  it('shows the numbers, next games, averages and every Round with its price', async () => {
    await open(CARD);
    const table = await screen.findByRole('table', { name: /Round by Round/ });
    const rows = within(table).getAllByRole('row').slice(1).map((tr) => [...tr.children].slice(0, 7).map((td) => td.textContent?.trim()));
    expect(rows).toEqual([
      ['3', 'vs RMB', '9.7', '−0.1', '0', '0', '–'],
      ['2', 'vs RMB', '9.5', '+0.2', '13.2', '20:41', '10'],
      ['1', '@ RMB', '–', '–', '−4.0', '20:41', '10'],
    ]);
    expect(within(table).getAllByRole('columnheader').at(-1)!.textContent).toBe('+/−');
    expect(within(table).getAllByRole('row').slice(1).map((tr) => tr.lastElementChild!.textContent)).toEqual(['–', '+5', '−7']);
    expect(screen.getByText('+1.2')).toBeTruthy();
    expect(screen.getByText('Popularity').parentElement!.textContent).toContain('38%');
    expect(screen.getByText('@ PAO')).toBeTruthy();
    expect(screen.getByText('TBC')).toBeTruthy();
    // The trend, oldest first, in words for screen readers.
    expect(within(screen.getByRole('region', { name: 'Fantasy points per Round' })).getAllByRole('listitem').map((li) => li.getAttribute('title'))).toEqual([
      'Round 1 @ RMB: −4.0 fantasy points, below his credits', 'Round 2 vs RMB: 13.2 fantasy points, above his credits', 'Round 3 vs RMB: did not play',
    ]);
    // Nothing to do with him outside the team builder.
    expect(screen.queryByRole('button', { name: /^(Captain|Substitute|Sell|Buy)/ })).toBeNull();
  });

  describe('while his game is on', () => {
    const LIVE = cardGame(4, { turn: 2, teamScore: 41, opponentScore: 38, score: 5.5, pir: 5, seconds: 440, price: null, priceChange: null, playing: true });

    it('opens on the live game, keeps it out of the Round by Round table, and steps back to earlier games', async () => {
      const user = await open({ ...CARD, live: LIVE });
      expect(await screen.findByRole('heading', { name: 'Fantasy points so far' })).toBeTruthy();
      expect(screen.getByRole('tab', { name: 'Game' }).getAttribute('aria-selected')).toBe('true');
      expect(screen.getByText('Live')).toBeTruthy();
      expect(screen.getByText(/7:20 minutes played/)).toBeTruthy();
      expect(screen.getByText('5.5')).toBeTruthy();
      // Only what he has done so far: no rows with 0.
      expect(screen.getAllByRole('rowheader').map((th) => th.textContent)).toEqual(['Points', 'Rebounds', 'Assists', 'Missed shots', 'Missed free throws', 'Leading bonus (10%)']);

      await user.click(screen.getByRole('button', { name: /R3|Round 3/ }));
      expect(screen.queryByText('Live')).toBeNull();
      await user.click(screen.getByRole('tab', { name: 'Info' }));
      const table = await screen.findByRole('table', { name: /Round by Round/ });
      expect(within(table).getAllByRole('row').slice(1).map((tr) => tr.children[0]!.textContent?.trim())).toEqual(['3', '2', '1']);
    });

    it('says he hasn\'t come on yet, a coach\'s result so far, and that the game is over', async () => {
      await open({ ...CARD, live: { ...LIVE, seconds: 0, stats: null, pir: null, score: 0 } });
      expect(await screen.findByText("He hasn't come on yet.")).toBeTruthy();
      cleanup();
      const coach = { ...VIEWED, position: 'HC' as const };
      await open({ ...CARD, player: coach, live: { ...LIVE, stats: null, pir: null, seconds: 0, score: 10 } }, coach);
      expect(await screen.findByText(/Leading by 3 now\./)).toBeTruthy();
      cleanup();
      const user = await open({ ...CARD, live: { ...LIVE, playing: false } });
      await user.click(await screen.findByRole('tab', { name: 'Game' }));
      expect(await screen.findByText(/Game over\. The final stats follow/)).toBeTruthy();
      expect(screen.queryByText('Live')).toBeNull();
    });

    it('reads his numbers again every minute, and stops when the pop-up closes', async () => {
      vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
      try {
        let points = 5.5;
        let asked = 0;
        server.use(http.get(url('/api/public/players/:code/card'), () => {
          asked++;
          return HttpResponse.json({ ...CARD, live: { ...LIVE, score: points } });
        }));
        const { rerender } = render(PlayerCardDialog, { props: { player: null } });
        await rerender({ player: VIEWED });
        expect(await screen.findByText('5.5')).toBeTruthy();
        points = 9.9;
        vi.advanceTimersByTime(60_000);
        expect(await screen.findByText('9.9')).toBeTruthy();
        expect(asked).toBe(2);
        await rerender({ player: null });
        vi.advanceTimersByTime(180_000);
        expect(asked).toBe(2);
      } finally {
        vi.useRealTimers();
      }
    });
  });

  it('drags the trend with the left mouse button, only when the bars don\'t all fit', async () => {
    await open(CARD);
    const chart = await screen.findByRole('region', { name: 'Fantasy points per Round' });
    const bars = within(chart).getByRole('list');
    // jsdom has no layout and no pointer capture.
    const size = (scrollWidth: number) => Object.defineProperties(chart, { scrollWidth: { value: scrollWidth, configurable: true }, clientWidth: { value: 300, configurable: true } });
    const capture = vi.fn();
    Object.assign(bars, { setPointerCapture: capture });
    const send = (type: string, clientX: number, extra = {}) => fireEvent(bars, Object.assign(new Event(type, { bubbles: true }), { clientX, pointerId: 1, pointerType: 'mouse', button: 0, ...extra }));

    size(300);
    chart.scrollLeft = 0;
    await send('pointerdown', 100);
    expect(capture).not.toHaveBeenCalled();

    size(700);
    chart.scrollLeft = 400;
    await send('pointerdown', 100, { button: 2 });
    await send('pointerdown', 100, { pointerType: 'touch' });
    await send('pointermove', 150);
    expect(chart.scrollLeft).toBe(400);

    await send('pointerdown', 100);
    await send('pointermove', 250);
    expect(chart.scrollLeft).toBe(250);
    await send('pointermove', 80);
    expect(chart.scrollLeft).toBe(420);
    await send('lostpointercapture', 80);
    await send('pointermove', 300);
    expect(chart.scrollLeft).toBe(420);
  });

  it('drags the Round by Round table from its third column on; the Round and the opponent stay put', async () => {
    await open(CARD);
    const region = await screen.findByRole('region', { name: 'Round by Round stats' });
    const table = within(region).getByRole('table');
    Object.defineProperties(region, { scrollWidth: { value: 700, configurable: true }, clientWidth: { value: 300, configurable: true } });
    const capture = vi.fn();
    Object.assign(table, { setPointerCapture: capture });
    const send = (el: Element, type: string, clientX: number) => fireEvent(el, Object.assign(new Event(type, { bubbles: true }), { clientX, pointerId: 1, pointerType: 'mouse', button: 0 }));
    const [round, price] = within(within(table).getAllByRole('row')[1]!).getAllByRole('cell');

    await send(round!, 'pointerdown', 200);
    await send(within(table).getAllByRole('button')[0]!, 'pointerdown', 200);
    await send(table, 'pointermove', 100);
    expect(capture).not.toHaveBeenCalled();
    expect(region.scrollLeft).toBe(0);

    await send(price!, 'pointerdown', 200);
    await send(table, 'pointermove', 100);
    expect(region.scrollLeft).toBe(100);
    await send(table, 'pointermove', 160);
    expect(region.scrollLeft).toBe(40);
    await send(table, 'lostpointercapture', 160);
    await send(table, 'pointermove', 0);
    expect(region.scrollLeft).toBe(40);
  });

  it('colours the trend by PIR against his credits in that Round, or today\'s price without one', async () => {
    await open({
      ...CARD,
      games: [
        cardGame(5, DNP),
        // The win bonus lifts the points above his credits, the PIR isn't.
        cardGame(4, { pir: 9, score: 9.9, price: 9.5 }),
        cardGame(3, { pir: 10, score: 11, price: 10 }),
        cardGame(2, { pir: 10, score: 11, price: null }),
        cardGame(1, { pir: 9, score: 9.9, price: null }),
      ],
    });
    const items = within(await screen.findByRole('region', { name: 'Fantasy points per Round' })).getAllByRole('listitem');
    expect(items.map((li) => /pc-(above|below|even)/.exec(li.innerHTML)?.[1] ?? null)).toEqual(['below', 'above', 'even', 'below', null]);
  });

  it('opens the Game tab on the last game he played; arrows and the table lead to the others', async () => {
    const user = await open(CARD);
    await screen.findByRole('table', { name: /Round by Round/ });
    screen.getByRole('tab', { name: 'Info' }).focus();
    await user.keyboard('{ArrowRight}');
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: 'Game', selected: true }));
    expect(screen.getByRole('heading', { name: 'Round 2 · Turn 1' })).toBeTruthy();
    expect(screen.getByTestId('game-score').textContent).toBe('13.2');
    const points = screen.getByRole('table', { name: 'How his fantasy points add up' });
    const cellsOf = (name: string) => within(within(points).getByRole('row', { name: new RegExp(`^${name}`) })).getAllByRole('cell').map((td) => td.textContent);
    expect(cellsOf('Missed shots')).toEqual(['3', '−3']);
    // Only what he did, without rows of 0 and without the PIR.
    expect(within(points).getAllByRole('rowheader').map((th) => th.textContent)).toEqual(['Points', 'Rebounds', 'Assists', 'Missed shots', 'Missed free throws', 'Win bonus (10%)']);
    expect(cellsOf('Win bonus')).toEqual(['', '+1.2']);

    await user.click(screen.getByRole('button', { name: 'Next game: Round 3' }));
    expect(screen.getByText('Did not play in this game.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Next game/ })).toBeNull();
    // The pressed arrow is gone: the focus went to the other one.
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Previous game: Round 2' })));

    await user.click(screen.getByRole('tab', { name: 'Info' }));
    await user.click(screen.getByRole('button', { name: 'Round 1 @ RMB: open the game' }));
    expect(screen.getByRole('heading', { name: 'Round 1 · Turn 1' })).toBeTruthy();
    expect(screen.queryByRole('row', { name: /^Win bonus/ })).toBeNull();
    expect(screen.getByTestId('game-score').textContent).toBe('−4'); // no ".0"
  });

  it('opens a tab from its start when the card was scrolled down (phones)', async () => {
    const user = await open(CARD);
    await screen.findByRole('table', { name: /Round by Round/ });
    const body = document.querySelector<HTMLElement>('.pc-body')!;
    Object.defineProperty(document.querySelector('.pc-head')!, 'offsetHeight', { value: 200 });
    body.scrollTop = 700;
    await user.click(screen.getByRole('button', { name: 'Round 1 @ RMB: open the game' }));
    await waitFor(() => expect(body.scrollTop).toBe(200)); // the tabs at the top, the game right below
    body.scrollTop = 50;
    await user.click(screen.getByRole('tab', { name: 'Info' }));
    expect(body.scrollTop).toBe(50); // nothing hidden: stays where it is
  });

  it('shows a head coach by his results, and says when there is nothing yet or the request fails', async () => {
    const coach = { ...VIEWED, position: 'HC' as const };
    const user = await open({ ...CARD, player: coach, pickedPct: 17, games: [cardGame(2, { score: 10, pir: null, stats: null })] }, coach);
    expect((await screen.findByRole('table', { name: /Round by Round/ })).textContent).toContain('W 90–80');
    expect(screen.getByText('17%')).toBeTruthy();
    await user.click(screen.getByRole('tab', { name: 'Game' }));
    expect(screen.getByText(/Win by 10\./)).toBeTruthy();
    cleanup();

    await open({ ...CARD, games: [], next: [], gain: null, averages: { games: 0, season: null, last5: null, last10: null } });
    expect(await screen.findByText('No games played yet.')).toBeTruthy();
    expect(screen.getByText('No games scheduled.')).toBeTruthy();
    cleanup();

    server.use(http.get(url('/api/public/players/:code/card'), () => HttpResponse.json({ error: 'Player not found.' }, { status: 404 })));
    const { rerender } = render(PlayerCardDialog, { props: { player: null } });
    await rerender({ player: VIEWED });
    expect((await screen.findByRole('alert')).textContent).toBe('Player not found.');
  });
});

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
  beforeEach(() => {
    server.use(http.get(url('/api/public/game-state'), () => HttpResponse.json({ status: 'TRADES_OPEN', round: { number: 3, name: 'Round 3', turnCount: 2 } })));
  });

  it('lists players by FPT, sorts, filters by role and search, and opens the player card', async () => {
    serveStats();
    let cards = 0;
    server.use(
      http.get(url('/api/public/players/:code/card'), () => {
        cards++;
        return HttpResponse.json(CARD);
      }),
    );
    render(StatsPage, { global: { plugins: [createPinia()] } });
    const user = userEvent.setup();
    const table = await screen.findByRole('table', { name: /Player stats/ });
    // The name only (the photo fallback shows the position, hidden from screen readers).
    const names = () => within(table).getAllByRole('rowheader').map((th) => th.querySelector('.font-semibold')?.textContent);
    expect(names().slice(0, 3)).toEqual(['A. Coach', 'D. Šarić', 'A. Diallo']); // 15, 15, 14.3
    expect(screen.getByRole('heading', { level: 1, name: 'Stats centre' })).toBeTruthy();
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
    // Minutes as mm:ss (1800 and 1700 seconds), the averages after it in whole numbers.
    const heads = within(table).getAllByRole('columnheader').map((th) => th.textContent?.replace(/[↓↑]/, '').trim());
    const cells = [...within(table).getAllByRole('row')[1]!.children].map((td) => td.textContent?.trim());
    expect(['MIN', 'PTS', 'FGM', 'FTM'].map((h) => cells[heads.indexOf(h)])).toEqual(['29:10', '16', '4', '0']);
    expect(heads.at(-1)).toBe('FTM');

    // Each title says what it means on hover and on keyboard focus; Esc closes it.
    await user.hover(within(table).getByRole('button', { name: 'BLKA' }));
    expect(screen.getByRole('tooltip').textContent?.trim()).toBe('Blocks against');
    await user.hover(within(table).getByText('RNK'));
    expect(screen.getByRole('tooltip').textContent?.trim()).toBe('Rank');
    await user.unhover(within(table).getByText('RNK'));
    expect(screen.queryByRole('tooltip')).toBeNull();
    within(table).getByRole('button', { name: 'FGM' }).focus();
    expect((await screen.findByRole('tooltip')).textContent?.trim()).toBe('Missed shots');
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('tooltip')).toBeNull();

    await user.click(within(table).getByRole('button', { name: 'D. Šarić' }));
    expect(await screen.findByRole('heading', { name: 'Dario Šarić' })).toBeTruthy();
    await waitFor(() => expect(cards).toBe(1));
  });

  it('pages through the players, 50 at a time', async () => {
    const data = season();
    const extra = Array.from({ length: 112 }, (_, i) => player(1000 + i, `EXTRA${i}`, 'TEST', 'G', 'AAA', 5));
    serveStats({ ...data, players: [...data.players, ...extra] }); // 8 listed before, 120 now
    render(StatsPage, { global: { plugins: [createPinia()] } });
    const user = userEvent.setup();
    const table = await screen.findByRole('table', { name: /Player stats/ });
    const pager = screen.getByRole('navigation', { name: 'Table pages' });
    const at = () => within(pager).getByText(/Page/).parentElement?.textContent;
    const ranks = () => within(table).getAllByRole('row').slice(1).map((r) => r.firstElementChild?.textContent);
    const press = (name: string) => user.click(within(pager).getByRole('button', { name }));
    expect(at()).toBe('Page 1/ of 3');
    expect(within(pager).getByRole('button', { name: 'Previous page' }).getAttribute('aria-disabled')).toBe('true');

    await press('Next page');
    expect(at()).toBe('Page 2/ of 3');
    expect([ranks()[0], ranks().at(-1)]).toEqual(['51', '100']);
    await press('Last page');
    expect([ranks()[0], ranks().at(-1)]).toEqual(['101', '120']);
    await press('Next page'); // nothing after the last one
    expect(at()).toBe('Page 3/ of 3');

    await user.click(within(table).getByRole('button', { name: /^PTS/ })); // sorting starts at the top
    expect(at()).toBe('Page 1/ of 3');
    await press('Next page');
    await user.type(screen.getByRole('searchbox', { name: 'Search players' }), 'saric'); // so does a filter
    expect(ranks()).toEqual(['1']);
    expect(screen.queryByRole('navigation', { name: 'Table pages' })).toBeNull();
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

  it('shows the difficulty of the next Rounds per position', async () => {
    serveStats();
    route.hash = '#difficulty';
    render(StatsPage, { global: { plugins: [createPinia()] } });
    expect(await screen.findByRole('heading', { name: 'Fixture difficulty for guards' })).toBeTruthy();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Forwards' }));
    const grid = screen.getByRole('table', { name: /allows per game to forwards/ });
    const first = within(grid).getAllByRole('row')[1]!;
    expect(within(first).getByRole('rowheader').textContent).toContain('Delta');
    expect(first.textContent).toContain('@AAA');
    expect(first.textContent).toContain('away, easy');
    // The easiest runs, then the hardest (hardest first); with 4 clubs only one is left for the second list.
    const runs = (name: string) => within(screen.getByRole('region', { name })).getAllByRole('listitem').map((li) => li.textContent);
    expect(runs('Best upcoming games for forwards, Round 3')).toHaveLength(3);
    expect(screen.getByText(/^Each cell is the opponent/).textContent).toMatch(/this season \(League Average: \d+\.\d\)\. More allowed/);
    expect(runs('Toughest upcoming games for forwards, Round 3')).toEqual([expect.stringMatching(/^1CCC\s*Charlie.*allow 0\.0 FPT/)]);
  });

  it('shows the opponents without a difficulty before the first game', async () => {
    serveStats(seasonAt([]));
    route.hash = '#difficulty';
    render(StatsPage, { global: { plugins: [createPinia()] } });
    const grid = await screen.findByRole('table', { name: /allows per game to guards/ });
    expect(within(grid).getByRole('columnheader', { name: 'R1' })).toBeTruthy();
    expect(within(grid).getAllByRole('row')[1]!.textContent).toContain('BBB–, home, no games yet');
    expect(grid.textContent).not.toMatch(/hard|easy|average,/);
    expect(screen.queryByRole('heading', { name: /(Best|Toughest) upcoming games/ })).toBeNull();
    expect(screen.queryByText(/league average/i)).toBeNull();
  });

  it('follows the game to the next Round without a reload', async () => {
    let round = 2;
    server.use(
      http.get(url('/api/public/game-state'), () =>
        HttpResponse.json({ status: 'TRADES_OPEN', statusChangedAt: null, round: { number: round, name: `Round ${round}`, turnCount: 1 }, turn: { number: 1, lockAt: null, confirmed: false }, liveGames: 0, firstGame: null, sponsor: null }),
      ),
      http.get(url('/api/public/stats/season'), () => HttpResponse.json(round === 2 ? seasonAt(['E_1', 'E_2']) : season(), { headers: { ETag: `"r${round}"` } })),
    );
    route.hash = '#difficulty';
    render(StatsPage, { global: { plugins: [createPinia()] } });
    expect(await screen.findByRole('columnheader', { name: 'R2' })).toBeTruthy();
    // A change is only noticed against an earlier read: wait for the first one (one shared copy of the game state).
    render(
      defineComponent({
        setup() {
          const { state } = useGameState();
          return () => h('i', { 'data-testid': 'game-round' }, String(state.value?.round?.number));
        },
      }),
    );
    await waitFor(() => expect(screen.getByTestId('game-round').textContent).toBe('2'));

    round = 3;
    document.dispatchEvent(new Event('visibilitychange'));
    await waitFor(() => expect(screen.queryByRole('columnheader', { name: 'R2' })).toBeNull());
    expect(screen.getByRole('columnheader', { name: 'R3' })).toBeTruthy();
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

    // One title for both clubs, each club's players in a list of its own under it.
    const alpha = (part: string) => within(screen.getByRole('region', { name: part })).getByRole('list', { name: 'Alpha' });
    // Starters: G Kovač 11, G Papadakis 10, C Diallo 12; Johnson (F) is Out, so the most valuable fit player left
    // (Walker IV, G) takes a forward spot. Nobody of Alpha is left for the bench; Johnson is listed apart, under Out.
    expect(within(alpha('Starting five')).getAllByRole('button').map((b) => b.textContent)).toEqual([
      expect.stringContaining('Kovac'),
      expect.stringContaining('Papadakis'),
      expect.stringContaining('Walker IV'),
      expect.stringContaining('Diallo'),
    ]);
    expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual(['Starting five', 'Out']);
    expect(within(alpha('Out')).getByRole('button').textContent).toContain('Johnson');
    expect(within(alpha('Out')).getByText('Out')).toBeTruthy();
    // Trades open: his credits, no live points and no score.
    expect(screen.queryByTestId('game-score')).toBeNull();
    expect(screen.queryAllByTestId('live-points')).toHaveLength(0);
    expect(screen.getAllByText('11.0cr')).toHaveLength(1);
  });

  it('shows the points so far in place of the credits while the game is on, and the credits for a game to come', async () => {
    serveStats();
    server.use(
      http.get(url('/api/public/game-state'), () => HttpResponse.json({ status: 'GAME_LOCKED', round: { number: 3, name: 'Round 3', turnCount: 2 }, turn: { number: 1, lockAt: null, confirmed: true } })),
      // Alpha's players only: Delta's Lee has no score yet.
      http.get(url('/api/public/live-scores'), () => HttpResponse.json({ turn: 1, players: { 19: 7, 10: -1, 12: 0 }, games: { E_5: { home: 26, away: 25 } } })),
    );
    route.hash = '#E_5';
    render(LineupsPage, { global: { plugins: [createPinia()] } });
    expect((await screen.findAllByTestId('live-points')).map((el) => el.textContent?.trim())).toEqual(['7 fantasy points', '−1 fantasy points', '0 fantasy points']);
    // The score so far, not the date and time.
    expect(screen.getByTestId('game-score').textContent).toBe('26 – 25');
    expect(screen.queryByText('11.0cr')).toBeNull();
    expect(screen.getByText('7.0cr')).toBeTruthy();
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

  beforeEach(() => {
    server.use(http.get(url('/api/public/game-state'), () => HttpResponse.json({ status: 'TRADES_OPEN', round: { number: 3, name: 'Round 3', turnCount: 2 } })));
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

  it('opens the Stats centre for an old link to the difficulty', async () => {
    serveStats();
    server.use(http.get(url('/api/public/schedule'), () => HttpResponse.json(schedule())));
    route.hash = '#difficulty';
    render(SchedulePage, { global: { plugins: [createPinia()] } });
    await waitFor(() => expect(navigate).toHaveBeenLastCalledWith({ path: '/stats', hash: '#difficulty' }, { replace: true }));
    expect(screen.queryByRole('tab')).toBeNull();
  });
});
