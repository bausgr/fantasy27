// The Season simulation page (testing only) and its Testing nav link.
import { screen, waitFor, within } from '@testing-library/vue';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import type { Job, SimReport, SimStep, SimulationState } from '@/api/types';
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
    const paused: NonNullable<SimulationState['paused']> = { round: 1, turn: 2, status: 'SUBS_OPEN', manual: ['Bausada1'], canAddUsers: false, minutes: 3, steps: [] };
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

    const takeContinue = () => {
      const bodies: unknown[] = [];
      server.use(
        http.post(url('/api/simulation/continue'), async ({ request }) => {
          bodies.push(await request.json());
          return HttpResponse.json(running, { status: 202 });
        }),
        http.get(url('/api/jobs/77'), () => HttpResponse.json(running)),
      );
      return bodies;
    };

    describe('time for teams', () => {
      const field = () => screen.findByRole('spinbutton', { name: 'Time for teams (minutes)' }) as Promise<HTMLInputElement>;

      it('is the first choice, 3 minutes, and Continue sends the number typed', async () => {
        page({ paused });
        const bodies = takeContinue();
        const user = userEvent.setup();
        await renderApp('/simulation');
        const input = await field();
        expect(input.value).toBe('3');
        expect((screen.getByRole('radio', { name: 'Over a time for teams' }) as HTMLInputElement).checked).toBe(true);
        expect(screen.queryByRole('spinbutton', { name: 'Teams saving at once' })).toBeNull();
        await user.clear(input);
        await user.type(input, '5');
        await user.click(screen.getByRole('button', { name: 'Continue' }));
        await waitFor(() => expect(bodies).toEqual([{ minutes: 5 }]));
      });

      it('starts with the minutes of the last time', async () => {
        page({ paused: { ...paused, minutes: 10 } });
        await renderApp('/simulation');
        expect((await field()).value).toBe('10');
      });

      it('shows what is wrong with the number at the field', async () => {
        page({ paused });
        const text = 'Enter a whole number from 1 to 30.';
        server.use(http.post(url('/api/simulation/continue'), () => HttpResponse.json({ error: 'Check the highlighted fields.', fields: { minutes: [text] } }, { status: 400 })));
        const user = userEvent.setup();
        await renderApp('/simulation');
        await user.clear(await field());
        await user.click(screen.getByRole('button', { name: 'Continue' }));
        const message = await screen.findByText(text);
        expect((await field()).getAttribute('aria-describedby')).toBe(message.id);
      });

      const period = {
        minutes: 3,
        opens: { count: 3344, typical: 40, slowest: 900, failed: 0 },
        changes: { count: 21000, typical: 15, slowest: 700, failed: 0 },
        saves: { count: 3300, typical: 120, slowest: 1500, failed: 0 },
        failedAgain: 0,
        busiest: 41,
        over: 0,
      };
      const row = async (over: Partial<typeof period> = {}) => {
        page({ paused: { ...paused, steps: [{ kind: 'LIVE', round: 6, turn: 1, teams: 3346, total: 240000, moves: 239000, decisions: 59000, period: { ...period, ...over }, movedTeams: 3344, lock: 400 }] } });
        await renderApp('/simulation');
        return within(within(await screen.findByRole('table', { name: /Time per step/ })).getAllByRole('row')[1]!);
      };

      it('lists the waits of a step, done in time', async () => {
        const r = await row();
        for (const text of [
          '3300 saves, at most 41 in one second',
          'saving: typically 0.12 s, slowest 1.5 s',
          'opening a team: typically 0.04 s, slowest 0.90 s',
          '21000 changes: typically 0.01 s, slowest 0.70 s',
          'none failed',
          'all done in time',
        ]) {
          expect(r.getByText(text)).toBeTruthy();
        }
      });

      it('says what failed and how long the lock waited', async () => {
        const r = await row({ saves: { ...period.saves, failed: 12 }, failedAgain: 1, over: 8200 });
        expect(r.getByText('failed: 0 openings, 0 changes, 12 saves (1 again on the second try)')).toBeTruthy();
        expect(r.getByText('not in time: the lock waited 8.2 s')).toBeTruthy();
      });
    });

    describe('Redis in the times table', () => {
      const row = async (redis?: { commands: number; timedOut: number; failed: number }) => {
        page({ paused: { ...paused, steps: [{ kind: 'CHECK', round: 7, turn: 1, teams: 3346, total: 130, redis }] } });
        await renderApp('/simulation');
        return within(within(await screen.findByRole('table', { name: /Time per step/ })).getAllByRole('row')[1]!);
      };

      it('says how many commands were sent, and that all were answered', async () => {
        const r = await row({ commands: 40211, timedOut: 0, failed: 0 });
        expect(r.getByText(/40211 commands/)).toBeTruthy();
        expect(r.getByText('all answered')).toBeTruthy();
      });

      it('says how many got no answer in time or failed', async () => {
        const r = await row({ commands: 40211, timedOut: 37, failed: 2 });
        expect(r.getByText('37 not answered in time, 2 failed')).toBeTruthy();
        expect(r.queryByText('all answered')).toBeNull();
      });

      it('shows a dash for a step without Redis', async () => {
        const r = await row();
        expect(r.getAllByRole('cell').at(-1)!.textContent?.trim()).toBe('—');
      });
    });

    describe('teams saving at once', () => {
      const chooseBurst = async (user: ReturnType<typeof userEvent.setup>) => user.click(await screen.findByRole('radio', { name: 'At the same moment' }));

      it('is 1 at first, and Continue sends the number typed', async () => {
        page({ paused });
        const bodies = takeContinue();
        const user = userEvent.setup();
        await renderApp('/simulation');
        await chooseBurst(user);
        const field = (await screen.findByRole('spinbutton', { name: 'Teams saving at once' })) as HTMLInputElement;
        expect(field.value).toBe('1');
        await user.clear(field);
        await user.type(field, '50');
        await user.click(screen.getByRole('button', { name: 'Continue' }));
        await waitFor(() => expect(bodies).toEqual([{ atOnce: 50 }]));
      });

      it('shows what is wrong with the number at the field', async () => {
        page({ paused });
        const text = 'Enter a whole number from 1 to 1,000.';
        server.use(http.post(url('/api/simulation/continue'), () => HttpResponse.json({ error: 'Check the highlighted fields.', fields: { atOnce: [text] } }, { status: 400 })));
        const user = userEvent.setup();
        await renderApp('/simulation');
        await chooseBurst(user);
        await user.clear(await screen.findByRole('spinbutton', { name: 'Teams saving at once' }));
        await user.click(screen.getByRole('button', { name: 'Continue' }));
        const message = await screen.findByText(text);
        expect(screen.getByRole('spinbutton', { name: 'Teams saving at once' }).getAttribute('aria-describedby')).toBe(message.id);
      });

      it.each(['GAME_LOCKED', 'CHECK_LIVE_SCORES'] as const)('is not asked in %s, where no team saves', async (status) => {
        page({ paused: { ...paused, status } });
        const bodies = takeContinue();
        const user = userEvent.setup();
        await renderApp('/simulation');
        await user.click(await screen.findByRole('button', { name: 'Continue' }));
        await waitFor(() => expect(bodies).toEqual([{}]));
        expect(screen.queryByRole('radio')).toBeNull();
        expect(screen.queryByRole('spinbutton')).toBeNull();
      });

      it('lists the waits and the failed saves of a step', async () => {
        const saves = { atOnce: 200, count: 1800, total: 24000, typical: 1200, slowest: 2900, failed: 12, failedAgain: 0 };
        page({ paused: { ...paused, steps: [{ kind: 'LIVE', round: 6, turn: 1, teams: 1845, total: 95000, moves: 94000, decisions: 70000, saves, movedTeams: 1843, lock: 170 }] } });
        await renderApp('/simulation');
        const [, row] = within(await screen.findByRole('table', { name: /Time per step/ })).getAllByRole('row');
        for (const text of ['70.0 s deciding', '1800 saves, 200 at once', 'one save: typically 1.2 s, slowest 2.9 s', '12 failed at first, 0 again on the second try']) {
          expect(within(row!).getByText(text)).toBeTruthy();
        }
      });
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

    describe('new users', () => {
      const open: NonNullable<SimulationState['paused']> = { ...paused, round: 4, turn: 1, status: 'TRADES_OPEN', canAddUsers: true };

      it('adds the number typed', async () => {
        page({ paused: open });
        const adding = job({ status: 'RUNNING', progress: 5, message: 'Adding users: 10/200', result: null });
        let body: unknown;
        server.use(
          http.post(url('/api/simulation/users'), async ({ request }) => {
            body = await request.json();
            return HttpResponse.json(adding, { status: 202 });
          }),
          http.get(url('/api/jobs/77'), () => HttpResponse.json(adding)),
        );
        const user = userEvent.setup();
        await renderApp('/simulation');
        await user.type(await screen.findByRole('spinbutton', { name: 'New users (optional)' }), '200');
        await user.click(screen.getByRole('button', { name: 'Only add users' }));
        expect(await screen.findByText('Adding users: 10/200')).toBeTruthy();
        expect(body).toEqual({ count: 200 });
      });

      it('shows what is wrong with the number, linked to the field', async () => {
        page({ paused: open });
        const text = 'Enter a whole number from 1 to 100,000.';
        server.use(http.post(url('/api/simulation/users'), () => HttpResponse.json({ error: 'Check the highlighted fields.', fields: { count: [text] } }, { status: 400 })));
        const user = userEvent.setup();
        await renderApp('/simulation');
        await user.click(await screen.findByRole('button', { name: 'Only add users' }));
        const message = await screen.findByText(text);
        expect(screen.getByRole('alert').textContent).toContain('Check the highlighted fields.');
        const field = screen.getByRole('spinbutton', { name: 'New users (optional)' });
        expect(field.getAttribute('aria-invalid')).toBe('true');
        expect(field.getAttribute('aria-describedby')).toBe(message.id);
      });

      it('sends them with Continue, which adds them first; nothing when the field is empty', async () => {
        page({ paused: open });
        const bodies = takeContinue();
        const user = userEvent.setup();
        const first = await renderApp('/simulation');
        await user.type(await screen.findByRole('spinbutton', { name: 'New users (optional)' }), '100000');
        await user.click(screen.getByRole('button', { name: 'Continue' }));
        await waitFor(() => expect(bodies).toEqual([{ minutes: 3, newUsers: 100000 }]));
        first.unmount();
        await renderApp('/simulation');
        await user.click(await screen.findByRole('button', { name: 'Continue' }));
        await waitFor(() => expect(bodies[1]).toEqual({ minutes: 3 }));
      });

      it('shows what Continue finds wrong with the number, at the field', async () => {
        page({ paused: open });
        const text = 'Enter a whole number from 1 to 100,000.';
        server.use(http.post(url('/api/simulation/continue'), () => HttpResponse.json({ error: 'Check the highlighted fields.', fields: { newUsers: [text] } }, { status: 400 })));
        const user = userEvent.setup();
        await renderApp('/simulation');
        await user.type(await screen.findByRole('spinbutton', { name: 'New users (optional)' }), '100001');
        await user.click(screen.getByRole('button', { name: 'Continue' }));
        const message = await screen.findByText(text);
        expect(screen.getByRole('spinbutton', { name: 'New users (optional)' }).getAttribute('aria-describedby')).toBe(message.id);
      });

      it('says when users can be added in the other modes', async () => {
        page({ paused });
        await renderApp('/simulation');
        expect(await screen.findByText(/can be added when trades are open/)).toBeTruthy();
        expect(screen.queryByRole('spinbutton', { name: 'New users (optional)' })).toBeNull();
      });
    });

    it('lists how long each step took, newest first, also after a step that failed', async () => {
      const steps: SimStep[] = [
        { kind: 'USERS', round: 4, turn: 1, teams: 326, total: 14200, users: 200, newTeams: 300 },
        { kind: 'LIVE', round: 4, turn: 1, teams: 326, total: 26100, moves: 25920, movedTeams: 324, lock: 90 },
      ];
      page({ paused: { ...paused, steps }, lastJob: job({ status: 'FAILED', result: null, error: 'Stopped.' }) });
      await renderApp('/simulation');
      const rows = within(await screen.findByRole('table', { name: /Time per step/ })).getAllByRole('row').slice(1);
      expect(within(rows[0]!).getByRole('rowheader').textContent).toBe('Round 4 Turn 1, to Live games');
      expect(within(rows[0]!).getAllByRole('cell').map((cell) => cell.textContent?.trim())).toEqual(['326', '26.1 s', '25.9 s80 ms per team', '—', '0.09 s', '—', '—', '—']);
      expect(within(rows[1]!).getByRole('rowheader').textContent).toBe('Round 4 Turn 1, added 200 users, 300 teams');
    });

    it('shows no times for a report from before they were kept', async () => {
      page({ lastJob: job() });
      await renderApp('/simulation');
      await screen.findByRole('table', { name: /Last run/ });
      expect(screen.queryByRole('table', { name: /Time per step/ })).toBeNull();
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
