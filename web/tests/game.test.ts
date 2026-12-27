import { screen, waitFor, within } from '@testing-library/vue';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import type { GamePlayer, GameSettings, ImportPreview, Job, RoundsResponse } from '@/api/types';
import { server } from './setup';
import { renderApp, signedIn, url } from './helpers';

const emptyPage = { items: [], total: 0, page: 1, pageSize: 20, pages: 1 };

const settings = (extra: Partial<GameSettings> = {}): GameSettings => ({
  id: null,
  exists: false,
  competition: 'E',
  seasonCode: 'E2026',
  currentRoundId: null,
  currentTurnId: null,
  currentRound: null,
  currentTurn: null,
  status: 'TRADES_OPEN',
  statusChangedAt: null,
  tradesPerRound: 4,
  maxPerClub: 4,
  budget: 100,
  lateJoinPerRound: 0.3,
  sponsorText: null,
  sponsorUrl: null,
  injuryScraperEnabled: false,
  injuryScraperMinutes: 60,
  liveEnabled: true,
  livePollMinutes: 5,
  liveGraceMinutes: 30,
  lastLivePollAt: null,
  liveError: null,
  updatedAt: null,
  ...extra,
});

describe('game settings page', () => {
  it('changes the game status only after confirmation', async () => {
    signedIn();
    const patches: unknown[] = [];
    server.use(
      http.get(url('/api/game-settings'), () => HttpResponse.json(settings())),
      http.get(url('/api/rounds'), () => HttpResponse.json({ season: 'E2026', items: [], unassigned: [] })),
      http.patch(url('/api/game-settings'), async ({ request }) => {
        patches.push(await request.json());
        return HttpResponse.json(settings({ exists: true, id: 1, status: 'GAME_LOCKED', statusChangedAt: '2026-12-10T18:00:00.000Z' }));
      }),
    );
    await renderApp('/settings');
    const user = userEvent.setup();

    expect(await screen.findByText(/No settings saved yet/)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Set live games' }));
    const dialog = await screen.findByRole('dialog', { name: 'Set the status to Live games?' });
    expect(patches).toEqual([]);

    await user.click(within(dialog).getByRole('button', { name: 'Change status' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(patches).toEqual([{ status: 'GAME_LOCKED', seasonCode: 'E2026' }]);
    expect(screen.getByRole('status').textContent).toContain('Status changed to Live games.');
  });

  it('sends only the changed fields, so a page left open never puts the Round and Turn back', async () => {
    signedIn();
    const patches: unknown[] = [];
    const saved = { exists: true, id: 1, currentRoundId: 3, currentTurnId: 7 };
    server.use(
      http.get(url('/api/game-settings'), () => HttpResponse.json(settings(saved))),
      http.get(url('/api/rounds'), () => HttpResponse.json(rounds)),
      http.patch(url('/api/game-settings'), async ({ request }) => {
        patches.push(await request.json());
        // The game moved on to Turn 2 while the page was open.
        return HttpResponse.json(settings({ ...saved, currentTurnId: 8, sponsorText: patches.length > 1 ? 'Sponsor' : null }));
      }),
    );
    await renderApp('/settings');
    const user = userEvent.setup();
    const save = await screen.findByRole('button', { name: 'Save settings' });

    await user.click(save);
    expect(screen.getByRole('status').textContent).toContain('Nothing changed.');
    expect(patches).toEqual([]);

    // A status change while the form holds an edit: the edit stays, the untouched Turn takes its new value.
    await user.type(screen.getByLabelText(/Sponsor text/), 'Sponsor');
    await user.click(screen.getByRole('button', { name: 'Set live games' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Change status' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect((screen.getByLabelText(/Current Turn/) as HTMLSelectElement).value).toBe('8');

    await user.click(save);
    await waitFor(() => expect(patches).toEqual([{ status: 'GAME_LOCKED' }, { sponsorText: 'Sponsor' }]));
  });
});

const turnOf = (id: number, number: number, status: 'UPCOMING' | 'LOCKED' | 'COMPLETED', gameCode: string) => ({
  id, roundId: 3, number, gameDate: `2026-12-1${number}`, lockAt: null, status, completedAt: null, locked: false,
  games: [{ gameCode, locked: false, outcome: 'PLAYED' as const, game: { homeCode: 'OLY', awayCode: 'PAN', tipOffAt: null, played: false, date: `2026-12-1${number}`, confirmedTime: true } }],
});
const rounds: RoundsResponse = {
  season: 'E2026',
  items: [{
    id: 3, seasonCode: 'E2026', number: 16, name: 'Round 16', phase: 'RS', unlimitedTrades: false, status: 'IN_PROGRESS', completedAt: null, locked: false,
    turns: [turnOf(7, 1, 'COMPLETED', 'E2026_1'), turnOf(8, 2, 'UPCOMING', 'E2026_2')],
  }],
  unassigned: [],
};

describe('rounds page', () => {
  it('moves no game out of a completed Turn or into one', async () => {
    signedIn();
    server.use(
      http.get(url('/api/teams'), () => HttpResponse.json(emptyPage)),
      http.get(url('/api/rounds'), () => HttpResponse.json(rounds)),
    );
    await renderApp('/rounds');
    const user = userEvent.setup();
    // Only the game of the open Turn has the button.
    const move = await screen.findByRole('button', { name: 'Move' });
    await user.click(move);
    const dialog = await screen.findByRole('dialog');
    const completed = within(dialog).getByRole('option', { name: /T1 .* completed/ }) as HTMLOptionElement;
    expect(completed.disabled).toBe(true);
  });
});

const player: GamePlayer = {
  id: 1,
  seasonCode: 'E2026',
  playerCode: 'P1',
  teamCode: 'OLY',
  name: 'ONE, PLAYER',
  teamName: 'Olympiacos',
  position: 'G',
  initialValue: null,
  price: null,
  active: true,
  availabilityStatus: 'DOUBTFUL',
  availabilityUpdatedAt: null,
  availabilitySource: 'SCRAPER',
  availability: { value: 25, label: 'Doubtful' },
  locked: false,
  addedRoundId: null,
  addedRound: null,
};

describe('game players page', () => {
  function playersApi() {
    server.use(
      http.get(url('/api/teams'), () => HttpResponse.json(emptyPage)),
      http.get(url('/api/game-players'), () => HttpResponse.json({ ...emptyPage, items: [player], total: 1 })),
    );
  }

  it('shows availability as a label, never as a number', async () => {
    signedIn();
    playersApi();
    await renderApp('/game-players');
    const row = (await screen.findByText('ONE, PLAYER')).closest('tr')!;
    expect(within(row).getByText('Doubtful')).toBeTruthy();
    expect(row.textContent).not.toMatch(/25\s*%?/);
  });

  it('previews a CSV import, then saves it', async () => {
    signedIn();
    playersApi();
    const bodies: { csv: string; confirm: boolean }[] = [];
    const preview: ImportPreview = {
      format: 'code',
      matched: [{ line: 2, playerId: 1, playerCode: 'P1', name: 'ONE, PLAYER', teamCode: 'OLY', current: null, next: 12.5, changed: true }],
      unmatched: [{ line: 3, text: 'P9,4', reason: 'No game player with this code this season.' }],
      changes: 1,
      saved: 0,
    };
    server.use(
      http.post(url('/api/game-players/import-values'), async ({ request }) => {
        const body = (await request.json()) as { csv: string; confirm: boolean };
        bodies.push(body);
        return HttpResponse.json({ ...preview, saved: body.confirm ? 1 : 0 });
      }),
    );
    await renderApp('/game-players');
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Import initial values' }));
    const dialog = await screen.findByRole('dialog', { name: 'Import initial values' });
    await user.type(within(dialog).getByLabelText(/^CSV/), 'player_code,initial_value{Enter}P1,12.5{Enter}P9,4');
    await user.click(within(dialog).getByRole('button', { name: 'Preview' }));

    expect(await within(dialog).findByText(/1 matched \(1 changed\) · 1 not matched/)).toBeTruthy();
    expect(within(dialog).getByText(/No game player with this code/)).toBeTruthy();
    expect(bodies.map((b) => b.confirm)).toEqual([false]);

    await user.click(within(dialog).getByRole('button', { name: 'Save values' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(bodies.map((b) => b.confirm)).toEqual([false, true]);
    expect(bodies[1]!.csv).toBe('player_code,initial_value\nP1,12.5\nP9,4');
    expect(screen.getByRole('status').textContent).toContain('1 values saved.');
  });

  it('starts the build job, shows its progress and the players without a position', async () => {
    signedIn();
    playersApi();
    const job: Job = {
      id: 5,
      type: 'build-game-players',
      status: 'SUCCEEDED',
      progress: 100,
      message: 'Done',
      result: { missingPosition: [{ playerCode: 'P7', name: 'SEVEN, PLAYER', teamCode: 'PAN' }] },
      error: null,
      startedAt: '2026-12-10T18:00:00.000Z',
      finishedAt: '2026-12-10T18:00:05.000Z',
      createdAt: '2026-12-10T18:00:00.000Z',
    };
    server.use(
      http.post(url('/api/game-players/build'), () => HttpResponse.json({ ...job, status: 'RUNNING', progress: 0 }, { status: 202 })),
      http.get(url('/api/jobs/5'), () => HttpResponse.json(job)),
    );
    await renderApp('/game-players');
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Build game players' }));
    const bar = await screen.findByRole('progressbar', { name: 'Build game players progress' });
    await waitFor(() => expect(bar.getAttribute('aria-valuenow')).toBe('100'));
    expect(await screen.findByText(/SEVEN, PLAYER \(P7, PAN\)/)).toBeTruthy();
  });

  it('shows how far a running job is, in percent and in time', async () => {
    signedIn();
    playersApi();
    const startedAt = new Date(Date.now() - (62 * 60 + 5) * 1000).toISOString();
    const job: Job = { id: 6, type: 'build-game-players', status: 'RUNNING', progress: 46, message: 'Working', result: null, error: null, startedAt, finishedAt: null, createdAt: startedAt };
    server.use(
      http.post(url('/api/game-players/build'), () => HttpResponse.json(job, { status: 202 })),
      http.get(url('/api/jobs/6'), () => HttpResponse.json(job)),
    );
    await renderApp('/game-players');
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Build game players' }));
    expect(await screen.findByText('46%')).toBeTruthy();
    expect(screen.getByText(/1:02:\d\d so far/)).toBeTruthy();
  });
});
