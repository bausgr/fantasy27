import { screen, waitFor, within } from '@testing-library/vue';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import type { Job, RoundsResponse, TurnGameRow } from '@/api/types';
import { server } from './setup';
import { renderApp, signedIn, url } from './helpers';

const rounds: RoundsResponse = {
  season: 'E2026',
  items: [
    {
      id: 1,
      seasonCode: 'E2026',
      number: 16,
      name: 'Round 16',
      phase: 'RS',
      unlimitedTrades: false,
      status: 'UPCOMING',
      completedAt: null,
      locked: false,
      turns: [
        { id: 7, roundId: 1, number: 1, gameDate: '2026-12-09', lockAt: '2026-12-09T17:45:00.000Z', status: 'UPCOMING', completedAt: null, locked: false, games: [] },
      ],
    },
  ],
  unassigned: [{ gameCode: 'E2026_150', gameday: 16, homeCode: 'OLY', awayCode: 'PAN', tipOffAt: '2026-12-09T19:15:00.000Z', date: '2026-12-09' }],
};

describe('rounds page', () => {
  it('assigns a game in no Turn to a Turn', async () => {
    signedIn();
    const moves: string[] = [];
    server.use(
      http.get(url('/api/rounds'), () => HttpResponse.json(rounds)),
      http.put(url('/api/turns/:id/games/:gameCode'), ({ params }) => {
        moves.push(`${String(params.id)}/${String(params.gameCode)}`);
        return HttpResponse.json(rounds.items[0]!.turns[0]);
      }),
    );
    await renderApp('/rounds');
    const user = userEvent.setup();

    expect(await screen.findByText('Games in no Turn (1)')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Assign' }));
    const dialog = await screen.findByRole('dialog', { name: 'Move OLY – PAN' });
    await user.selectOptions(within(dialog).getByLabelText(/^Move to/), '7');
    await user.click(within(dialog).getByRole('button', { name: 'Move game' }));

    await waitFor(() => expect(moves).toEqual(['7/E2026_150']));
    expect(screen.getByRole('status').textContent).toContain('OLY – PAN moved.');
  });

  it('is view-only during a season simulation', async () => {
    signedIn();
    const row: TurnGameRow = {
      gameCode: 'E2026_1',
      outcome: 'PLAYED',
      locked: true,
      game: { date: '2026-12-09', tipOffAt: '2026-12-09T17:45:00.000Z', confirmedTime: true, homeCode: 'OLY', awayCode: 'PAN', played: false },
    };
    const round = rounds.items[0]!;
    const simulated: RoundsResponse = {
      ...rounds,
      items: [{ ...round, locked: true, turns: [{ ...round.turns[0]!, locked: true, games: [row] }, { ...round.turns[0]!, id: 8, number: 2 }] }],
      simulation: { round: 'Round 1', turn: 1 },
    };
    server.use(http.get(url('/api/rounds'), () => HttpResponse.json(simulated)));
    await renderApp('/rounds');

    expect((await screen.findByText('Simulation:')).closest('p')!.textContent).toContain('up to Round 1, Turn 1');
    // “Delete” and “Move game” belong to the closed dialogs, which are always in the page.
    for (const name of [/^Build Rounds/, /^Edit/, /^Unlock/, /^Delete Round/, 'Move', 'Assign']) {
      expect(screen.queryByRole('button', { name, hidden: true })).toBeNull();
    }
    expect(screen.queryByLabelText(/^Outcome of/)).toBeNull();
  });

  it('sends only the changed fields of a Round or Turn, never the status it loaded with', async () => {
    signedIn();
    const patches: unknown[] = [];
    server.use(
      http.get(url('/api/rounds'), () => HttpResponse.json(rounds)),
      http.patch(url('/api/turns/:id'), async ({ request }) => {
        patches.push(await request.json());
        return HttpResponse.json(rounds.items[0]!.turns[0]);
      }),
      http.patch(url('/api/rounds/:id'), async ({ request }) => {
        patches.push(await request.json());
        return HttpResponse.json(rounds.items[0]);
      }),
    );
    await renderApp('/rounds');
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Edit Round 16 Turn 1', hidden: true }));
    const turnDialog = await screen.findByRole('dialog', { name: 'Edit Turn 1' });
    const lock = within(turnDialog).getByLabelText(/^Lock time/);
    await user.clear(lock);
    await user.type(lock, '2026-12-09T18:30');
    await user.click(within(turnDialog).getByRole('button', { name: 'Save Turn' }));
    await waitFor(() => expect(patches).toEqual([{ lockAt: new Date('2026-12-09T18:30').toISOString() }]));

    await user.click(screen.getByRole('button', { name: 'Edit Round', hidden: true }));
    const roundDialog = await screen.findByRole('dialog', { name: 'Edit Round 16' });
    await user.click(within(roundDialog).getByLabelText('Unlimited trades'));
    await user.click(within(roundDialog).getByRole('button', { name: 'Save Round' }));
    await waitFor(() => expect(patches[1]).toEqual({ unlimitedTrades: true }));
  });
});

describe('jobs page', () => {
  it('lists jobs with their label, status and error', async () => {
    signedIn();
    const job: Job = {
      id: 3,
      type: 'build-rounds',
      status: 'FAILED',
      progress: 40,
      message: 'Round 16 done',
      result: null,
      error: 'Stopped: no result after 10 minutes (the server may have restarted). Run it again.',
      startedAt: '2026-12-10T18:00:00.000Z',
      finishedAt: '2026-12-10T18:10:00.000Z',
      createdAt: '2026-12-10T18:00:00.000Z',
      creator: { id: 1, name: 'John Doe' },
    };
    server.use(
      http.get(url('/api/jobs'), () =>
        HttpResponse.json({ items: [job], total: 1, page: 1, pageSize: 10, pages: 1, labels: { 'build-rounds': 'Build Rounds and Turns' } }),
      ),
    );
    await renderApp('/jobs');

    const row = (await screen.findByText('Build Rounds and Turns', { selector: 'td p' })).closest('tr')!;
    expect(within(row).getByText('Failed')).toBeTruthy();
    expect(within(row).getByText(/no result after 10 minutes/)).toBeTruthy();
    expect(within(row).getByText(/John Doe/)).toBeTruthy();
  });
});
