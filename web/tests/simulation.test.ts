// The Season simulation page (testing only) and its Testing nav link.
import { screen, waitFor, within } from '@testing-library/vue';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import type { Job, SimReport, SimulationState } from '@/api/types';
import { server } from './setup';
import { renderApp, signedIn, url } from './helpers';

const report: SimReport = {
  rounds: [
    { round: 1, turns: 2, teamsSaved: 24, trades: 0, swaps: 31, refusedMoves: 2, refusedSaves: 0, overClubLimit: 0, checks: 'OK', leader: 'Iron Owls 210.5, Red Comets 201.0' },
    { round: 2, turns: 2, teamsSaved: 22, trades: 57, swaps: 18, refusedMoves: 0, refusedSaves: 0, overClubLimit: 1, checks: 'Turn 2: 1 team score(s) differ', leader: 'Red Comets 190.0' },
  ],
  endedAt: { round: 18, turn: 2, status: 'SUBS_OPEN' },
  unpriced: ['013579 SIMA, ALIOU'],
  departedAdded: ['013579'],
  warnings: ['Round 18 Turn 2: something to look at.'],
  users: ['admin@example.com', 'sim01@example.com', 'sim02@example.com', 'sim10@example.com'],
  passwordFile: 'C:\\Temp\\f27-sim-password.txt',
  seed: 27,
  manual: ['Bausada1'],
};

const job = (over: Partial<Job> = {}): Job => ({
  id: 77,
  type: 'season-sim',
  status: 'SUCCEEDED',
  progress: 100,
  message: 'Done.',
  result: report as unknown as Record<string, unknown>,
  error: null,
  startedAt: '2026-12-18T14:02:00.000Z',
  finishedAt: '2026-12-18T14:05:00.000Z',
  createdAt: '2026-12-18T14:02:00.000Z',
  ...over,
});

const state = (lastJob: Job | null = null, paused: SimulationState['paused'] = null): SimulationState => ({ paused, state: { round: 18, turn: 2, status: 'SUBS_OPEN', teams: 24 }, myTeams: [{ id: 3, name: 'Bausada1' }, { id: 4, name: 'Iron Owls' }], lastJob });

function page(opts: { allowed?: boolean; lastJob?: Job | null; paused?: SimulationState['paused'] } = {}) {
  signedIn();
  server.use(
    http.get(url('/api/simulation/allowed'), () => HttpResponse.json({ allowed: opts.allowed ?? true })),
    http.get(url('/api/simulation'), () => HttpResponse.json(state(opts.lastJob ?? null, opts.paused ?? null))),
  );
}

describe('Season simulation', () => {
  it('shows the Testing link only when the API allows it', async () => {
    page({ allowed: false });
    const first = await renderApp('/');
    await screen.findByRole('link', { name: /Dashboard/ });
    expect(screen.queryByRole('link', { name: /Season simulation/ })).toBeNull();
    first.unmount();

    page({ allowed: true });
    await renderApp('/');
    const link = await screen.findByRole('link', { name: /Season simulation/ });
    expect(link.getAttribute('href')).toContain('/simulation');
  });

  it('opens the confirmation on Run simulation, and Cancel sends nothing', async () => {
    page();
    let posted = 0;
    server.use(http.post(url('/api/simulation/run'), () => ((posted += 1), HttpResponse.json(job({ status: 'RUNNING' }), { status: 202 }))));
    const user = userEvent.setup();
    await renderApp('/simulation');
    expect(await screen.findByText(/Round 18 · Turn 2 · Substitutions open · 24 teams/)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Run simulation' }));
    const dialog = await screen.findByRole('dialog', { name: 'Run the season simulation?' });
    expect(within(dialog).getByText(/empties every team \(24 now\)/)).toBeTruthy();
    expect(within(dialog).getByText(/takes no backup: to keep today's data, back it up first/)).toBeTruthy();
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(posted).toBe(0);
  });

  it('starts the job on confirm and shows its progress with the button disabled', async () => {
    page();
    server.use(
      http.post(url('/api/simulation/run'), () => HttpResponse.json(job({ status: 'RUNNING', progress: 40, message: 'Round 7 Turn 2 completed.' }), { status: 202 })),
      http.get(url('/api/jobs/77'), () => HttpResponse.json(job({ status: 'RUNNING', progress: 40, message: 'Round 7 Turn 2 completed.' }))),
    );
    const user = userEvent.setup();
    await renderApp('/simulation');
    await user.click(await screen.findByRole('button', { name: 'Run simulation' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Run simulation' }));
    expect(await screen.findByText('Round 7 Turn 2 completed.')).toBeTruthy();
    await waitFor(() => expect((screen.getByRole('button', { name: 'Run simulation' }) as HTMLButtonElement).disabled).toBe(true));
  });

  it('sends the teams the admin plays: all ticked at first, one unticked here', async () => {
    page();
    let body: unknown;
    server.use(
      http.post(url('/api/simulation/run'), async ({ request }) => {
        body = await request.json();
        return HttpResponse.json(job({ status: 'RUNNING' }), { status: 202 });
      }),
      http.get(url('/api/jobs/77'), () => HttpResponse.json(job({ status: 'RUNNING' }))),
    );
    const user = userEvent.setup();
    await renderApp('/simulation');
    const group = await screen.findByRole('group', { name: 'Teams I play myself' });
    const boxes = within(group).getAllByRole('checkbox') as HTMLInputElement[];
    expect(boxes.map((b) => b.checked)).toEqual([true, true]);
    await user.click(within(group).getByRole('checkbox', { name: 'Iron Owls' }));
    await user.click(screen.getByRole('button', { name: 'Run simulation' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/You play Bausada1 yourself/)).toBeTruthy();
    await user.click(within(dialog).getByRole('button', { name: 'Run simulation' }));
    await waitFor(() => expect(body).toEqual({ manualTeamIds: [3], pauses: false, restart: false }));
  });

  it('shows the last run: the report table, the sign-in line, warnings and players without a price', async () => {
    page({ lastJob: job() });
    await renderApp('/simulation');
    const table = await screen.findByRole('table', { name: /Last run/ });
    const headers = within(table).getAllByRole('columnheader').map((h) => h.textContent?.trim());
    expect(headers).toEqual(['Round', 'Turns', 'Trades', 'Swaps', 'Refused', 'Checks', 'Leader']);
    const rows = within(table).getAllByRole('row');
    expect(rows).toHaveLength(3);
    expect(within(rows[2]!).getByText('Turn 2: 1 team score(s) differ')).toBeTruthy();
    expect(screen.getByText(/sim01@example.com … sim10@example.com/)).toBeTruthy();
    expect(screen.getByText(/C:\\Temp\\f27-sim-password.txt/)).toBeTruthy();
    expect(screen.getByText('Round 18 Turn 2: something to look at.')).toBeTruthy();
    expect(screen.getByText(/013579 SIMA, ALIOU/)).toBeTruthy();
    expect(screen.getByText(/Left to their owner: Bausada1/)).toBeTruthy();
  });

  it('resumes the progress of a run that is still going', async () => {
    page({ lastJob: job({ status: 'RUNNING', progress: 20, message: 'Round 3 Turn 1 completed.', result: null }) });
    server.use(http.get(url('/api/jobs/77'), () => HttpResponse.json(job({ status: 'RUNNING', progress: 20, message: 'Round 3 Turn 1 completed.', result: null }))));
    await renderApp('/simulation');
    expect(await screen.findByText('Round 3 Turn 1 completed.')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Run simulation' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('shows a 409 in the dialog', async () => {
    page();
    server.use(http.post(url('/api/simulation/run'), () => HttpResponse.json({ error: 'Season simulation (testing) is already running. Wait for it to finish.' }, { status: 409 })));
    const user = userEvent.setup();
    await renderApp('/simulation');
    await user.click(await screen.findByRole('button', { name: 'Run simulation' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Run simulation' }));
    expect(await within(dialog).findByRole('alert')).toHaveProperty('textContent', expect.stringContaining('already running'));
  });

  it('says so where the simulation is not available', async () => {
    signedIn();
    server.use(
      http.get(url('/api/simulation/allowed'), () => HttpResponse.json({ allowed: false })),
      http.get(url('/api/simulation'), () => HttpResponse.json({ error: 'The season simulation is not available here.' }, { status: 404 })),
    );
    await renderApp('/simulation');
    expect(await screen.findByText(/not available here/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Run simulation' })).toBeNull();
  });

  describe('a run with pauses', () => {
    const paused: NonNullable<SimulationState['paused']> = { round: 1, turn: 2, status: 'SUBS_OPEN', manual: ['Bausada1'] };
    const running = job({ status: 'RUNNING', progress: 20, message: 'Round 1 Turn 2: locking the teams…', result: null });

    it('goes straight through unless the admin asks for the stops', async () => {
      page();
      let body: unknown;
      server.use(
        http.post(url('/api/simulation/run'), async ({ request }) => {
          body = await request.json();
          return HttpResponse.json(running, { status: 202 });
        }),
        http.get(url('/api/jobs/77'), () => HttpResponse.json(running)),
      );
      const user = userEvent.setup();
      await renderApp('/simulation');
      const box = (await screen.findByRole('checkbox', { name: /Stop at every game mode/ })) as HTMLInputElement;
      expect(box.checked).toBe(false);
      expect(screen.queryByRole('button', { name: 'Continue' })).toBeNull();
      expect(screen.queryByRole('button', { name: 'End simulation' })).toBeNull();
      await user.click(box);
      await user.click(screen.getByRole('button', { name: 'Run simulation' }));
      const dialog = await screen.findByRole('dialog');
      expect(within(dialog).getByText(/stops at every game mode until you continue/)).toBeTruthy();
      await user.click(within(dialog).getByRole('button', { name: 'Run simulation' }));
      await waitFor(() => expect(body).toEqual({ manualTeamIds: [3, 4], pauses: true, restart: false }));
    });

    it('shows where it waits, and Continue starts the next step', async () => {
      page({ paused, lastJob: job({ result: { ...report, paused: true } as unknown as Record<string, unknown> }) });
      let posted = 0;
      server.use(
        http.post(url('/api/simulation/continue'), () => ((posted += 1), HttpResponse.json(running, { status: 202 }))),
        http.get(url('/api/jobs/77'), () => HttpResponse.json(running)),
      );
      const user = userEvent.setup();
      await renderApp('/simulation');
      expect(await screen.findByRole('heading', { name: 'Paused at Round 1 Turn 2 · Substitutions open' })).toBeTruthy();
      expect(screen.getByText(/Save Bausada1 in the app, then continue/)).toBeTruthy();
      expect(screen.getByText(/every other team make its (trades and )?swaps, then locks all teams/)).toBeTruthy();
      expect(screen.getByRole('table', { name: /The run so far/ })).toBeTruthy();
      await user.click(screen.getByRole('button', { name: 'Continue' }));
      expect(await screen.findByText('Round 1 Turn 2: locking the teams…')).toBeTruthy();
      expect(posted).toBe(1);
      expect(screen.queryByRole('button', { name: 'Continue' })).toBeNull();
    });

    it.each([
      ['GAME_LOCKED', 'Live games', /Teams are locked.*Continue ends the games and shows Check results/],
      ['CHECK_LIVE_SCORES', 'Check results', /Teams are locked\. Continue evaluates players and teams, updates the rankings and opens the next mode/],
    ] as const)('says in %s that teams are locked and what Continue does', async (status, label, text) => {
      page({ paused: { ...paused, status } });
      const user = userEvent.setup();
      await renderApp('/simulation');
      expect(await screen.findByRole('heading', { name: `Paused at Round 1 Turn 2 · ${label}` })).toBeTruthy();
      expect(screen.getByText(text)).toBeTruthy();
      expect(screen.getByText(/waits here as long as you like/)).toBeTruthy();
      expect(screen.queryByText(/Save Bausada1/)).toBeNull();
      expect((screen.getByRole('button', { name: 'Continue' }) as HTMLButtonElement).disabled).toBe(false);
      await user.click(screen.getByRole('button', { name: 'End simulation' }));
      expect(within(await screen.findByRole('dialog')).getByText(/The Turn stays locked/)).toBeTruthy();
    });

    it('says so when the last step did not finish or the Turn was completed elsewhere', async () => {
      page({ paused: { ...paused, status: null } });
      await renderApp('/simulation');
      expect(await screen.findByRole('heading', { name: 'Paused at Round 1 Turn 2' })).toBeTruthy();
      expect(screen.getByText(/Continue picks the run up from where the game is/)).toBeTruthy();
    });

    it('shows why it could not continue', async () => {
      page({ paused });
      server.use(http.post(url('/api/simulation/continue'), () => HttpResponse.json({ error: 'No simulation is paused.' }, { status: 409 })));
      const user = userEvent.setup();
      await renderApp('/simulation');
      await user.click(await screen.findByRole('button', { name: 'Continue' }));
      expect((await screen.findByRole('alert')).textContent).toContain('No simulation is paused.');
    });

    it('ends only after a confirmation', async () => {
      page({ paused });
      let posted = 0;
      const ending = job({ status: 'RUNNING', progress: 50, message: 'Putting the original times, clubs and coaches back…', result: null });
      server.use(
        http.post(url('/api/simulation/end'), () => ((posted += 1), HttpResponse.json(ending, { status: 202 }))),
        http.get(url('/api/jobs/77'), () => HttpResponse.json(ending)),
      );
      const user = userEvent.setup();
      await renderApp('/simulation');
      await user.click(await screen.findByRole('button', { name: 'End simulation' }));
      const dialog = await screen.findByRole('dialog', { name: 'End the simulation here?' });
      expect(within(dialog).getByText(/ends the simulation at Round 1 Turn 2/)).toBeTruthy();
      expect(posted).toBe(0);
      await user.click(within(dialog).getByRole('button', { name: 'End simulation' }));
      expect(await screen.findByText(/Putting the original times/)).toBeTruthy();
      expect(posted).toBe(1);
    });

    it('starts again from Round 1 only on purpose', async () => {
      page({ paused });
      let body: unknown;
      server.use(
        http.post(url('/api/simulation/run'), async ({ request }) => {
          body = await request.json();
          return HttpResponse.json(running, { status: 202 });
        }),
        http.get(url('/api/jobs/77'), () => HttpResponse.json(running)),
      );
      const user = userEvent.setup();
      await renderApp('/simulation');
      await user.click(await screen.findByRole('button', { name: 'Start again from Round 1' }));
      const dialog = await screen.findByRole('dialog', { name: 'Start again from Round 1?' });
      expect(within(dialog).getByText(/throws away the simulation paused at Round 1 Turn 2/)).toBeTruthy();
      await user.click(within(dialog).getByRole('button', { name: 'Start again from Round 1' }));
      await waitFor(() => expect(body).toMatchObject({ restart: true, pauses: false }));
    });
  });
});
