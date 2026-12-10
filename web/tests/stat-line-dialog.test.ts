import { render, screen, within } from '@testing-library/vue';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import type { StatLine } from '@/api/types';
import StatLineDialog from '@/components/StatLineDialog.vue';
import { server } from './setup';
import { CSRF, url } from './helpers';

const line: StatLine = {
  gameCode: 'E2026_1',
  playerCode: 'P1',
  teamCode: 'OLY',
  isHome: true,
  dorsal: 7,
  startFive: true,
  startFive2: false,
  timePlayed: 24 * 60 + 5,
  valuation: 12,
  points: 11,
  fieldGoalsMade2: 3,
  fieldGoalsAttempted2: 5,
  fieldGoalsMade3: 1,
  fieldGoalsAttempted3: 4,
  freeThrowsMade: 2,
  freeThrowsAttempted: 2,
  fieldGoalsMadeTotal: 4,
  fieldGoalsAttemptedTotal: 9,
  accuracyMade: 6,
  accuracyAttempted: 11,
  totalRebounds: 4,
  defensiveRebounds: 3,
  offensiveRebounds: 1,
  assistances: 2,
  steals: 1,
  turnovers: 1,
  blocksFavour: 0,
  blocksAgainst: 0,
  foulsCommited: 2,
  foulsReceived: 3,
  plusMinus: 5,
  locked: false,
  player: { name: 'DOE, JOHN' },
};

/** Opens the dialog the way pages do: mounted closed, then opened (the form fills on open). */
async function openDialog(props: { line: StatLine | null; isHome?: boolean }) {
  document.cookie = `csrf_token=${CSRF}; path=/`;
  const result = render(StatLineDialog, { props: { open: false, gameCode: 'E2026_1', ...props } });
  await result.rerender({ open: true, gameCode: 'E2026_1', ...props });
  return { ...result, dialog: await screen.findByRole('dialog') };
}

describe('StatLineDialog', () => {
  it('fills the form from the line and sends minutes as seconds, without derived totals', async () => {
    let body: Record<string, unknown> | undefined;
    server.use(
      http.patch(url('/api/stat-lines/E2026_1/P1'), async ({ request }) => {
        body = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json({ ...line, locked: true });
      }),
    );
    const { dialog, emitted } = await openDialog({ line });
    const user = userEvent.setup();

    const minutes = within(dialog).getByLabelText('Minutes (m:ss)') as HTMLInputElement;
    expect(minutes.value).toBe('24:05');
    await user.clear(minutes);
    await user.type(minutes, '30:15');
    await user.click(within(dialog).getByRole('button', { name: 'Save line' }));

    await vi.waitFor(() => expect(emitted()['saved']).toBeTruthy());
    expect(body).toMatchObject({ timePlayed: 30 * 60 + 15, points: '11', startFive: true, dorsal: '7' });
    expect(body).not.toHaveProperty('fieldGoalsMadeTotal');
    expect(body).not.toHaveProperty('accuracyMade');
  });

  it('rejects minutes that do not parse, without calling the API', async () => {
    let called = false;
    server.use(http.patch(url('/api/stat-lines/E2026_1/P1'), () => ((called = true), HttpResponse.json(line))));
    const { dialog } = await openDialog({ line });
    const user = userEvent.setup();

    const minutes = within(dialog).getByLabelText('Minutes (m:ss)');
    await user.clear(minutes);
    await user.type(minutes, 'abc');
    await user.click(within(dialog).getByRole('button', { name: 'Save line' }));

    expect(await within(dialog).findByText('Use minutes:seconds, e.g. 24:05.')).toBeTruthy();
    expect(called).toBe(false);
  });

  it('posts a new line with the player code and side, and shows server field errors', async () => {
    let body: Record<string, unknown> | undefined;
    server.use(
      http.post(url('/api/stat-lines'), async ({ request }) => {
        body = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json(
          { error: 'Please check the form.', fields: { fieldGoalsMade2: ['Made is more than attempted.'] } },
          { status: 400 },
        );
      }),
    );
    const { dialog } = await openDialog({ line: null, isHome: false });
    const user = userEvent.setup();

    await user.type(within(dialog).getByLabelText(/Person code/), 'P9');
    await user.click(within(dialog).getByRole('button', { name: 'Save line' }));

    expect(await within(dialog).findByText('Made is more than attempted.')).toBeTruthy();
    expect(body).toMatchObject({ gameCode: 'E2026_1', playerCode: 'P9', isHome: false, startFive2: false, timePlayed: 0 });
    expect(screen.getByRole('dialog')).toBeTruthy();
  });
});
