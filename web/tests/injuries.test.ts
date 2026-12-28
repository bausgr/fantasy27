// Phase 7 admin Injuries page: the state and the report, Run now, matching an unmatched row, handing a player back,
// saving the switch and interval; and the "Set by hand" tag on Game players.
import { screen, waitFor, within } from '@testing-library/vue';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import type { GamePlayer, InjuriesResponse, InjuryPlayer, InjuryRow, Job } from '@/api/types';
import { server } from './setup';
import { renderApp, signedIn, url } from './helpers';

const page = <T>(items: T[]) => ({ items, total: items.length, page: 1, pageSize: 100, pages: 1 });

const vesely: InjuryPlayer = {
  id: 3,
  code: 'P3',
  name: 'VESELY, JAN',
  teamCode: 'BAR',
  position: 'C',
  availabilityStatus: 'GAME_TIME',
  availability: 'Game-time decision',
  source: 'SCRAPER',
};
const punter: InjuryPlayer = { ...vesely, id: 4, code: 'P4', name: 'PUNTER, KEVIN', availabilityStatus: 'OUT', availability: 'Out', source: 'ADMIN' };

const row = (over: Partial<InjuryRow>): InjuryRow => ({
  id: 1,
  teamName: 'Barça',
  teamCode: 'BAR',
  positionText: 'C',
  playerName: 'J. Vesely',
  status: 'GAME_TIME',
  statusText: 'Game-time',
  roundText: 'Round 18',
  comments: 'Ankle (test)',
  scrapedAt: '2026-12-17T10:00:00.000Z',
  player: vesely,
  ...over,
});

const state = (over: Partial<InjuriesResponse> = {}): InjuriesResponse => ({
  settings: {
    seasonCode: 'E2026',
    injuryScraperEnabled: true,
    injuryScraperMinutes: 60,
    injuryLastRunAt: '2026-12-17T10:00:00.000Z',
    injuryError: null,
    injurySourceUpdatedAt: '2026-12-17T06:26:59.000Z',
  },
  rows: [row({}), row({ id: 2, teamName: 'Olympiacos', teamCode: 'OLY', playerName: 'Aleksandr Vezenkov', status: 'OUT', player: null })],
  manual: [punter],
  ...over,
});

const job = (over: Partial<Job> = {}): Job => ({
  id: 70,
  type: 'injury-run',
  status: 'RUNNING',
  progress: 10,
  message: 'Fetching the injury report…',
  result: null,
  error: null,
  startedAt: '2026-12-17T10:00:00.000Z',
  finishedAt: null,
  createdAt: '2026-12-17T10:00:00.000Z',
  ...over,
});

const gamePlayer = (id: number, name: string, over: Partial<GamePlayer> = {}): GamePlayer => ({
  id,
  seasonCode: 'E2026',
  playerCode: `P${id}`,
  teamCode: 'OLY',
  name,
  teamName: 'Olympiacos',
  position: 'F',
  initialValue: 10,
  price: 10,
  active: true,
  availabilityStatus: 'READY',
  availabilityUpdatedAt: null,
  availabilitySource: 'SCRAPER',
  availability: { value: 100, label: 'Ready' },
  locked: false,
  addedRoundId: null,
  addedRound: null,
  ...over,
});

describe('Injuries page', () => {
  it('shows the state, the report with matched and unmatched rows, and the players set by hand', async () => {
    signedIn();
    server.use(http.get(url('/api/injuries'), () => HttpResponse.json(state())));
    await renderApp('/injuries');

    const report = await screen.findByRole('region', { name: 'Latest report' });
    expect(within(report).getByRole('link', { name: 'VESELY, JAN' })).toBeTruthy();
    // The unmatched row offers a select of its club's players.
    expect(within(report).getByLabelText('Match Aleksandr Vezenkov to')).toBeTruthy();
    expect(screen.getByText('2 · 1')).toBeTruthy();
    expect((screen.getByRole('checkbox', { name: /Run automatically/ }) as HTMLInputElement).checked).toBe(true);
    const manual = screen.getByRole('region', { name: 'Set by hand' });
    expect(within(manual).getByRole('button', { name: 'Hand PUNTER, KEVIN back to the injury report' })).toBeTruthy();

    // Unmatched only.
    await userEvent.setup().click(screen.getByRole('checkbox', { name: 'Unmatched only' }));
    expect(within(report).queryByRole('link', { name: 'VESELY, JAN' })).toBeNull();
    expect(within(report).getByText('Aleksandr Vezenkov')).toBeTruthy();
  });

  it('shows the last error', async () => {
    signedIn();
    const failed = state();
    failed.settings!.injuryError = 'The report looks broken (3 clubs, 0 rows): nothing changed.';
    server.use(http.get(url('/api/injuries'), () => HttpResponse.json(failed)));
    await renderApp('/injuries');
    expect((await screen.findByRole('alert')).textContent).toContain('The report looks broken');
  });

  it('runs the report now and reports the result', async () => {
    signedIn();
    let runs = 0;
    server.use(
      http.get(url('/api/injuries'), () => HttpResponse.json(state())),
      http.post(url('/api/injuries/run'), () => {
        runs++;
        return HttpResponse.json(job(), { status: 202 });
      }),
      http.get(url('/api/jobs/70'), () =>
        HttpResponse.json(job({ status: 'SUCCEEDED', progress: 100, result: { rows: 108, unmatched: 15, changed: 7 } })),
      ),
    );
    await renderApp('/injuries');
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Run now' }));
    await waitFor(() => expect(runs).toBe(1));
    await waitFor(() =>
      expect(screen.getByRole('status').textContent).toContain('Injury report updated: 108 rows, 15 unmatched, 7 players changed.'),
    );
  });

  it('matches an unmatched row to a player of its club', async () => {
    signedIn();
    const sent: unknown[] = [];
    let teamQuery: string | null = null;
    server.use(
      http.get(url('/api/injuries'), () => HttpResponse.json(state())),
      http.get(url('/api/game-players'), ({ request }) => {
        teamQuery = new URL(request.url).searchParams.get('team');
        return HttpResponse.json(page([gamePlayer(21, 'VEZENKOV, SASHA'), gamePlayer(22, 'FOURNIER, EVAN')]));
      }),
      http.post(url('/api/injuries/rows/2/match'), async ({ request }) => {
        sent.push(await request.json());
        return HttpResponse.json(row({ id: 2, playerName: 'Aleksandr Vezenkov', player: { ...vesely, id: 21, name: 'VEZENKOV, SASHA' } }));
      }),
    );
    await renderApp('/injuries');
    const user = userEvent.setup();
    const select = await screen.findByLabelText<HTMLSelectElement>('Match Aleksandr Vezenkov to');
    // The box says what to do before anything is chosen (it was blank).
    expect(select.selectedOptions[0]?.text).toMatch(/^Choose a .+ player…$/);
    await user.click(select);
    await screen.findByRole('option', { name: 'VEZENKOV, SASHA' });
    expect(teamQuery).toBe('OLY');
    await user.selectOptions(select, 'VEZENKOV, SASHA');
    await user.click(screen.getByRole('button', { name: 'Match' }));
    await waitFor(() => expect(sent).toEqual([{ playerId: 21 }]));
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('Aleksandr Vezenkov matched to VEZENKOV, SASHA.'));
  });

  it('shows one team of the report, also with Unmatched only', async () => {
    signedIn();
    const rows = [...state().rows, row({ id: 5, teamName: 'Olympiacos', teamCode: 'OLY', playerName: 'Jean Montero' })];
    server.use(http.get(url('/api/injuries'), () => HttpResponse.json(state({ rows }))));
    await renderApp('/injuries');
    const user = userEvent.setup();
    const report = await screen.findByRole('region', { name: 'Latest report' });
    const team = within(report).getByLabelText<HTMLSelectElement>('Team');
    const options = () => [...team.options].map((o) => o.text);
    expect(options()).toEqual(['All teams (3)', 'Barça (1)', 'Olympiacos (2)']);

    await user.selectOptions(team, 'Olympiacos (2)');
    expect(within(report).queryByText('J. Vesely')).toBeNull();
    expect(within(report).getByText('Jean Montero')).toBeTruthy();
    expect(within(report).getByText('Aleksandr Vezenkov')).toBeTruthy();

    // Both filters: the numbers follow Unmatched only, and a team with nothing left can still be chosen.
    await user.click(within(report).getByRole('checkbox', { name: 'Unmatched only' }));
    expect(options()).toEqual(['All teams (1)', 'Barça (0)', 'Olympiacos (1)']);
    expect(within(report).queryByText('Jean Montero')).toBeNull();
    expect(within(report).getByText('Aleksandr Vezenkov')).toBeTruthy();
    await user.selectOptions(team, 'Barça (0)');
    expect(within(report).getByText('Every row of this team is matched.')).toBeTruthy();
  });

  it('shows one status of the report, also within a team', async () => {
    signedIn();
    const rows = [...state().rows, row({ id: 5, teamName: 'Olympiacos', teamCode: 'OLY', playerName: 'Jean Montero' })];
    server.use(http.get(url('/api/injuries'), () => HttpResponse.json(state({ rows }))));
    await renderApp('/injuries');
    const user = userEvent.setup();
    const report = await screen.findByRole('region', { name: 'Latest report' });
    const team = within(report).getByLabelText<HTMLSelectElement>('Team');
    const status = within(report).getByLabelText<HTMLSelectElement>('Status');
    const options = (select: HTMLSelectElement) => [...select.options].map((o) => o.text);
    // Only the statuses of the report, the worst first.
    expect(options(status)).toEqual(['All statuses (3)', 'Out (1)', 'Game-time decision (2)']);

    await user.selectOptions(status, 'Game-time decision (2)');
    expect(within(report).getByText('J. Vesely')).toBeTruthy();
    expect(within(report).getByText('Jean Montero')).toBeTruthy();
    expect(within(report).queryByText('Aleksandr Vezenkov')).toBeNull();

    // Each list's numbers follow the other filter.
    expect(options(team)).toEqual(['All teams (2)', 'Barça (1)', 'Olympiacos (1)']);
    await user.selectOptions(team, 'Barça (1)');
    expect(options(status)).toEqual(['All statuses (1)', 'Out (0)', 'Game-time decision (1)']);
    expect(within(report).queryByText('Jean Montero')).toBeNull();
    await user.selectOptions(status, 'Out (0)');
    expect(within(report).getByText('No player fits these filters.')).toBeTruthy();
  });

  it.each([
    { name: 'keeps the chosen team and status after a run', after: { teamName: 'Olympiacos', status: 'OUT' }, team: 'Olympiacos (1)', status: 'Out (1)' },
    {
      name: 'goes back to all when a run no longer has the chosen team and status',
      after: { teamName: 'Panathinaikos', status: 'DOUBTFUL' },
      team: 'All teams (1)',
      status: 'All statuses (1)',
    },
  ] as const)('$name', async ({ after, team: teamAfter, status: statusAfter }) => {
    signedIn();
    let ran = false;
    server.use(
      http.get(url('/api/injuries'), () =>
        HttpResponse.json(ran ? state({ rows: [row({ id: 9, ...after, playerName: 'New Row' })] }) : state()),
      ),
      http.post(url('/api/injuries/run'), () => {
        ran = true;
        return HttpResponse.json(job(), { status: 202 });
      }),
      http.get(url('/api/jobs/70'), () => HttpResponse.json(job({ status: 'SUCCEEDED', progress: 100, result: { rows: 1, unmatched: 0, changed: 0 } }))),
    );
    await renderApp('/injuries');
    const user = userEvent.setup();
    const team = await screen.findByLabelText<HTMLSelectElement>('Team');
    const status = screen.getByLabelText<HTMLSelectElement>('Status');
    await user.selectOptions(team, 'Olympiacos (1)');
    await user.selectOptions(status, 'Out (1)');
    await user.click(screen.getByRole('button', { name: 'Run now' }));
    expect(await screen.findByText('New Row')).toBeTruthy();
    await waitFor(() => expect(team.selectedOptions[0]?.text).toBe(teamAfter));
    expect(status.selectedOptions[0]?.text).toBe(statusAfter);
  });

  it('hands a player back to the report', async () => {
    signedIn();
    let handedBack = 0;
    server.use(
      http.get(url('/api/injuries'), () => HttpResponse.json(handedBack ? state({ manual: [] }) : state())),
      http.post(url('/api/injuries/players/4/hand-back'), () => {
        handedBack++;
        return HttpResponse.json({ ...punter, source: 'SCRAPER', availabilityStatus: 'READY', availability: 'Ready' });
      }),
    );
    await renderApp('/injuries');
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Hand PUNTER, KEVIN back to the injury report' }));
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('PUNTER, KEVIN is back with the injury report (Ready).'));
    expect(await screen.findByText('No player is set by hand.')).toBeTruthy();
  });

  it('saves the switch and the interval, and shows a field error', async () => {
    signedIn();
    const patches: unknown[] = [];
    server.use(
      http.get(url('/api/injuries'), () => HttpResponse.json(state())),
      http.patch(url('/api/game-settings'), async ({ request }) => {
        const body = (await request.json()) as Record<string, unknown>;
        patches.push(body);
        if (body['injuryScraperMinutes'] === 2) {
          return HttpResponse.json({ error: 'Please check the form.', fields: { injuryScraperMinutes: ['Too small: expected number to be >=5'] } }, { status: 400 });
        }
        return HttpResponse.json({});
      }),
    );
    await renderApp('/injuries');
    const user = userEvent.setup();
    const minutes = await screen.findByLabelText('Every (minutes)');
    await user.click(screen.getByRole('checkbox', { name: /Run automatically/ }));
    await user.clear(minutes);
    await user.type(minutes, '2');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(patches).toHaveLength(1));
    expect(patches).toEqual([{ injuryScraperEnabled: false, injuryScraperMinutes: 2 }]);
    expect(await screen.findByText('Too small: expected number to be >=5')).toBeTruthy();
    expect(patches).toEqual([{ injuryScraperEnabled: false, injuryScraperMinutes: 2 }]);
    await user.clear(minutes);
    await user.type(minutes, '30');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('Injury report settings saved.'));
    expect(patches[1]).toEqual({ injuryScraperEnabled: false, injuryScraperMinutes: 30 });
  });
});

describe('Game players: popularity', () => {
  it('says when it was last counted, and Refresh now counts it', async () => {
    signedIn();
    let posts = 0;
    server.use(
      http.get(url('/api/game-players'), () => HttpResponse.json(page([]))),
      http.get(url('/api/game-players/popularity'), () => HttpResponse.json({ updatedAt: null })),
      http.post(url('/api/game-players/popularity'), () => (++posts === 1 ? HttpResponse.json({ updatedAt: '2026-12-28T21:15:00.000Z', changed: 12 }) : HttpResponse.json({ error: 'The popularity is being counted right now.' }, { status: 409 }))),
    );
    await renderApp('/game-players');
    expect(await screen.findByText(/not counted yet/)).toBeTruthy();
    const button = screen.getByRole('button', { name: 'Refresh now' });
    await userEvent.click(button);
    expect(await screen.findByText('Popularity refreshed: 12 players changed.')).toBeTruthy();
    expect(screen.getByText(/updated .*2026/)).toBeTruthy();
    await userEvent.click(button);
    expect(await screen.findByText('The popularity is being counted right now.')).toBeTruthy();
  });
});

describe('Game players: availability source', () => {
  it('tags a status set by hand', async () => {
    signedIn();
    server.use(
      http.get(url('/api/game-players'), () =>
        HttpResponse.json(page([gamePlayer(31, 'PUNTER, KEVIN', { availabilityStatus: 'OUT', availabilitySource: 'ADMIN' }), gamePlayer(32, 'FOURNIER, EVAN')])),
      ),
      http.get(url('/api/teams'), () => HttpResponse.json(page([]))),
    );
    await renderApp('/game-players');
    const row = (await screen.findByRole('link', { name: 'PUNTER, KEVIN' })).closest('tr')!;
    expect(within(row).getByText('Set by hand')).toBeTruthy();
    const other = screen.getByRole('link', { name: 'FOURNIER, EVAN' }).closest('tr')!;
    expect(within(other).queryByText('Set by hand')).toBeNull();
  });
});
