// Phase 6 admin pages: Turn control, EuroLeague API, Missing prices, the live settings and the 4th status, the game
// outcome on Rounds and turns, and the score/rank columns on Userteams.
import { screen, waitFor, within } from '@testing-library/vue';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import type { EngineGame, EngineTurn, GamePlayer, GameSettings, Job, RoundsResponse, UserteamRow } from '@/api/types';
import { server } from './setup';
import { renderApp, signedIn, url } from './helpers';

const page = <T>(items: T[]) => ({ items, total: items.length, page: 1, pageSize: 20, pages: 1 });

const job = (over: Partial<Job> = {}): Job => ({
  id: 50,
  type: 'complete-turn',
  status: 'RUNNING',
  progress: 10,
  message: 'Completing Turn 1…',
  result: null,
  error: null,
  startedAt: '2026-12-17T23:00:00.000Z',
  finishedAt: null,
  createdAt: '2026-12-17T23:00:00.000Z',
  ...over,
});

const game = (code: string, over: Partial<EngineGame> = {}): EngineGame => ({
  gameCode: code,
  outcome: 'PLAYED',
  assignmentLocked: false,
  finalAt: '2026-12-17T21:30:00.000Z',
  statsFinalAt: '2026-12-17T22:00:00.000Z',
  lastPolledAt: '2026-12-17T21:55:00.000Z',
  pirMismatches: 0,
  game: Number(code.split('_')[1]),
  tipOffAt: '2026-12-17T19:30:00.000Z',
  homeScore: 85,
  awayScore: 80,
  overtimes: 0,
  gameStatus: 'Result',
  played: true,
  statsSyncedAt: '2026-12-17T22:00:00.000Z',
  locked: false,
  home: { code: 'OLY', name: 'Olympiacos' },
  away: { code: 'PAN', name: 'Panathinaikos' },
  ...over,
});

const turnData = (over: Partial<EngineTurn> = {}): EngineTurn => {
  const turn = { id: 7, number: 1, lockAt: '2026-12-17T19:30:00.000Z', status: 'LOCKED' as const, roundId: 3 };
  return {
    settings: {
      seasonCode: 'E2026',
      status: 'CHECK_LIVE_SCORES',
      statusChangedAt: '2026-12-17T22:00:00.000Z',
      liveEnabled: true,
      livePollMinutes: 5,
      liveGraceMinutes: 30,
      lastLivePollAt: '2026-12-17T22:00:00.000Z',
      liveError: null,
      currentRound: { id: 3, number: 16, name: 'Round 16' },
      currentTurn: turn,
    },
    status: 'CHECK_LIVE_SCORES',
    turn,
    games: [game('E2026_150'), game('E2026_151', { outcome: 'POSTPONED', finalAt: null, statsFinalAt: null, statsSyncedAt: null, homeScore: null, awayScore: null })],
    blockers: [],
    warnings: [],
    canComplete: true,
    lastRound: false,
    lastJob: null,
    resetAllowed: false,
    ...over,
  };
};

describe('Turn control', () => {
  it('shows the Turn, its games and their state', async () => {
    signedIn();
    server.use(http.get(url('/api/engine/turn'), () => HttpResponse.json(turnData({ games: [game('E2026_150', { pirMismatches: 2, overtimes: 1 })] }))));
    await renderApp('/turn-control');

    expect(await screen.findByRole('heading', { name: 'Round 16 · Turn 1' })).toBeTruthy();
    expect(screen.getAllByText('Check results').length).toBeGreaterThan(0);
    const row = screen.getByRole('link', { name: 'OLY – PAN' }).closest('tr')!;
    expect(within(row).getByText('85–80 (OT)')).toBeTruthy();
    expect(within(row).getByText('Final stats in')).toBeTruthy();
    expect(within(row).getByText('2 PIR ≠ valuation')).toBeTruthy();
  });

  it('warns about a played game with no tip-off time', async () => {
    signedIn();
    server.use(http.get(url('/api/engine/turn'), () => HttpResponse.json(turnData({ warnings: ['E2026_151: no tip-off time, so it is never fetched live.'] }))));
    await renderApp('/turn-control');
    expect((await screen.findByRole('alert')).textContent).toContain('E2026_151: no tip-off time');
  });

  it('lists what blocks completion and keeps the button disabled', async () => {
    signedIn();
    server.use(
      http.get(url('/api/engine/turn'), () =>
        HttpResponse.json(turnData({ canComplete: false, blockers: ['E2026_150: no final stats yet.'], games: [game('E2026_150', { statsFinalAt: null, statsSyncedAt: null })] })),
      ),
    );
    await renderApp('/turn-control');

    expect(await screen.findByText('E2026_150: no final stats yet.')).toBeTruthy();
    expect(screen.getByText('Final · stats pending')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Complete Turn' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('in a simulation says so and shows the games as not started, whatever their real tip-off', async () => {
    signedIn();
    const upcoming = { finalAt: null, statsFinalAt: null, statsSyncedAt: null, homeScore: null, awayScore: null, played: false, gameStatus: null, tipOffAt: '2026-09-29T18:00:00.000Z' };
    server.use(
      http.get(url('/api/engine/turn'), () =>
        HttpResponse.json(
          turnData({ status: 'TRADES_OPEN', canComplete: false, simulation: { round: 'Round 1', turn: 1 }, blockers: ['E2026_1: no final stats yet.'], games: [game('E2026_1', upcoming)] }),
        ),
      ),
    );
    await renderApp('/turn-control');

    expect((await screen.findByText('Simulation:')).closest('p')!.textContent).toContain('showing Round 1, Turn 1 as it stood then');
    const row = screen.getByRole('link', { name: 'OLY – PAN' }).closest('tr')!;
    expect(within(row).getByText('Not started')).toBeTruthy();
    expect(within(row).getByText('—')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Fetch live now' })).toBeNull();
  });

  it('in a simulation shows Live games as live, without the buttons that ask the EuroLeague', async () => {
    signedIn();
    const live = { finalAt: null, statsFinalAt: null, statsSyncedAt: null, played: false, gameStatus: null, tipOffAt: '2026-09-29T18:00:00.000Z' };
    server.use(
      http.get(url('/api/engine/turn'), () =>
        HttpResponse.json(turnData({ status: 'GAME_LOCKED', canComplete: false, simulation: { round: 'Round 1', turn: 1 }, games: [game('E2026_1', live)] })),
      ),
    );
    await renderApp('/turn-control');

    const row = (await screen.findByRole('link', { name: 'OLY – PAN' })).closest('tr')!;
    expect(within(row).getByText('Live')).toBeTruthy();
    expect(within(row).getByText('85–80')).toBeTruthy();
    expect(within(row).queryByRole('button')).toBeNull();
  });

  it('in a simulation the Turn can still be completed from Check results', async () => {
    signedIn();
    server.use(http.get(url('/api/engine/turn'), () => HttpResponse.json(turnData({ simulation: { round: 'Round 1', turn: 1 }, games: [game('E2026_1')] }))));
    await renderApp('/turn-control');

    expect(await screen.findByText('Final stats in')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Re-fetch final stats/ })).toBeNull();
    expect((screen.getByRole('button', { name: 'Complete Turn' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('completes the Turn after confirmation and reports the new status', async () => {
    signedIn();
    const bodies: unknown[] = [];
    let done = false;
    server.use(
      http.get(url('/api/engine/turn'), () => HttpResponse.json(turnData(done ? { status: 'SUBS_OPEN', canComplete: false } : {}))),
      http.post(url('/api/engine/complete-turn'), async ({ request }) => {
        bodies.push(await request.json());
        return HttpResponse.json(job(), { status: 202 });
      }),
      http.get(url('/api/jobs/50'), () => {
        done = true;
        return HttpResponse.json(
          job({ status: 'SUCCEEDED', progress: 100, message: 'Turn 1 completed. Substitutions open for Turn 2.', result: { turnId: 7, status: 'SUBS_OPEN' }, finishedAt: '2026-12-17T23:00:05.000Z' }),
        );
      }),
    );
    await renderApp('/turn-control');
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Complete Turn' }));
    const dialog = await screen.findByRole('dialog', { name: 'Complete Turn?' });
    expect(within(dialog).getByText(/provisional Round ranks/)).toBeTruthy();
    expect(bodies).toEqual([]);
    await user.click(within(dialog).getByRole('button', { name: 'Complete Turn' }));

    await waitFor(() => expect(bodies).toEqual([{ turnId: 7 }]));
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('Turn 1 completed. Substitutions open for Turn 2.'));
  });

  it('says when completing also completes the Round', async () => {
    signedIn();
    server.use(http.get(url('/api/engine/turn'), () => HttpResponse.json(turnData({ lastRound: true }))));
    await renderApp('/turn-control');
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Complete Turn and Round' }));
    const dialog = await screen.findByRole('dialog', { name: 'Complete Turn and Round?' });
    expect(within(dialog).getByText(/changes prices/)).toBeTruthy();
  });

  it('fetches live scores on demand', async () => {
    signedIn();
    let posted = 0;
    server.use(
      http.get(url('/api/engine/turn'), () => HttpResponse.json(turnData({ status: 'GAME_LOCKED' }))),
      http.post(url('/api/engine/live-fetch'), () => {
        posted += 1;
        return HttpResponse.json(job({ id: 51, type: 'live-fetch' }), { status: 202 });
      }),
      http.get(url('/api/jobs/51'), () => HttpResponse.json(job({ id: 51, type: 'live-fetch', status: 'SUCCEEDED', progress: 100 }))),
    );
    await renderApp('/turn-control');
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Fetch live now' }));
    await waitFor(() => expect(posted).toBe(1));
    expect(await screen.findByRole('progressbar', { name: 'Fetch live scores progress' })).toBeTruthy();
  });

  it('marks a game final after confirmation, only for a tipped-off game that is not final yet', async () => {
    signedIn();
    let marked: string[] = [];
    let done = false;
    const stuck = game('E2026_152', { tipOffAt: '2026-01-01T19:00:00.000Z', finalAt: null, statsFinalAt: null, statsSyncedAt: null, played: false, gameStatus: 'Live', home: { code: 'RMB', name: 'Real Madrid' }, away: { code: 'BAR', name: 'Barcelona' } });
    const upcoming = game('E2026_153', { finalAt: null, statsFinalAt: null, statsSyncedAt: null, tipOffAt: '2999-01-01T19:00:00.000Z', home: { code: 'MCO', name: 'Monaco' }, away: { code: 'PAR', name: 'Paris' } });
    server.use(
      http.get(url('/api/engine/turn'), () =>
        HttpResponse.json(turnData({ status: 'GAME_LOCKED', canComplete: false, games: [game('E2026_150'), done ? { ...stuck, finalAt: '2026-12-17T23:00:00.000Z' } : stuck, upcoming] })),
      ),
      http.post(url('/api/engine/mark-final/:gameCode'), ({ params }) => {
        marked = [...marked, String(params.gameCode)];
        done = true;
        return HttpResponse.json({ gameCode: params.gameCode, finalAt: '2026-12-17T23:00:00.000Z' });
      }),
    );
    await renderApp('/turn-control');
    const user = userEvent.setup();

    // Final games get Re-fetch, a game not tipped off gets nothing, the stuck one gets Mark final.
    const button = await screen.findByRole('button', { name: 'Mark final RMB–BAR' });
    expect(screen.getAllByRole('button', { name: /^Mark final/ })).toHaveLength(1);
    await user.click(button);
    const dialog = await screen.findByRole('dialog', { name: 'Mark RMB–BAR final?' });
    expect(within(dialog).getByText(/Postponed or Cancelled/)).toBeTruthy();
    expect(marked).toEqual([]);
    await user.click(within(dialog).getByRole('button', { name: 'Mark final' }));

    await waitFor(() => expect(marked).toEqual(['E2026_152']));
    expect(await screen.findByRole('button', { name: 'Re-fetch final stats of RMB–BAR' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Mark final/ })).toBeNull();
  });

  it('shows the server\'s refusal of Mark final in the dialog', async () => {
    signedIn();
    server.use(
      http.get(url('/api/engine/turn'), () => HttpResponse.json(turnData({ status: 'GAME_LOCKED', games: [game('E2026_152', { tipOffAt: '2026-01-01T19:00:00.000Z', finalAt: null, statsFinalAt: null })] }))),
      http.post(url('/api/engine/mark-final/:gameCode'), () => HttpResponse.json({ error: 'This game is already final.' }, { status: 409 })),
    );
    await renderApp('/turn-control');
    const user = userEvent.setup();
    await screen.findByRole('heading', { name: 'Round 16 · Turn 1' });
    await user.click(await screen.findByRole('button', { name: 'Mark final OLY–PAN' }));
    const dialog = await screen.findByRole('dialog', { name: 'Mark OLY–PAN final?' });
    await user.click(within(dialog).getByRole('button', { name: 'Mark final' }));
    expect((await within(dialog).findByRole('alert')).textContent).toContain('This game is already final.');
  });

  it('points to Game settings without a current Turn', async () => {
    signedIn();
    server.use(http.get(url('/api/engine/turn'), () => HttpResponse.json({ ...turnData(), settings: null, turn: null, games: [], status: 'TRADES_OPEN', canComplete: false })));
    await renderApp('/turn-control');
    expect(await screen.findByRole('heading', { name: 'No current Turn' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Complete Turn' })).toBeNull();
  });
});

describe('EuroLeague API page', () => {
  it('shows the last runs and starts a part as a job', async () => {
    signedIn();
    const started: string[] = [];
    server.use(
      http.get(url('/api/euroleague-sync/runs'), () =>
        HttpResponse.json({
          parts: ['teams', 'rosters', 'games', 'stats'],
          labels: {},
          runs: { 'sync-teams': job({ id: 4, type: 'sync-teams', status: 'FAILED', error: 'HTTP 503 from the API' }), 'sync-rosters': null, 'sync-games': null, 'sync-stats': null },
        }),
      ),
      http.post(url('/api/euroleague-sync/:part'), ({ params }) => {
        started.push(String(params.part));
        return HttpResponse.json(job({ id: 60, type: `sync-${String(params.part)}` }), { status: 202 });
      }),
      http.get(url('/api/jobs/60'), () => HttpResponse.json(job({ id: 60, status: 'RUNNING' }))),
    );
    await renderApp('/euroleague-api');
    const user = userEvent.setup();

    const teams = await screen.findByRole('region', { name: 'Teams' });
    expect(await within(teams).findByText('HTTP 503 from the API')).toBeTruthy();
    expect(within(screen.getByRole('region', { name: 'Players, coaches and rosters' })).getByText('Never run from the panel.')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Run Schedule and games' }));
    await waitFor(() => expect(started).toEqual(['games']));
  });
});

describe('Missing prices page', () => {
  const newPlayer = (id: number, price: number | null): GamePlayer => ({
    id,
    seasonCode: 'E2026',
    playerCode: `P${id}`,
    teamCode: 'OLY',
    name: `NEW, PLAYER${id}`,
    teamName: 'Olympiacos',
    position: 'F',
    initialValue: price,
    price,
    active: true,
    availabilityStatus: 'READY',
    availabilityUpdatedAt: null,
    availabilitySource: 'SCRAPER',
    availability: { value: 100, label: 'Ready' },
    locked: false,
    addedRoundId: 3,
    addedRound: { number: 16 },
  });

  it('shows the squad changes of the current Round, of earlier ones from the menu, and takes a missing price; the old link leads here', async () => {
    signedIn();
    const none = { added: [], moved: [], left: [], returned: [], coaches: [], positions: [], missingPosition: [], lockedMoved: [], lockedLeft: [], failedClubs: [] };
    const asked: string[] = [];
    let price: number | null = null;
    let listLoads = 0;
    server.use(
      http.get(url('/api/game-players'), () => {
        listLoads += 1;
        return HttpResponse.json(page([]));
      }),
      http.get(url('/api/game-players/squad-changes'), ({ request }) => {
        const round = Number(new URL(request.url).searchParams.get('round') || 4);
        asked.push(new URL(request.url).search);
        if (round === 3) return HttpResponse.json({ round, latest: 4, changes: none });
        if (round === 2) return HttpResponse.json({ error: 'Out of order.' }, { status: 500 });
        return HttpResponse.json({
          round,
          latest: 4,
          changes: {
            ...none,
            added: [
              { id: 1, playerCode: 'J1', name: 'JOINED, ONE', teamCode: 'BAS', since: '2026-09-30T00:00:00.000Z', initialValue: 8.2, price: 8.4 },
              { id: 2, playerCode: 'J2', name: 'JOINED, TWO', teamCode: 'OLY', since: '2026-10-01T00:00:00.000Z', initialValue: price, price },
            ],
            left: [{ playerCode: 'L1', name: 'GONE, ONE', teamCode: 'BAS', since: '2026-09-29T00:00:00.000Z' }],
            moved: [{ playerCode: 'M1', name: 'MOVED, ONE', teamCode: 'OLY', fromTeamCode: 'PAN', since: null }],
            coaches: [{ playerCode: 'C1', name: 'COACH, NEW', teamCode: 'PAN', since: null }],
          },
        });
      }),
      http.patch(url('/api/game-players/2'), () => {
        price = 6.5;
        return HttpResponse.json(newPlayer(2, price));
      }),
    );
    await renderApp('/new-players');
    const user = userEvent.setup();
    const section = await screen.findByRole('region', { name: 'EuroLeague team changes · Round 4' });
    expect(screen.queryByRole('link', { name: 'New players' })).toBeNull();
    const row = within(section).getByText('JOINED, ONE').closest('tr')!;
    for (const cell of ['BAS', '30 Sept 2026', '8.2 cr', '8.4 cr']) expect(within(row).getByRole('cell', { name: cell })).toBeTruthy();
    expect(section.textContent).toMatch(/2 new players/);
    // Who left, changed club or is a new head coach: a table each.
    for (const [name, headers, who, cells] of [
      ['1 player left', ['Player', 'Club', 'Left'], 'GONE, ONE', ['BAS', '29 Sept 2026']],
      ['1 player changed club', ['Player', 'From', 'To', 'Joined'], 'MOVED, ONE', ['PAN', 'OLY', '–']],
      ['1 new head coach', ['Coach', 'Club', 'Joined'], 'COACH, NEW', ['PAN', '–']],
    ] as const) {
      const table = within(section).getByRole('table', { name });
      expect(within(table).getAllByRole('columnheader').map((h) => h.textContent)).toEqual(headers);
      const cellsOfRow = within(within(table).getByRole('link', { name: who }).closest('tr')!).getAllByRole('cell');
      expect(cellsOfRow.slice(1).map((c) => c.textContent)).toEqual(cells);
    }

    // A price typed here reloads the section and the list below.
    const loadsBefore = listLoads;
    await user.type(within(section).getByLabelText('Price of JOINED, TWO (credits)'), '6.5');
    await user.click(within(section).getByRole('button', { name: 'Save price' }));
    expect(await within(section).findAllByText('6.5 cr')).toHaveLength(2);
    await waitFor(() => expect(listLoads).toBe(loadsBefore + 1));

    // Earlier Rounds, down to Round 2; the menu stays when one can't be loaded.
    const menu = within(section).getByLabelText('Round');
    expect(within(menu).getAllByRole('option').map((o) => o.textContent)).toEqual(['Round 4 (latest)', 'Round 3', 'Round 2']);
    await user.selectOptions(menu, '3');
    expect(await screen.findByText('No changes: the squads are the same as in Round 2.')).toBeTruthy();
    expect(asked.at(-1)).toMatch(/season=E2026.*round=3/);
    await user.selectOptions(menu, '2');
    expect(await screen.findByText('Out of order.')).toBeTruthy();
    await user.selectOptions(within(screen.getByRole('region', { name: 'EuroLeague team changes' })).getByLabelText('Round'), '3');
    expect(await screen.findByText('No changes: the squads are the same as in Round 2.')).toBeTruthy();
  });

  it.each([
    [{ round: null, latest: null, changes: null }, "The season's first Round hasn't started yet."],
    [{ round: 1, latest: 1, changes: { added: [], moved: [], left: [], coaches: [] } }, 'Round 1 is the start of the season: there is no earlier Round to compare with.'],
    [{ round: 5, latest: 5, changes: null }, "Round 5 or the Round before has no lock time yet, so their squads can't be compared."],
  ])('says why there are no squad changes to show (%#)', async (answer, text) => {
    signedIn();
    server.use(
      http.get(url('/api/game-players'), () => HttpResponse.json(page([]))),
      http.get(url('/api/game-players/squad-changes'), () => HttpResponse.json(answer)),
    );
    await renderApp('/missing-prices');
    expect(await screen.findByText(text)).toBeTruthy();
  });

  it('Missing prices lists every unpriced game player, filters them, and a saved price takes the row off', async () => {
    signedIn();
    const queries: URLSearchParams[] = [];
    const patches: unknown[] = [];
    let priced = false;
    server.use(
      http.get(url('/api/game-players'), ({ request }) => {
        queries.push(new URL(request.url).searchParams);
        return HttpResponse.json(page(priced ? [newPlayer(2, null)] : [newPlayer(1, null), newPlayer(2, null)]));
      }),
      http.patch(url('/api/game-players/1'), async ({ request }) => {
        expect(new URL(request.url).searchParams.get('ifNoPrice')).toBe('true');
        patches.push(await request.json());
        priced = true;
        return HttpResponse.json(newPlayer(1, 8));
      }),
    );
    await renderApp('/missing-prices');
    const user = userEvent.setup();

    expect(await screen.findByText('NEW, PLAYER1')).toBeTruthy();
    const first = queries[0]!;
    expect(first.get('noPrice')).toBe('true');
    expect(first.get('active')).toBe('true');
    expect(screen.getByRole('heading', { name: /Missing prices .* 2$/ })).toBeTruthy();

    await user.selectOptions(screen.getByLabelText('Position'), 'C');
    await waitFor(() => expect(queries.at(-1)!.get('position')).toBe('C'));
    await user.click(screen.getByLabelText('Active players only'));
    await waitFor(() => expect(queries.at(-1)!.get('active')).toBeFalsy());

    await user.type(screen.getByLabelText('Price of NEW, PLAYER1 (credits)'), '8');
    const row = screen.getByText('NEW, PLAYER1').closest('tr')!;
    await user.click(within(row).getByRole('button', { name: 'Save price' }));
    await waitFor(() => expect(patches).toEqual([{ initialValue: '8', price: '8' }]));
    await waitFor(() => expect(screen.queryByText('NEW, PLAYER1')).toBeNull());
    expect(screen.getByText('NEW, PLAYER2')).toBeTruthy();
    expect(screen.getByRole('status').textContent).toContain('price set to 8.0 cr');
  });

  it('Missing prices shows the server refusal when a price was set meanwhile, and the empty state', async () => {
    signedIn();
    let rows = [newPlayer(1, null)];
    server.use(
      http.get(url('/api/game-players'), () => HttpResponse.json(page(rows))),
      http.patch(url('/api/game-players/1'), () =>
        HttpResponse.json({ error: 'This player already has a price. Reload the list.' }, { status: 409 }),
      ),
    );
    await renderApp('/missing-prices');
    const user = userEvent.setup();

    await user.type(await screen.findByLabelText('Price of NEW, PLAYER1 (credits)'), '6,5');
    await user.click(screen.getByRole('button', { name: 'Save price' }));
    expect(await screen.findByText('This player already has a price. Reload the list.')).toBeTruthy();
    expect(screen.getByText('NEW, PLAYER1')).toBeTruthy();

    rows = [];
    await user.click(screen.getByLabelText('Active players only'));
    expect(await screen.findByText('Every game player has a price.')).toBeTruthy();
  });

  it('follows a season simulation: names the Round, compares it with the one before, and never asks the EuroLeague', async () => {
    signedIn();
    const none = { added: [], moved: [], left: [], returned: [], coaches: [], positions: [], missingPosition: [], lockedMoved: [], lockedLeft: [], failedClubs: [] };
    let round = 3;
    let changes: object = {
      ...none,
      added: [{ playerCode: 'S1', name: 'JOINED, ONE', teamCode: 'BAS', price: 8.2 }, { playerCode: 'S2', name: 'JOINED, TWO', teamCode: 'BAS', price: null }],
      left: [{ playerCode: 'L1', name: 'GONE, ONE', teamCode: 'BAS' }],
    };
    let starts = 0;
    server.use(
      http.get(url('/api/game-players'), () => HttpResponse.json(page([newPlayer(1, null)]))),
      http.get(url('/api/game-players/simulated-round'), () => HttpResponse.json({ round })),
      http.get(url('/api/game-players/simulated-round/changes'), () => HttpResponse.json({ round, changes })),
      http.post(url('/api/game-players/check-new'), () => {
        starts += 1;
        return HttpResponse.json({ error: 'no' }, { status: 409 });
      }),
    );
    await renderApp('/missing-prices');
    const user = userEvent.setup();
    expect(await screen.findByText('Simulation: Round 3.')).toBeTruthy();
    const button = screen.getByRole('button', { name: 'Check for new players' });
    await user.click(button);
    const result = await screen.findByRole('region', { name: 'Result of the check' });
    expect(result.textContent).toMatch(/Round 3 compared with Round 2/);
    expect(result.textContent).toMatch(/2 players joined/);
    expect(result.textContent).toMatch(/JOINED, ONE \(BAS, 8\.2/);
    expect(result.textContent).toMatch(/JOINED, TWO \(BAS, no price yet\)/);
    expect(result.textContent).toMatch(/1 player left/);
    expect(result.textContent).not.toMatch(/now inactive/);

    round = 4;
    changes = none;
    await user.click(button);
    expect(await screen.findByText('No changes: the squads are the same as in Round 3.')).toBeTruthy();
    expect(screen.getByText('Simulation: Round 4.')).toBeTruthy();
    expect(starts).toBe(0);
  });

  it('Check for new players runs only on a click, names every change and reloads the list', async () => {
    signedIn();
    let added = false;
    let starts = 0;
    const who = (code: string, teamCode: string, over = {}) => ({ playerCode: code, name: `NAME ${code}`, teamCode, ...over });
    const changes = {
      added: [who('N1', 'PAN')],
      moved: [who('M1', 'OLY', { fromTeamCode: 'PAN' })],
      left: [who('L1', 'OLY')],
      returned: [],
      coaches: [],
      positions: [],
      missingPosition: [who('X1', 'OLY')],
      lockedMoved: [who('K1', 'PAN', { fromTeamCode: 'OLY' })],
      lockedLeft: [],
      failedClubs: ['PAN'],
    };
    server.use(
      http.get(url('/api/game-players'), () => HttpResponse.json(page(added ? [newPlayer(1, null)] : []))),
      http.post(url('/api/game-players/check-new'), () => {
        starts += 1;
        added = true;
        return HttpResponse.json(job({ id: 60, type: 'check-new-players' }), { status: 202 });
      }),
      http.get(url('/api/jobs/60'), () => HttpResponse.json(job({ id: 60, type: 'check-new-players', status: 'SUCCEEDED', progress: 100, result: { newPlayers: 1, changes } }))),
    );
    await renderApp('/missing-prices');
    expect(await screen.findByText('Every game player has a price.')).toBeTruthy();
    expect(starts).toBe(0);

    await userEvent.setup().click(screen.getByRole('button', { name: 'Check for new players' }));
    const result = await screen.findByRole('region', { name: 'Result of the check' });
    expect(within(result).getByText(/1 new player added/)).toBeTruthy();
    expect(result.textContent).toMatch(/NAME N1/);
    expect(result.textContent).toMatch(/NAME M1 \(PAN → OLY\)/);
    expect(result.textContent).toMatch(/NAME L1/);
    expect(result.textContent).toMatch(/NAME X1/);
    expect(result.textContent).toMatch(/NAME K1 \(OLY → PAN\)/);
    expect(result.textContent).toMatch(/could not be fetched/i);
    expect(await screen.findByText('NEW, PLAYER1')).toBeTruthy();
    expect(starts).toBe(1);
  });

  it('Check for new players says when nothing changed, and shows the server refusal', async () => {
    signedIn();
    let refuse = true;
    const none = { added: [], moved: [], left: [], returned: [], coaches: [], positions: [], missingPosition: [], lockedMoved: [], lockedLeft: [], failedClubs: [] };
    server.use(
      http.get(url('/api/game-players'), () => HttpResponse.json(page([]))),
      http.post(url('/api/game-players/check-new'), () =>
        refuse ? HttpResponse.json({ error: 'A season simulation is running or paused.' }, { status: 409 }) : HttpResponse.json(job({ id: 61 }), { status: 202 }),
      ),
      http.get(url('/api/jobs/61'), () => HttpResponse.json(job({ id: 61, status: 'SUCCEEDED', progress: 100, result: { newPlayers: 0, changes: none } }))),
    );
    await renderApp('/missing-prices');
    const user = userEvent.setup();
    const button = await screen.findByRole('button', { name: 'Check for new players' });
    await user.click(button);
    expect(await screen.findByText('A season simulation is running or paused.')).toBeTruthy();
    refuse = false;
    await user.click(button);
    expect(await screen.findByText(/No changes/)).toBeTruthy();
    expect(screen.queryByText('A season simulation is running or paused.')).toBeNull();
  });
});

describe('Game settings, Phase 6', () => {
  it('offers Check results and saves the live fields', async () => {
    signedIn();
    const patches: Record<string, unknown>[] = [];
    const settings = {
      id: 1, exists: true, competition: 'E', seasonCode: 'E2026', currentRoundId: null, currentTurnId: null, currentRound: null, currentTurn: null,
      status: 'GAME_LOCKED', statusChangedAt: null, tradesPerRound: 4, maxPerClub: 4, budget: 100, lateJoinPerRound: 0.3, sponsorText: null, sponsorUrl: null,
      injuryScraperEnabled: false, injuryScraperMinutes: 60, liveEnabled: true, livePollMinutes: 5, liveGraceMinutes: 30, lastLivePollAt: null,
      liveError: 'E2026_150: HTTP 503', updatedAt: null,
    } satisfies GameSettings;
    server.use(
      http.get(url('/api/game-settings'), () => HttpResponse.json(settings)),
      http.get(url('/api/rounds'), () => HttpResponse.json({ season: 'E2026', items: [], unassigned: [] })),
      http.patch(url('/api/game-settings'), async ({ request }) => {
        patches.push((await request.json()) as Record<string, unknown>);
        return HttpResponse.json(settings);
      }),
    );
    await renderApp('/settings');
    const user = userEvent.setup();

    expect(await screen.findByRole('button', { name: 'Set check results' })).toBeTruthy();
    expect(screen.getByText('Last error: E2026_150: HTTP 503')).toBeTruthy();
    const poll = screen.getByLabelText(/Fetch every/);
    await user.clear(poll);
    await user.type(poll, '3');
    await user.click(screen.getByLabelText(/Fetch the current Turn's games/));
    await user.click(screen.getByRole('button', { name: 'Save settings' }));
    await waitFor(() => expect(patches[0]).toEqual({ liveEnabled: false, livePollMinutes: 3 }));
  });
});

describe('Rounds and turns, game outcome', () => {
  it('marks a game postponed', async () => {
    signedIn();
    const patches: { code: string; body: unknown }[] = [];
    const rounds: RoundsResponse = {
      season: 'E2026',
      items: [
        {
          id: 3, seasonCode: 'E2026', number: 16, name: 'Round 16', phase: 'RS', unlimitedTrades: false, status: 'IN_PROGRESS', completedAt: null, locked: false,
          turns: [
            {
              id: 7, roundId: 3, number: 1, gameDate: '2026-12-17', lockAt: '2026-12-17T19:30:00.000Z', status: 'LOCKED', completedAt: null, locked: false,
              games: [{ gameCode: 'E2026_150', locked: false, outcome: 'PLAYED', game: { homeCode: 'OLY', awayCode: 'PAN', tipOffAt: '2026-12-17T19:30:00.000Z', played: false, date: '2026-12-17', confirmedTime: true } }],
            },
          ],
        },
      ],
      unassigned: [],
    };
    server.use(
      http.get(url('/api/rounds'), () => HttpResponse.json(rounds)),
      http.patch(url('/api/turns/games/:gameCode'), async ({ params, request }) => {
        patches.push({ code: String(params.gameCode), body: await request.json() });
        return HttpResponse.json({ gameCode: 'E2026_150', outcome: 'POSTPONED', locked: true });
      }),
    );
    await renderApp('/rounds');
    const user = userEvent.setup();

    await user.click(await screen.findByText('Round 16'));
    await user.selectOptions(screen.getByLabelText('Outcome of OLY – PAN (E2026_150)'), 'POSTPONED');
    await waitFor(() => expect(patches).toEqual([{ code: 'E2026_150', body: { outcome: 'POSTPONED' } }]));
    expect(await screen.findByText('Postponed', { selector: 'span' })).toBeTruthy();
  });
});

describe('Userteams, Phase 6', () => {
  it('shows season score, global rank and the Round score, and sorts by rank', async () => {
    signedIn();
    const queries: string[] = [];
    const row: UserteamRow = {
      id: 9, name: 'Galis Fans', teamNumber: 1, user: { id: 5, name: 'Nikos Galis', email: 'nikos@example.com' }, complete: true, joinedRound: 16,
      bank: 0.1, value: 112.1, seasonScore: 312.4, globalRank: 7, roundScore: 88.1, roundRank: 3, createdAt: '2026-12-11T08:00:00.000Z',
    };
    server.use(
      http.get(url('/api/admin-userteams'), ({ request }) => {
        queries.push(new URL(request.url).search);
        return HttpResponse.json(page([row]));
      }),
    );
    await renderApp('/userteams');
    const user = userEvent.setup();

    const tr = (await screen.findByText('Galis Fans')).closest('tr')!;
    expect(within(tr).getByText('312.4')).toBeTruthy();
    expect(within(tr).getByText('#7')).toBeTruthy();
    expect(within(tr).getByText('88.1')).toBeTruthy();
    await user.selectOptions(screen.getByLabelText('Order'), 'rank');
    await waitFor(() => expect(queries.at(-1)).toContain('sort=rank'));
  });
});

describe('Reset to Round 1 (testing only)', () => {
  it('has its own link in the menu where the server allows it, and is no longer on Turn control', async () => {
    signedIn();
    server.use(
      http.get(url('/api/simulation/allowed'), () => HttpResponse.json({ allowed: true, reset: true })),
      http.get(url('/api/engine/turn'), () => HttpResponse.json(turnData({ resetAllowed: true }))),
    );
    await renderApp('/turn-control');
    expect(await screen.findByRole('heading', { name: 'Round 16 · Turn 1' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Reset to Round 1' })).toBeNull();
    const simulation = await screen.findByRole('link', { name: 'Season simulation' });
    const link = screen.getByRole('link', { name: 'Reset to Round 1' });
    expect(link.getAttribute('href')).toMatch(/\/reset$/);
    expect(simulation.compareDocumentPosition(link) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('says so where the server does not allow the reset', async () => {
    signedIn();
    server.use(http.get(url('/api/engine/turn'), () => HttpResponse.json(turnData())));
    await renderApp('/reset');
    expect(await screen.findByText('The reset is not available here.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Reset to Round 1' })).toBeNull();
  });

  it('offers no Reset during a simulation', async () => {
    signedIn();
    server.use(http.get(url('/api/engine/turn'), () => HttpResponse.json(turnData({ resetAllowed: true, simulation: { round: 'Round 1', turn: 1 } }))));
    await renderApp('/reset');
    expect(await screen.findByText(/can't be reset during a simulation/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Reset to Round 1' })).toBeNull();
  });

  it('resets the game to Round 1 only after RESET is typed (testing only)', async () => {
    signedIn();
    const bodies: unknown[] = [];
    server.use(
      http.get(url('/api/engine/turn'), () => HttpResponse.json(turnData({ resetAllowed: true }))),
      http.post(url('/api/engine/reset'), async ({ request }) => {
        bodies.push(await request.json());
        return HttpResponse.json(job({ id: 52, type: 'reset-season' }), { status: 202 });
      }),
      http.get(url('/api/jobs/52'), () =>
        HttpResponse.json(job({ id: 52, type: 'reset-season', status: 'SUCCEEDED', progress: 100, message: 'Back to Round 1, Turn 1, Trades open. 12 price(s) back to their initial value; 0 team(s) deleted.' })),
      ),
    );
    await renderApp('/reset');
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Reset to Round 1' }));
    const dialog = await screen.findByRole('dialog', { name: 'Reset the game to Round 1?' });
    const confirm = within(dialog).getByRole('button', { name: 'Reset to Round 1' }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    await user.type(within(dialog).getByLabelText(/Type RESET to confirm/), 'reset');
    expect(confirm.disabled).toBe(true);
    await user.clear(within(dialog).getByLabelText(/Type RESET to confirm/));
    await user.type(within(dialog).getByLabelText(/Type RESET to confirm/), 'RESET');
    expect((within(dialog).getByRole('radio', { name: 'Keep teams and players' }) as HTMLInputElement).checked).toBe(true);
    await user.click(within(dialog).getByRole('radio', { name: 'Empty every team (full budget)' }));
    await user.click(confirm);

    await waitFor(() => expect(bodies).toEqual([{ confirm: 'RESET', teams: 'empty' }]));
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('Back to Round 1, Turn 1, Trades open.'));
  });
});
