// The panel's data pages during a season simulation: a note says so, and what the server refuses isn't offered
// (src/game/sim-view.ts). Without a simulation nothing changes.
import { screen, waitFor, within } from '@testing-library/vue';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import type { Game, GameDetail, GamePlayer, GameSettings, PlayerDetail, Roster, SimPoint, StatLine } from '@/api/types';
import { server } from './setup';
import { renderApp, signedIn, url } from './helpers';

const POINT: SimPoint = { round: 'Round 2', turn: 1 };
const NOTE = /showing the season up to Round 2, Turn 1\./;

const line: StatLine = {
  gameCode: 'E2026_1', playerCode: 'P1', teamCode: 'OLY', isHome: true, dorsal: 7, startFive: true, startFive2: false, timePlayed: 1200,
  valuation: 12, points: 10, fieldGoalsMade2: 5, fieldGoalsAttempted2: 8, fieldGoalsMade3: 0, fieldGoalsAttempted3: 0, freeThrowsMade: 0,
  freeThrowsAttempted: 0, fieldGoalsMadeTotal: 5, fieldGoalsAttemptedTotal: 8, accuracyMade: 5, accuracyAttempted: 8, totalRebounds: 4,
  defensiveRebounds: 3, offensiveRebounds: 1, assistances: 2, steals: 1, turnovers: 1, blocksFavour: 0, blocksAgainst: 0, foulsCommited: 1,
  foulsReceived: 1, plusMinus: 3, locked: true, player: { name: 'ONE, PLAYER' },
  game: { gameCode: 'E2026_1', date: '2026-09-29T00:00:00.000Z', homeCode: 'OLY', awayCode: 'PAN', seasonCode: 'E2026' },
};
const game: Game = {
  gameCode: 'E2026_1', seasonCode: 'E2026', game: 1, gameday: 1, round: 'RS', groupName: 'Regular Season', date: '2026-09-29T00:00:00.000Z',
  startTime: null, endTime: null, arenaCode: null, arenaName: null, arenaCapacity: null, homeTeam: 'Olympiacos', homeCode: 'OLY', homeTv: null,
  awayTeam: 'Panathinaikos', awayCode: 'PAN', awayTv: null, confirmedDate: true, confirmedTime: true, played: true,
  tipOffAt: '2026-09-29T18:00:00.000Z', localTimeZone: 3, homeScore: 90, awayScore: 80, overtimes: 0, homeOtPoints: 0, awayOtPoints: 0,
  gameStatus: 'result', statsSyncedAt: null, locked: true, score: null,
};
const gameDetail: GameDetail = { ...game, home: { name: 'Olympiacos' }, away: { name: 'Panathinaikos' }, stats: [line] };
const stint: Roster = {
  externalId: 5, seasonCode: 'E2026', teamCode: 'OLY', playerCode: 'P1', type: 'J', typeName: 'Player', active: true, startDate: null, endDate: null,
  dorsal: '7', position: 1, positionName: 'Guard', lastTeam: null, headshotUrl: null, locked: true, player: { name: 'ONE, PLAYER' }, team: { name: 'Olympiacos' },
};
const player: PlayerDetail = {
  code: 'P1', name: 'ONE, PLAYER', alias: null, passportName: null, passportSurname: null, jerseyName: null, abbreviatedName: null, countryCode: null,
  countryName: null, height: null, weight: null, birthDate: null, birthCountryCode: null, birthCountryName: null, locked: false,
  updatedAt: '2026-12-01T00:00:00.000Z', rosters: [stint], gameLog: [line], summary: { games: 1, points: 10, valuation: 12 },
};
const gamePlayer: GamePlayer = {
  id: 1, seasonCode: 'E2026', playerCode: 'P1', teamCode: 'OLY', name: 'ONE, PLAYER', teamName: 'Olympiacos', position: 'G', initialValue: 10, price: 12,
  active: true, availabilityStatus: 'READY', availabilityUpdatedAt: null, availabilitySource: 'ADMIN', availability: { value: 100, label: 'Ready' },
  locked: false, addedRoundId: null, addedRound: null,
};
const settings: GameSettings = {
  id: 1, exists: true, competition: 'EUROLEAGUE', seasonCode: 'E2026', currentRoundId: null, currentTurnId: null, currentRound: null, currentTurn: null,
  status: 'TRADES_OPEN', statusChangedAt: null, tradesPerRound: 4, maxPerClub: 4, budget: 100, lateJoinPerRound: 0.3, sponsorText: null, sponsorUrl: null,
  injuryScraperEnabled: false, injuryScraperMinutes: 60, liveEnabled: true, livePollMinutes: 5, liveGraceMinutes: 30, lastLivePollAt: null, liveError: null,
  updatedAt: null,
};

/** The answers of every page here, in a simulation or not. */
function serve(simulation: SimPoint | null) {
  signedIn();
  const list = <T>(items: T[]) => () => HttpResponse.json({ items, total: items.length, page: 1, pageSize: 20, pages: 1, simulation });
  const one = (body: object) => () => HttpResponse.json({ ...body, simulation });
  server.use(
    http.get(url('/api/stat-lines'), list([line])),
    http.get(url('/api/games'), list([game])),
    http.get(url('/api/games/E2026_1'), one(gameDetail)),
    http.get(url('/api/players'), list([player])),
    http.get(url('/api/players/P1'), one(player)),
    http.get(url('/api/rosters'), list([stint])),
    http.get(url('/api/game-players'), list([gamePlayer])),
    http.get(url('/api/game-settings'), one(settings)),
    http.get(url('/api/rounds'), () => HttpResponse.json({ season: 'E2026', items: [], unassigned: [], simulation })),
    http.get(url('/api/euroleague-sync/runs'), one({ parts: [], labels: {}, runs: {} })),
    http.get(url('/api/injuries'), () => HttpResponse.json({ settings: null, rows: [], manual: [] })),
    http.get(url('/api/game-players/simulated-round'), () => HttpResponse.json({ round: simulation ? 2 : null })),
  );
}

// Path, a text that shows the page has loaded, and the buttons a simulation takes away.
const VIEW_ONLY: [string, string | RegExp, (string | RegExp)[]][] = [
  ['/stats', 'ONE, PLAYER', [/^Edit stats for/]],
  ['/games', 'E2026_1', ['Add game']],
  ['/games/E2026_1', 'ONE, PLAYER', ['Edit schedule details', 'Unlock', 'Delete game', 'Add line', /^Edit stats for/]],
  ['/players/P1', 'Roster stints', [/^Edit stats for/]],
  ['/rosters', 'ONE, PLAYER', ['Add stint', /^Edit stint/, /^Unlock stint/, /^Delete stint/]],
];

describe('data pages during a season simulation', () => {
  it.each(VIEW_ONLY)('%s says where it stands and offers no changes', async (path, loaded, buttons) => {
    serve(POINT);
    await renderApp(path);
    await screen.findAllByText(loaded);
    expect(screen.getByText(NOTE)).toBeTruthy();
    for (const name of buttons) expect(screen.queryAllByRole('button', { name })).toEqual([]);
  });

  it.each(VIEW_ONLY)('%s without a simulation: no note, everything as always', async (path, loaded, buttons) => {
    serve(null);
    await renderApp(path);
    await screen.findAllByText(loaded);
    expect(screen.queryByText('Simulation:')).toBeNull();
    for (const name of buttons) expect(screen.getAllByRole('button', { name }).length).toBeGreaterThan(0);
  });

  it('writes the note as sentences, with a space between its parts', async () => {
    serve(POINT);
    await renderApp('/stats');
    const note = await screen.findByText(NOTE);
    expect(note.textContent?.trim().replace(/\s+/g, ' ')).toBe('Simulation: showing the season up to Round 2, Turn 1. Stat lines can be changed again once the simulation has ended.');
  });

  it('Players: the note, and the personal details can still be saved', async () => {
    serve(POINT);
    const { router } = await renderApp('/players');
    expect(await screen.findByText(NOTE)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Add player' })).toBeTruthy();
    await router.push('/players/P1');
    expect(await screen.findByRole('button', { name: 'Save player' })).toBeTruthy();
  });

  it('Game players: no build, and saving a price leaves the hidden availability alone', async () => {
    serve(POINT);
    const bodies: unknown[] = [];
    server.use(
      http.patch(url('/api/game-players/1'), async ({ request }) => {
        bodies.push(await request.json());
        return HttpResponse.json({ ...gamePlayer, price: 13 });
      }),
    );
    await renderApp('/game-players');
    expect(await screen.findByText(NOTE)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Build game players' }).hasAttribute('disabled')).toBe(true);
    expect(screen.queryByText('Set by hand')).toBeNull();
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Edit ONE, PLAYER' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit ONE, PLAYER' });
    const price = within(dialog).getByLabelText(/^Price/);
    await user.clear(price);
    await user.type(price, '13.0');
    await user.click(within(dialog).getByRole('button', { name: 'Save player' }));
    await waitFor(() => expect(bodies).toEqual([{ price: '13.0' }]));
  });

  it('Game settings: season, Round, Turn and status are off, the rest can be saved', async () => {
    serve(POINT);
    await renderApp('/settings');
    expect(await screen.findByText(NOTE)).toBeTruthy();
    for (const label of ['Game season', 'Current Round', 'Current Turn']) expect(screen.getByLabelText(label).hasAttribute('disabled')).toBe(true);
    for (const button of screen.getAllByRole('button', { name: /^Set / })) expect(button.hasAttribute('disabled')).toBe(true);
    expect(screen.getByRole('button', { name: 'Save settings' }).hasAttribute('disabled')).toBe(false);
  });

  it('Game settings without a simulation: every control works', async () => {
    serve(null);
    await renderApp('/settings');
    expect((await screen.findByLabelText('Game season')).hasAttribute('disabled')).toBe(false);
    for (const button of screen.getAllByRole('button', { name: /^Set / })) expect(button.hasAttribute('disabled')).toBe(false);
  });

  it('EuroLeague API: nothing can be fetched until the simulation ends', async () => {
    serve(POINT);
    await renderApp('/euroleague-api');
    expect(await screen.findByText(/would write today's data over the simulation's/)).toBeTruthy();
    const runs = screen.getAllByRole('button', { name: /^Run / });
    expect(runs).toHaveLength(4);
    for (const button of runs) expect(button.hasAttribute('disabled')).toBe(true);
  });

  it("Injuries: says that this is today's report", async () => {
    serve(POINT);
    await renderApp('/injuries');
    expect(await screen.findByText(/this is today's real report/)).toBeTruthy();
  });

  it('Injuries without a simulation: no note', async () => {
    serve(null);
    await renderApp('/injuries');
    expect(await screen.findByText('Save the game settings first.')).toBeTruthy();
    expect(screen.queryByText(/this is today's real report/)).toBeNull();
  });
});
