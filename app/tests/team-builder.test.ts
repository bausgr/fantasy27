import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/vue';
import userEvent from '@testing-library/user-event';
import { delay, http, HttpResponse } from 'msw';
import { createPinia, setActivePinia } from 'pinia';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { defineComponent, h } from 'vue';
import { emptyDraft, SLOT_LAYOUT, type Draft, type Evaluation, type Position, type Role } from '@shared/team-rules';
import type { Market, MarketPlayer, TeamScores, UserteamState } from '@shared/userteams';
import { resetGameState, useGameState } from '~/composables/useGameState';
import TeamPage from '~/pages/team/[teamId]/roster.vue';
import { server, url } from './setup';

const navigateTo = vi.fn(async () => {});
beforeAll(() => {
  vi.stubGlobal('definePageMeta', () => {});
  vi.stubGlobal('useHead', () => {});
  vi.stubGlobal('useRoute', () => ({ params: { teamId: '7' } }));
  vi.stubGlobal('navigateTo', navigateTo);
});
afterAll(() => vi.unstubAllGlobals());
beforeEach(() => setActivePinia(createPinia()));
// The status strip's game state is shared by the whole page: unmount first, then forget it.
afterEach(() => {
  cleanup();
  resetGameState();
});

const CLUBS = ['OLY', 'PAN', 'RMB', 'BAR', 'FBB', 'MAC'];
let nextId = 1;
function player(position: Position, price: number, over: Partial<MarketPlayer> = {}): MarketPlayer {
  const id = nextId++;
  return {
    id,
    code: `P${id}`,
    surname: `PLAYER${id}`,
    firstName: 'TEST',
    position,
    teamCode: CLUBS[id % CLUBS.length]!,
    teamTag: CLUBS[id % CLUBS.length]!,
    teamName: 'Club',
    crestUrl: null,
    headshotUrl: null,
    price,
    active: true,
    availabilityStatus: 'READY',
    availability: 'Ready',
    avgScore: 10,
    games: 3,
    pickedPct: 0,
    ...over,
  };
}

// A market big enough for a random team: 6 guards, 6 forwards, 3 centers, 2 coaches at 8.0 (11 × 8 = 88 < 100).
nextId = 1;
const G = Array.from({ length: 6 }, () => player('G', 8));
const F = Array.from({ length: 6 }, () => player('F', 8));
const C = Array.from({ length: 3 }, () => player('C', 8));
const HC = Array.from({ length: 2 }, () => player('HC', 8));
const MARKET: Market = { season: 'E2026', round: { number: 5, name: 'Round 5' }, fixtures: { OLY: [{ turn: 1, opponentTag: 'PAN', home: true }], PAN: [{ turn: 1, opponentTag: 'OLY', home: false }] }, players: [...G, ...F, ...C, ...HC] };

/** A full team in 2-2-1: G[0..3], F[0..3], C[0..1], HC[0]; slot 3 (a guard) is the 6th man. */
function fullDraft(version: number): Draft {
  const byPos: Record<Position, MarketPlayer[]> = { G, F, C, HC };
  const used: Record<Position, number> = { G: 0, F: 0, C: 0, HC: 0 };
  const roles = emptyDraft().slots.map((s) => s.role);
  return {
    slots: SLOT_LAYOUT.map((s, i) => ({ ...s, role: roles[i] as Role, playerId: byPos[s.position][used[s.position]++]!.id })),
    captainPlayerId: G[0]!.id,
    baseVersion: version,
  };
}

const evaluation = (over: Partial<Evaluation> = {}): Evaluation => ({ bank: 100, tradesUsed: 0, tradesLeft: null, formation: '2-2-1', complete: false, errors: [], ...over });

function state(over: Partial<UserteamState> = {}): UserteamState {
  return {
    team: { id: 7, teamNumber: 1, name: 'Galis Fans', favouriteTeamCode: 'OLY', bank: 100, value: 100, saved: false, seasonScore: 0, globalRank: null, roundScore: null, roundRank: null, latestRound: null, budget: 100, version: 0, joinedRoundNumber: null },
    saved: emptyDraft(0),
    roundBase: null,
    status: 'TRADES_OPEN',
    round: { id: 5, number: 5, name: 'Round 5', unlimitedTrades: false },
    turn: { number: 1, lockAt: null },
    tradesLimit: null,
    creditsChange: null,
    playedRounds: [],
    maxPerClub: 4,
    formations: ['2-2-1', '2-1-2', '1-2-2', '3-1-1', '1-3-1', '3-2-0', '2-3-0'],
    playedPlayerIds: [],
    lockedRoles: [],
    lockedCaptainId: null,
    draft: null,
    evaluation: evaluation(),
    players: [],
    draftsKept: true,
    ...over,
  };
}

function savedState(over: Partial<UserteamState> = {}): UserteamState {
  const saved = fullDraft(3);
  return state({
    team: { id: 7, teamNumber: 1, name: 'Galis Fans', favouriteTeamCode: 'OLY', bank: 12, value: 100, saved: true, seasonScore: 0, globalRank: null, roundScore: null, roundRank: null, latestRound: null, budget: 100, version: 3, joinedRoundNumber: 4 },
    saved,
    roundBase: saved,
    tradesLimit: 4,
    evaluation: evaluation({ bank: 12, tradesLeft: 4, complete: true }),
    players: MARKET.players.filter((p) => saved.slots.some((s) => s.playerId === p.id)),
    ...over,
  });
}

/** What Save answers: the sent team, saved (version 4), with its players. */
function stateAfterSave(sent: Draft): UserteamState {
  const saved = { ...sent, baseVersion: 4 };
  const base = savedState();
  return { ...base, team: { ...base.team, version: 4 }, saved, roundBase: saved, players: MARKET.players.filter((p) => sent.slots.some((s) => s.playerId === p.id)) };
}

const NO_SCORES: TeamScores = { round: null, turns: [], current: null, roundScore: null, roundRank: null, final: false, seasonScore: 0, globalRank: null };

function show(teamState: UserteamState, scores: TeamScores = NO_SCORES, options: { teamDelayMs?: number; marketDelayMs?: number; saveWithoutState?: boolean } = {}) {
  const drafts: Draft[] = [];
  const saves: Draft[] = [];
  /** Requests as they arrive ('team', 'market') and 'team answered' when the team's answer leaves. */
  const events: string[] = [];
  server.use(
    http.get(url('/api/userteams'), () => HttpResponse.json({ items: [], maxTeams: 2, totalTeams: 155618, newTeamBudget: 100, roundsPlayed: 0, joiningRound: null, budget: 100, lateJoinPerRound: 0.3, maxPerClub: 4 })),
    http.get(url('/api/userteams/7'), async () => {
      events.push('team');
      if (options.teamDelayMs) await delay(options.teamDelayMs);
      events.push('team answered');
      return HttpResponse.json(teamState);
    }),
    http.get(url('/api/public/market'), async () => {
      events.push('market');
      if (options.marketDelayMs) await delay(options.marketDelayMs);
      return HttpResponse.json(MARKET);
    }),
    http.get(url('/api/userteams/7/scores'), () => HttpResponse.json(scores)),
    http.get(url('/api/public/game-state'), () => HttpResponse.json({ status: teamState.status, statusChangedAt: null, round: null, turn: null, liveGames: 0, firstGame: null, sponsor: null })),
    http.put(url('/api/userteams/7/draft'), async ({ request }) => {
      drafts.push((await request.json()) as Draft);
      return HttpResponse.json({ evaluation: evaluation(), players: [] });
    }),
    http.delete(url('/api/userteams/7/draft'), () => new HttpResponse(null, { status: 204 })),
    http.post(url('/api/userteams/7/save'), async ({ request }) => {
      const sent = (await request.json()) as Draft;
      saves.push(sent);
      return HttpResponse.json({ version: 4, evaluation: evaluation({ bank: 12, complete: true }), state: options.saveWithoutState ? null : stateAfterSave(sent) });
    }),
    http.get(url('/api/health'), () => new HttpResponse(null, { status: 200, headers: { 'Set-Cookie': `csrf_token=${'c'.repeat(43)}; Path=/` } })),
  );
  document.cookie = `csrf_token=${'c'.repeat(43)}; path=/`;
  render(TeamPage, { global: { plugins: [createPinia()] } });
  return { drafts, saves, events };
}

/** A player's token on the court or bench. The market lists him too (it loads together with the team), so the
 * card button alone can match twice. */
function courtToken(id: number): Promise<HTMLElement> {
  return waitFor(() => {
    const button = screen.getAllByRole('button', { name: new RegExp(`^Open Test Player${id} player card`) }).find((b) => b.closest('[data-slot]'));
    expect(button).toBeTruthy();
    return button!.closest('[data-slot]') as HTMLElement;
  });
}

/** Waits for the page's first game-state read: a status change is only noticed against an earlier one. */
async function gameStateRead() {
  const probe = render(
    defineComponent({
      setup() {
        const { loaded } = useGameState();
        return () => h('i', { 'data-testid': 'game-loaded' }, String(loaded.value));
      },
    }),
  );
  await waitFor(() => expect(screen.getByTestId('game-loaded').textContent).toBe('true'));
  probe.unmount();
}

describe('team builder', () => {
  it('keeps Random team off until the market has loaded (it picks from the market)', async () => {
    show(state(), NO_SCORES, { marketDelayMs: 300 });
    const random = await screen.findByRole('button', { name: 'Random team' });
    expect(random.hasAttribute('disabled')).toBe(true);
    await waitFor(() => expect(random.hasAttribute('disabled')).toBe(false), { timeout: 3000 });
  });


  it('builds a new team while trades are open: buys spend credits, Random fills the rest, Save sends the team', async () => {
    const user = userEvent.setup();
    const { drafts, saves } = show(state());

    expect(await screen.findByRole('heading', { level: 1, name: 'Galis Fans' })).toBeTruthy();
    expect(screen.getByText(/Trades are unlimited in your first Round/)).toBeTruthy();
    const save = screen.getByRole('button', { name: 'Save team' });
    expect(save.hasAttribute('disabled')).toBe(true);

    await user.click(await screen.findByRole('button', { name: `Buy Player${G[0]!.id} for 8.0 credits` }));
    const status = screen.getByRole('region', { name: 'Team status' });
    expect(within(status).getByText('92.0')).toBeTruthy();
    expect(screen.queryByRole('link', { name: '+ Create team' })).toBeNull();
    // Save stays off until the team is complete.
    expect(save.hasAttribute('disabled')).toBe(true);
    expect(screen.getAllByRole('button', { name: `Sell Player${G[0]!.id} for 8.0 credits` }).length).toBeGreaterThan(0);
    await vi.waitFor(() => expect(drafts.at(-1)?.slots.some((s) => s.playerId === G[0]!.id)).toBe(true), { timeout: 3000 });

    await user.click(screen.getByRole('button', { name: 'Random team' }));
    expect(within(status).getByText('12.0')).toBeTruthy();
    expect(save.hasAttribute('disabled')).toBe(false);
    await user.click(save);
    await vi.waitFor(() => expect(saves).toHaveLength(1));
    expect(saves[0]!.slots.every((s) => s.playerId !== null)).toBe(true);
    expect(saves[0]!.captainPlayerId).not.toBeNull();
    expect(within(await screen.findByTestId('toast')).getByText('Team saved')).toBeTruthy();
  });

  it('shows the saved team from the Save answer, without loading it again, and still buys from the market', async () => {
    const user = userEvent.setup();
    const { saves, events } = show(state());

    await user.click(await screen.findByRole('button', { name: 'Random team' }));
    await user.click(screen.getByRole('button', { name: 'Save team' }));
    await vi.waitFor(() => expect(saves).toHaveLength(1));
    await vi.waitFor(() => expect(screen.queryByText('Unsaved changes')).toBeNull());
    expect(events.filter((e) => e === 'team')).toHaveLength(1);

    // Sell a guard of the saved team, then buy a guard from the market who isn't in it.
    const inTeam = new Set(saves[0]!.slots.map((s) => s.playerId));
    const sold = G.find((p) => inTeam.has(p.id))!;
    const bought = G.find((p) => !inTeam.has(p.id))!;
    await user.click(screen.getAllByRole('button', { name: `Sell Player${sold.id} for 8.0 credits` })[0]!);
    await user.click(screen.getByRole('button', { name: `Buy Player${bought.id} for 8.0 credits` }));
    expect(screen.queryByText('This player is not in the game.')).toBeNull();
    expect(screen.getAllByRole('button', { name: `Sell Player${bought.id} for 8.0 credits` }).length).toBeGreaterThan(0);
    // Slow, not stuck: many clicks and searches by role on a full market.
  }, 20_000);

  it('empties all slots with Reset in the first Round', async () => {
    const user = userEvent.setup();
    const { drafts } = show(state());

    await user.click(await screen.findByRole('button', { name: 'Random team' }));
    const reset = screen.getByRole('button', { name: 'Reset: empty all slots' });
    await user.click(reset);
    await user.click(await screen.findByRole('button', { name: 'Empty team' }));
    expect(screen.queryAllByRole('button', { name: /^Sell / })).toHaveLength(0);
    expect(within(screen.getByRole('region', { name: 'Team status' })).getByText('100.0')).toBeTruthy();
    expect(reset.hasAttribute('disabled')).toBe(true);
    expect(drafts.every((d) => d.slots.length === 11)).toBe(true);
  });

  describe('Reset saves the team by itself', () => {
    /** A saved team whose starter and bench guard changed places, and the captain too, since `before`. */
    function swapped() {
      const before = fullDraft(3);
      const starter = before.slots.find((s) => s.playerId === G[0]!.id)!;
      const bench = before.slots.find((s) => s.playerId === G[3]!.id)!;
      const after: Draft = {
        ...before,
        slots: before.slots.map((s) => (s.slot === starter.slot ? { ...s, role: bench.role } : s.slot === bench.slot ? { ...s, role: starter.role } : s)),
        captainPlayerId: G[1]!.id,
      };
      return { before, after };
    }
    const subsOpen = (locked: Draft, over: Partial<UserteamState>) =>
      savedState({
        status: 'SUBS_OPEN',
        turn: { number: 2, lockAt: null },
        lockedRoles: locked.slots.map((s) => ({ playerId: s.playerId!, role: s.role })),
        lockedCaptainId: G[0]!.id,
        ...over,
      });
    const lineup = (d: Draft) => [d.slots.map((s) => [s.playerId, s.role]), d.captainPlayerId];

    it('to the last lock during Substitutions open, also after a saved substitution', async () => {
      const user = userEvent.setup();
      const { before, after } = swapped();
      const { saves } = show(subsOpen(before, { saved: after }));
      const reset = await screen.findByRole('button', { name: 'Reset to the Round 5, Turn 1 lock' });
      expect(reset.hasAttribute('disabled')).toBe(false);
      await user.click(reset);
      const dialog = await screen.findByRole('dialog', { name: 'Reset your lineup?' });
      expect(dialog.textContent).toContain('go back to how they were locked for Round 5, Turn 1.');
      expect(dialog.textContent).toContain('The game stays in Turn 2. The reset lineup is saved at once.');
      expect(saves).toHaveLength(0);
      await user.click(screen.getByRole('button', { name: 'Reset lineup' }));
      await vi.waitFor(() => expect(saves).toHaveLength(1));
      expect(lineup(saves[0]!)).toEqual(lineup(before));
      expect(await screen.findByText('Lineup reset and saved')).toBeTruthy();
      expect(screen.queryByText('Unsaved changes')).toBeNull();
      expect(reset.hasAttribute('disabled')).toBe(true);
    });

    it('to the start of the Round while trades are open', async () => {
      const user = userEvent.setup();
      const { before, after } = swapped();
      const { saves } = show(savedState({ saved: after, roundBase: before }));
      await user.click(await screen.findByRole('button', { name: 'Reset: undo all trades this Round' }));
      await user.click(await screen.findByRole('button', { name: 'Reset team' }));
      await vi.waitFor(() => expect(saves).toHaveLength(1));
      expect(lineup(saves[0]!)).toEqual(lineup(before));
      expect(await screen.findByText('Team reset and saved')).toBeTruthy();
    });

    it('sends no Save when only unsaved changes are undone', async () => {
      const user = userEvent.setup();
      const { before, after } = swapped();
      const { saves } = show(subsOpen(before, { saved: before, draft: after }));
      await screen.findByText('Unsaved changes');
      await user.click(screen.getByRole('button', { name: 'Reset to the Round 5, Turn 1 lock' }));
      await user.click(await screen.findByRole('button', { name: 'Reset lineup' }));
      await waitFor(() => expect(screen.queryByText('Unsaved changes')).toBeNull());
      expect(screen.getAllByText('Lineup reset to the Round 5, Turn 1 lock and saved.').length).toBeGreaterThan(0);
      expect(saves).toHaveLength(0);
    });

    it('shows why when the server refuses, and keeps Save on', async () => {
      const user = userEvent.setup();
      const { before, after } = swapped();
      show(subsOpen(before, { saved: after }));
      server.use(http.post(url('/api/userteams/7/save'), () => HttpResponse.json({ error: 'The team could not be saved now.' }, { status: 500 })));
      await user.click(await screen.findByRole('button', { name: 'Reset to the Round 5, Turn 1 lock' }));
      await user.click(await screen.findByRole('button', { name: 'Reset lineup' }));
      expect((await screen.findAllByText(/not saved|could not be saved/i)).length).toBeGreaterThan(0);
      expect(screen.queryByText('Lineup reset and saved')).toBeNull();
      expect(screen.getByRole('button', { name: 'Save team' }).hasAttribute('disabled')).toBe(false);
    });
  });

  it('offers Random team to a saved team in its first Round only', async () => {
    const user = userEvent.setup();
    const saved = savedState();
    const { drafts } = show({ ...saved, team: { ...saved.team, joinedRoundNumber: 5 }, tradesLimit: null });
    const random = await screen.findByRole('button', { name: 'Random team' });
    await waitFor(() => expect(random.hasAttribute('disabled')).toBe(false));
    await user.click(random);
    expect(screen.getAllByText('Random team picked. Save it to keep it.').length).toBeGreaterThan(0);
    await vi.waitFor(() => expect(drafts.at(-1)?.slots.every((s) => s.playerId !== null)).toBe(true), { timeout: 3000 });

    cleanup();
    show(savedState());
    await screen.findByRole('button', { name: 'Save team' });
    expect(screen.queryByRole('button', { name: 'Random team' })).toBeNull();
  });

  it('loads the team itself when the Save answer carries no state', async () => {
    const user = userEvent.setup();
    const { saves, events } = show(state(), NO_SCORES, { saveWithoutState: true });

    await user.click(await screen.findByRole('button', { name: 'Random team' }));
    await user.click(screen.getByRole('button', { name: 'Save team' }));
    await vi.waitFor(() => expect(saves).toHaveLength(1));
    await vi.waitFor(() => expect(events.filter((e) => e === 'team')).toHaveLength(2));
    expect(screen.queryByText('Your team was not saved. Try again.')).toBeNull();
  });

  it('asks for the market while the team is still loading', async () => {
    const { events } = show(state(), NO_SCORES, { teamDelayMs: 150 });

    expect(await screen.findByRole('button', { name: `Buy Player${G[0]!.id} for 8.0 credits` })).toBeTruthy();
    expect(events.indexOf('market')).toBeGreaterThan(-1);
    expect(events.indexOf('market')).toBeLessThan(events.indexOf('team answered'));
  });

  it('shows the 6th man and the coach together, then the four bench players', async () => {
    show(savedState());
    const reserves = (await screen.findByRole('heading', { name: /6th man & coach/ })).parentElement!;
    const bench = screen.getByRole('heading', { name: /^Bench/ }).parentElement!;
    const slots = (el: HTMLElement) => [...el.querySelectorAll('[data-slot]')].map((x) => Number(x.getAttribute('data-slot')));
    expect(slots(reserves)).toEqual([3, 11]);
    expect(slots(bench)).toHaveLength(4);
    expect(within(reserves).getByText('6th man')).toBeTruthy();
    expect(within(reserves).getByText('Head coach')).toBeTruthy();
    expect(within(bench).getAllByRole('button', { name: /^Sell / })).toHaveLength(4);
  });

  it('lets two bench players of different positions trade places: only the order shown changes, kept in this browser', async () => {
    localStorage.removeItem('f27-bench-order-7');
    const user = userEvent.setup();
    const order = () => [...screen.getByRole('heading', { name: /^Bench/ }).parentElement!.querySelectorAll('[data-slot]')].map((x) => Number(x.getAttribute('data-slot')));
    try {
      // The guard has played this Round: that doesn't matter for the order.
      const { drafts } = show(savedState({ status: 'SUBS_OPEN', playedPlayerIds: [G[3]!.id] }));
      const guard = await courtToken(G[3]!.id);
      expect(order()).toEqual([4, 7, 8, 10]);
      await user.click(within(guard).getByRole('button', { name: /player card, / }));
      await user.click(await screen.findByRole('button', { name: 'Substitute' }));
      await user.click(screen.getByRole('button', { name: `Bench C: swap with Player${C[1]!.id}` }));
      expect(order()).toEqual([10, 7, 8, 4]);
      expect(screen.queryByText('Unsaved changes')).toBeNull();
      expect(drafts).toHaveLength(0);

      cleanup();
      show(savedState());
      await courtToken(G[3]!.id);
      expect(order()).toEqual([10, 7, 8, 4]);
    } finally {
      localStorage.removeItem('f27-bench-order-7');
    }
  });

  it('changes the formation from the menu, by mouse and by keyboard', async () => {
    const user = userEvent.setup();
    show(savedState());
    const menu = await screen.findByRole('combobox', { name: 'Formation' });
    expect(menu.textContent?.trim()).toBe('2-2-1');

    await user.click(menu);
    expect(screen.getByRole('option', { name: '2-2-1' }).getAttribute('aria-selected')).toBe('true');
    await user.click(screen.getByRole('option', { name: '2-1-2' }));
    expect(menu.textContent?.trim()).toBe('2-1-2');
    expect(screen.queryByRole('listbox', { name: 'Formation' })).toBeNull();

    await user.keyboard('{Enter}{ArrowDown}{Enter}');
    expect(menu.textContent?.trim()).toBe('1-2-2');

    await user.keyboard('{Enter}{End}{Escape}');
    expect(screen.queryByRole('listbox', { name: 'Formation' })).toBeNull();
    expect(menu.textContent?.trim()).toBe('1-2-2');
  });

  it('dims formations the team can\'t take now and does not let them be chosen', async () => {
    const user = userEvent.setup();
    // Every forward has played: none can come in from the bench, so a third forward is impossible.
    show(savedState({ status: 'SUBS_OPEN', playedPlayerIds: F.map((p) => p.id) }));
    const menu = await screen.findByRole('combobox', { name: 'Formation' });

    await user.click(menu);
    const impossible = screen.getByRole('option', { name: '1-3-1' });
    expect(impossible.getAttribute('aria-disabled')).toBe('true');
    expect(screen.getByRole('option', { name: '2-1-2' }).getAttribute('aria-disabled')).toBeNull();
    await user.click(impossible);
    expect(menu.textContent?.trim()).toBe('2-2-1');
    expect(screen.queryByText(/not possible now/)).toBeNull();
  });

  it('dims starters who can\'t be captain now and does not let them be chosen', async () => {
    const user = userEvent.setup();
    show(savedState({ status: 'SUBS_OPEN', playedPlayerIds: [G[1]!.id] }));
    const menu = await screen.findByRole('combobox', { name: 'Captain' });

    await user.click(menu);
    const played = screen.getByRole('option', { name: new RegExp(`^G\\s*Player${G[1]!.id}$`) });
    expect(played.getAttribute('aria-disabled')).toBe('true');
    expect(screen.getByRole('option', { name: new RegExp(`^F\\s*Player${F[0]!.id}$`) }).getAttribute('aria-disabled')).toBeNull();
    await user.click(played);
    expect(menu.textContent).toContain(`Player${G[0]!.id}`);
  });

  it('picks the captain from the CAP menu, which lists the starting five', async () => {
    const user = userEvent.setup();
    const { drafts } = show(savedState());
    const menu = await screen.findByRole('combobox', { name: 'Captain' });

    await user.click(menu);
    const options = within(screen.getByRole('listbox', { name: 'Captain' })).getAllByRole('option');
    expect(options).toHaveLength(5);
    const next = options.find((o) => o.getAttribute('aria-selected') === 'false')!;
    const id = Number(/(\d+)\s*$/.exec(next.textContent!)![1]);
    await user.click(next);

    expect(screen.queryByRole('listbox', { name: 'Captain' })).toBeNull();
    expect(within(await courtToken(id)).getByLabelText('Captain')).toBeTruthy();
    expect(screen.getAllByLabelText('Captain').filter((el) => el.closest('[data-slot]'))).toHaveLength(1);
    await vi.waitFor(() => expect(drafts.at(-1)?.captainPlayerId).toBe(id));
  });

  it('opens the player card from the whole card, but not from ×', async () => {
    const user = userEvent.setup();
    show(savedState());
    const token = await courtToken(G[0]!.id);
    await user.click(within(token).getByTestId('token-plate'));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).toBeNull();

    const row = document.querySelector<HTMLElement>('[data-slot="11"]')!;
    await user.click(within(row).getByTestId('token-plate'));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Close' }));

    await user.click(within(row).getByRole('button', { name: /^Sell / }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getAllByText(/ sold\./).length).toBeGreaterThan(0);
  });

  it('flags a player who left the EuroLeague in the white box, who can still be sold but is not in the list', async () => {
    const user = userEvent.setup();
    const base = savedState();
    const gone = G[1]!;
    const teamState = savedState({ players: base.players.map((p) => (p.id === gone.id ? { ...p, active: false, availabilityStatus: 'OUT' as const, availability: 'Out' } : p)) });
    show(teamState);
    server.use(http.get(url('/api/public/market'), () => HttpResponse.json({ ...MARKET, players: MARKET.players.filter((p) => p.id !== gone.id) })));
    const token = await courtToken(gone.id);
    expect(within(token).getByTestId('inactive-flag').textContent).toBe('Inactive');
    expect(within(token).getByTestId('token-plate').textContent).not.toContain('8.0'); // no credits either
    expect(within(token).queryByText(/Availability/)).toBeNull(); // never "Ready"
    expect(within(token).queryByTestId('injury-badge')).toBeNull();
    expect(within(await courtToken(G[0]!.id)).queryByTestId('inactive-flag')).toBeNull();

    await user.click(within(token).getByRole('button', { name: /^Sell / }));
    expect(screen.getAllByText(/ sold\./).length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: new RegExp(`^Open Test Player${gone.id} player card`) })).toBeNull();
  });

  it('marks a player who is not Ready with the injury badge in the list, never a head coach', async () => {
    const hurt = player('C', 15, { availabilityStatus: 'OUT', availability: 'Out' });
    const coach = player('HC', 14, { availabilityStatus: 'OUT', availability: 'Out' });
    const fit = player('C', 13);
    MARKET.players.push(hurt, coach, fit);
    try {
      show(state());
      await screen.findByRole('button', { name: `Buy Player${hurt.id} for 15.0 credits` });
      const rows = within(screen.getByRole('list', { name: 'Player list' })).getAllByRole('listitem');
      expect(within(rows[0]!).getByTestId('injury-badge').textContent).toContain('Availability: Out');
      expect(within(rows[1]!).queryByTestId('injury-badge')).toBeNull();
      expect(within(rows[2]!).queryByTestId('injury-badge')).toBeNull();
    } finally {
      MARKET.players.splice(-3);
    }
  });

  it('shows the status and the injury comment in a tooltip on the injury badge: hover, keyboard focus and tap', async () => {
    const hurt = player('C', 15, { availabilityStatus: 'OUT', availability: 'Out', availabilityNote: 'Out indefinitely (knee)' });
    MARKET.players.push(hurt);
    try {
      show(state());
      await screen.findByRole('button', { name: `Buy Player${hurt.id} for 15.0 credits` });
      const row = within(screen.getByRole('list', { name: 'Player list' })).getAllByRole('listitem')[0]!;
      const badge = within(row).getByTestId('injury-badge');
      const tooltip = () => screen.queryByRole('tooltip');

      await fireEvent.pointerEnter(badge, { pointerType: 'mouse' });
      expect(tooltip()!.textContent).toMatch(/Out\s*Out indefinitely \(knee\)/);
      await fireEvent.keyDown(window, { key: 'Escape' });
      expect(tooltip()).toBeNull();

      const user = userEvent.setup();
      const open = within(row).getAllByRole('button')[0]!;
      for (let i = 0; i < 40 && document.activeElement !== open; i++) await user.tab();
      expect(document.activeElement).toBe(open);
      expect(tooltip()).not.toBeNull();
      await user.tab();
      expect(tooltip()).toBeNull();

      // Open by keyboard focus already: a tap keeps it, a second one closes it.
      await user.tab({ shift: true });
      expect(tooltip()).not.toBeNull();
      await fireEvent.pointerDown(badge, { pointerType: 'touch' });
      await fireEvent.click(badge);
      expect(tooltip()).not.toBeNull();
      await fireEvent.click(badge);
      expect(tooltip()).toBeNull();

      // A tap shows the status and leaves the card closed; a tap elsewhere closes it.
      await fireEvent.pointerDown(badge, { pointerType: 'touch' });
      await fireEvent.click(badge);
      expect(tooltip()).not.toBeNull();
      expect(screen.queryByRole('dialog')).toBeNull();
      await fireEvent.pointerDown(document.body, { pointerType: 'touch' });
      expect(tooltip()).toBeNull();
    } finally {
      MARKET.players.pop();
    }
  });

  it('filters by Turn with the T1 and T2 buttons, one or both, together with the position; with none on it shows all', async () => {
    MARKET.fixtures.RMB = [{ turn: 2, opponentTag: 'BAR', home: true }];
    try {
      show(state());
      const user = userEvent.setup();
      const list = await screen.findByRole('list', { name: 'Player list' });
      const listed = () => within(list).queryAllByRole('button', { name: /^Buy / }).map((b) => b.getAttribute('aria-label'));
      const buyLabels = (clubs: string[], players: MarketPlayer[]) => players.filter((p) => clubs.includes(p.teamCode)).map((p) => `Buy Player${p.id} for 8.0 credits`);
      await waitFor(() => expect(listed()).toHaveLength(15));
      const turns = within(screen.getByRole('group', { name: 'Turn' }));
      const first = turns.getByRole('button', { name: 'Turn 1' });
      const second = turns.getByRole('button', { name: 'Turn 2' });

      await user.click(first);
      expect(listed().sort()).toEqual(buyLabels(['OLY', 'PAN'], [...G, ...F, ...C]).sort());
      expect(first.getAttribute('aria-pressed')).toBe('true');

      // Both on: the clubs of either Turn, not those without a game.
      await user.click(second);
      expect([first, second].map((b) => b.getAttribute('aria-pressed'))).toEqual(['true', 'true']);
      expect(listed().sort()).toEqual(buyLabels(['OLY', 'PAN', 'RMB'], [...G, ...F, ...C]).sort());

      await user.click(first);
      expect(first.getAttribute('aria-pressed')).toBe('false');
      await user.click(within(screen.getByRole('group', { name: 'Position' })).getByRole('button', { name: 'G' }));
      expect(listed().sort()).toEqual(buyLabels(['RMB'], G).sort());

      await user.click(second);
      expect(listed().sort()).toEqual(buyLabels(CLUBS, G).sort());
    } finally {
      delete MARKET.fixtures.RMB;
    }
  });

  it('filters by several positions at once; with none on it shows every player but no coach', async () => {
    show(state());
    const user = userEvent.setup();
    const list = await screen.findByRole('list', { name: 'Player list' });
    const listed = () => within(list).queryAllByRole('button', { name: /^Buy / }).map((b) => b.getAttribute('aria-label')).sort();
    const buyLabels = (players: MarketPlayer[]) => players.map((p) => `Buy Player${p.id} for ${p.price!.toFixed(1)} credits`).sort();
    await waitFor(() => expect(listed()).toEqual(buyLabels([...G, ...F, ...C])));
    const chips = within(screen.getByRole('group', { name: 'Position' }));
    expect(chips.getAllByRole('button').map((b) => b.textContent)).toEqual(['G', 'F', 'C', 'HC']);

    await user.click(chips.getByRole('button', { name: 'G' }));
    await user.click(chips.getByRole('button', { name: 'HC' }));
    expect(chips.getAllByRole('button').map((b) => b.getAttribute('aria-pressed'))).toEqual(['true', 'false', 'false', 'true']);
    expect(listed()).toEqual(buyLabels([...G, ...HC]));

    await user.click(chips.getByRole('button', { name: 'G' }));
    expect(listed()).toEqual(buyLabels(HC));
    await user.click(chips.getByRole('button', { name: 'HC' }));
    expect(listed()).toEqual(buyLabels([...G, ...F, ...C]));
  });

  it('lists the players by credits, highest first, with their club, opponent, average and popularity', async () => {
    const top = player('C', 15, { avgScore: 21.4, pickedPct: 37 });
    MARKET.players.push(top);
    try {
      show(state());
      await screen.findByRole('button', { name: `Buy Player${top.id} for 15.0 credits` });
      const rows = within(screen.getByRole('list', { name: 'Player list' })).getAllByRole('listitem');
      expect(within(rows[0]!).getByRole('button', { name: `Buy Player${top.id} for 15.0 credits` })).toBeTruthy();
      expect(rows[0]!.textContent).toMatch(/Average fantasy points\s*21\.4\s*POP\s*Popularity\s*37%/);
      expect(screen.queryByLabelText('Sort by')).toBeNull();
    } finally {
      MARKET.players.pop();
    }
  });

  it.each([
    [0.8, '+0.8', '0.8 more than Round 4'],
    [-0.5, '−0.5', '0.5 less than Round 4'],
    [0, '0.0', 'same as Round 4'],
  ])('shows the change in credits since last Round (%s)', async (creditsChange, text, spoken) => {
    show(savedState({ creditsChange }));
    const change = await screen.findByTestId('credits-change');
    expect(change.querySelector('[aria-hidden="true"]')!.textContent).toBe(text);
    expect(within(change).getByText(spoken)).toBeTruthy();
  });

  it('names the Round and both totals in a tooltip on the credits change', async () => {
    const user = userEvent.setup();
    show(savedState({ creditsChange: 0.8 }));
    const change = await screen.findByTestId('credits-change');
    const tip = document.getElementById(change.getAttribute('aria-describedby')!)!;
    expect(tip.style.display).toBe('none');
    await user.hover(change);
    expect(tip.style.display).toBe('');
    expect(tip.textContent).toMatch(/^Round 4: \d+\.\d → \d+\.\d credits$/);
    await user.click(change);
    await user.keyboard('{Escape}');
    expect(tip.style.display).toBe('none');
  });

  it('lists the completed Rounds under the Round box, each a link to its page', async () => {
    const user = userEvent.setup();
    show(savedState({ playedRounds: [{ number: 4, points: 138.5, rank: 2 }, { number: 3, points: 80.2, rank: null }] }));
    const button = within(await screen.findByTestId('round-box')).getByRole('button', { name: /^5\s*: previous Rounds$/ });
    expect(button.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('list', { name: 'Rounds' })).toBeNull();
    await user.click(button);
    const links = within(screen.getByRole('list', { name: 'Rounds' })).getAllByRole('link');
    expect(links.map((l) => l.getAttribute('href'))).toEqual(['/team/7/round/4', '/team/7/round/3']);
    expect(links[0]!.textContent).toMatch(/Round 4\s*138\.5 FPT\s*2nd/);
    expect(links[1]!.textContent).toMatch(/Round 3\s*80\.2 FPT\s*–/);
    // Esc closes it and the focus is back on the button; so does a click elsewhere.
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('list', { name: 'Rounds' })).toBeNull();
    expect(document.activeElement).toBe(button);
    await user.click(button);
    await user.click(screen.getByRole('heading', { level: 1 }));
    expect(screen.queryByRole('list', { name: 'Rounds' })).toBeNull();
  });

  it('shows the Round as a plain box before the first Round is completed', async () => {
    show(state());
    const box = await screen.findByTestId('round-box');
    expect(box.textContent).toContain('5');
    expect(within(box).queryByRole('button')).toBeNull();
  });

  it('shows no change in credits without a Round to compare with', async () => {
    show(savedState());
    await screen.findByRole('region', { name: 'Team status' });
    expect(screen.queryByTestId('credits-change')).toBeNull();
  });

  it('refuses a buy the credits cannot cover, with a pop-up for 3 seconds', async () => {
    const user = userEvent.setup();
    const expensive = player('C', 120);
    MARKET.players.push(expensive);
    try {
      show(state());
      // His price is dimmed and opens his card; the card's Buy is refused.
      expect(await screen.findByRole('button', { name: `Buy Player${G[0]!.id} for 8.0 credits` })).toBeTruthy();
      await user.click(screen.getByRole('button', { name: `Player${expensive.id} costs 120.0 credits, more than you have left: open player card` }));
      await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Buy for 120.0 credits' }));
      const toast = screen.getByTestId('toast');
      expect(within(toast).getByText(`You can't buy Player${expensive.id}`)).toBeTruthy();
      expect(within(toast).getByText('Not enough credits: this player costs 120.0, you have 100.0 left.')).toBeTruthy();
      // The pop-up leaves by itself after 3 seconds.
      await waitFor(() => expect(screen.queryByTestId('toast')).toBeNull(), { timeout: 4000 });
      // Credits left stay at 100.0: nothing was bought.
      expect(within(screen.getByRole('region', { name: 'Team status' })).getByText('100.0')).toBeTruthy();
    } finally {
      MARKET.players.pop();
    }
  });

  it('swaps freely between Turns but never buys, and a player who has played only makes room', async () => {
    const user = userEvent.setup();
    const played = G[1]!.id; // a starting guard
    const { drafts } = show(savedState({ status: 'SUBS_OPEN', playedPlayerIds: [played] }));

    // The top bar says it; the trades of this Round stay in their box.
    const box = await screen.findByRole('region', { name: 'Team status' });
    expect(screen.queryByText(/Drag players to swap them/)).toBeNull();
    expect(within(box).getByText('Trades').nextElementSibling?.textContent?.replace(/\s+/g, ' ').trim()).toBe('0/ of 4');
    expect(screen.queryByRole('button', { name: 'Random team' })).toBeNull();
    expect((await screen.findByRole('button', { name: `Buy Player${G[5]!.id} for 8.0 credits` })).hasAttribute('disabled')).toBe(true);
    expect(screen.getAllByRole('button', { name: /^Sell / }).every((b) => b.hasAttribute('disabled'))).toBe(true);
    // A starter who has played can make room for a player who hasn't.
    const playedCard = screen.getAllByRole('button', { name: new RegExp(`^Open Test Player${played} player card`) })[0]!;
    expect(playedCard.closest('[data-slot]')!.classList.contains('token-grab')).toBe(true);

    // The card's Move to lists only the allowed places: other guards, the 6th man; never a forward's place.
    await user.click(screen.getAllByRole('button', { name: new RegExp(`^Open Test Player${G[0]!.id} player card`) })[0]!);
    await user.click(await screen.findByRole('button', { name: 'Substitute' }));
    expect(await screen.findByRole('heading', { name: 'Move to' })).toBeTruthy();
    const moves = screen.getAllByRole('button', { name: /swap with/ }).map((b) => b.textContent);
    expect(moves).toContain(`Bench G: swap with Player${G[3]!.id}`);
    expect(moves.some((m) => m?.startsWith('6th man'))).toBe(true);
    expect(moves.some((m) => / F: | C: /.test(m ?? ''))).toBe(false);
    // Trading places with the played guard on the court changes nothing: not offered.
    expect(moves).not.toContain(`Starter G: swap with Player${played}`);
    await user.click(screen.getByRole('button', { name: `Bench G: swap with Player${G[3]!.id}` }));
    expect(screen.getAllByText('Players swapped.').length).toBeGreaterThan(0);
    await vi.waitFor(() => expect(drafts).toHaveLength(1), { timeout: 3000 });
    const sent = drafts[0]!;
    expect(sent.slots.find((s) => s.playerId === G[3]!.id)?.role).toBe('STARTER');
    // The captain went to the bench: the incoming starter takes the armband.
    expect(sent.captainPlayerId).toBe(G[3]!.id);
  });

  it('shows a locked game read-only', async () => {
    show(savedState({ status: 'GAME_LOCKED' }));

    await screen.findByRole('region', { name: 'Team status' });
    expect(screen.queryByRole('button', { name: 'Save team' })).toBeNull();
    expect(document.querySelector('.token-grab')).toBeNull();
    // No × on the court, the bench or the coach.
    expect(document.querySelectorAll('[data-slot]')).toHaveLength(11);
    expect(document.querySelector('.sell-x')).toBeNull();
    // Captain, formation and Reset are gone, not just switched off.
    expect(screen.queryByRole('toolbar', { name: 'Court tools' })).toBeNull();
    expect(screen.queryByRole('combobox', { name: 'Captain' })).toBeNull();
  });

  it('asks a team that was never saved to wait for trades to open', async () => {
    show(state({ status: 'SUBS_OPEN' }));

    expect(await screen.findByText('You can pick your players when trades open.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Save team' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Random team' })).toBeNull();
  });
});

describe('team builder, Phase 6', () => {
  /** The saved team locked at Turn 1: the captain scored 30.0, F[0] didn't play, C[0] plays in a later Turn, the rest 2.0. */
  function lockedScores(): TeamScores {
    const draft = fullDraft(3);
    return {
      round: { number: 5, name: 'Round 5' },
      turns: [{ number: 1, status: 'LOCKED', score: 46, live: true }],
      current: {
        turnNumber: 1,
        live: true,
        total: 46,
        captainPlayerId: G[0]!.id,
        slots: draft.slots.map((s) => {
          const p = MARKET.players.find((x) => x.id === s.playerId)!;
          if (p.id === G[0]!.id) return { slot: s.slot, position: s.position, role: s.role, player: p, base: 15, points: 30, dnp: false, earlier: null, roundPoints: 30, roundDnp: false };
          if (p.id === F[0]!.id) return { slot: s.slot, position: s.position, role: s.role, player: p, base: null, points: 0, dnp: true, earlier: null, roundPoints: 0, roundDnp: true };
          if (p.id === C[0]!.id) return { slot: s.slot, position: s.position, role: s.role, player: p, base: null, points: null, dnp: false, earlier: null, roundPoints: null, roundDnp: false };
          return { slot: s.slot, position: s.position, role: s.role, player: p, base: 2, points: 2, dnp: false, earlier: null, roundPoints: 2, roundDnp: false };
        }),
      },
      roundScore: 46,
      roundRank: null,
      final: false,
      seasonScore: 312.4,
      globalRank: 61594,
    };
  }

  it('shows live points on the court while the game is locked', async () => {
    show(savedState({ status: 'GAME_LOCKED', playedPlayerIds: fullDraft(3).slots.map((s) => s.playerId!) }), lockedScores());

    const captain = await courtToken(G[0]!.id);
    await waitFor(() => expect(within(captain as HTMLElement).getByTestId('token-points').textContent).toContain('Round points: 30FPT'));
    expect(within((await courtToken(F[0]!.id)) as HTMLElement).getByTestId('token-points').textContent).toBe('Round points: 0FPT');
    // The team's live total takes the place of Credits.
    expect(screen.getByTestId('round-score').textContent).toBe('46.0');
    // His game hasn't tipped off: price, Turn and opponent stay, though the Turn is locked. No table of points under the bench.
    const center = (await courtToken(C[0]!.id)) as HTMLElement;
    expect(within(center).queryByTestId('token-points')).toBeNull();
    expect(within(center).queryByText('Played')).toBeNull();
    expect(screen.queryByRole('table', { name: /score/ })).toBeNull();
  });

  it('keeps asking for the points after the lock until the server has locked the Turn', async () => {
    // The dry run of 2026-12-17: the page asks at the lock second, before the tick has locked the Turn, so the first
    // answer has no live Turn; the 60 s re-read must still run and bring the points in without a reload.
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      let tickLocked = false;
      let asked = 0;
      show(savedState({ status: 'GAME_LOCKED' }));
      server.use(
        http.get(url('/api/userteams/7/scores'), () => {
          asked += 1;
          return HttpResponse.json(tickLocked ? lockedScores() : NO_SCORES);
        }),
      );
      await screen.findByRole('region', { name: 'Team status' });
      await waitFor(() => expect(asked).toBeGreaterThan(0));
      expect(screen.queryByTestId('token-points')).toBeNull();
      // The tick locks the Turn; the page learns it from its next re-read only.
      tickLocked = true;
      await vi.advanceTimersByTimeAsync(61_000);
      await waitFor(() => expect(screen.queryAllByTestId('token-points').some((t) => t.textContent?.includes('Round points: 30FPT'))).toBe(true));
    } finally {
      vi.useRealTimers();
    }
  });

  it('moves the FPT box and the player\'s points together while the games are on, without a reload', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const before = lockedScores();
      // The next live scores: the captain goes from 30.0 to 36.4, the team from 46.0 to 52.4.
      const slots = before.current!.slots.map((x) => (x.player?.id === G[0]!.id ? { ...x, base: 18.2, points: 36.4, roundPoints: 36.4 } : x));
      const after: TeamScores = { ...before, turns: [{ number: 1, status: 'LOCKED', score: 52.4, live: true }], current: { ...before.current!, total: 52.4, slots }, roundScore: 52.4 };
      let polled = false;
      show(savedState({ status: 'GAME_LOCKED' }));
      server.use(http.get(url('/api/userteams/7/scores'), () => HttpResponse.json(polled ? after : before)));

      const captain = (await courtToken(G[0]!.id)) as HTMLElement;
      await waitFor(() => expect(screen.getByTestId('round-score').textContent).toBe('46.0'));
      expect(within(captain).getByTestId('token-points').textContent).toContain('Round points: 30FPT');

      polled = true;
      await vi.advanceTimersByTimeAsync(60_000);
      await waitFor(() => expect(screen.getByTestId('round-score').textContent).toBe('52.4'));
      expect(within(captain).getByTestId('token-points').textContent).toContain('36.4');
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps a Turn 1 player\'s Round points on the court during Substitutions open; the others show their price', async () => {
    const scored = lockedScores();
    const turnOne = { ...scored, turns: [{ number: 1, status: 'COMPLETED' as const, score: 46, live: false }], current: { ...scored.current!, live: false } };
    show(savedState({ status: 'SUBS_OPEN', playedPlayerIds: [G[0]!.id] }), turnOne);

    const captain = await courtToken(G[0]!.id);
    await waitFor(() => expect(within(captain as HTMLElement).getByTestId('token-points').textContent).toContain('Round points: 30FPT'));
    // Only the player who has played and the coach (never in the played list) show points; the rest keep the price row.
    expect(screen.getAllByTestId('token-points')).toHaveLength(2);
    expect(within(document.querySelector('[data-slot="11"]') as HTMLElement).getByTestId('token-points').textContent).toBe('Round points: 2FPT');
    // The team's Round points so far have a box of their own.
    expect(screen.getByTestId('round-score').textContent).toBe('46.0');
    // It takes the place of Credits: nothing can be bought now.
    expect(within(screen.getByRole('region', { name: 'Team status' })).queryByText('Credits')).toBeNull();
  });

  it('halves a player\'s points, his and the team\'s, when a bench player who has not played replaces him', async () => {
    const user = userEvent.setup();
    const scored = lockedScores();
    const out = G[1]!.id; // a starting guard with 9 points in Turn 1
    const slots = scored.current!.slots.map((x) => (x.player?.id === out ? { ...x, base: 9, points: 9, roundPoints: 9 } : x));
    show(savedState({ status: 'SUBS_OPEN', playedPlayerIds: [out] }), { ...scored, current: { ...scored.current!, live: false, slots } });
    await waitFor(() => expect(screen.getByTestId('round-score').textContent).toBe('46.0'));

    await user.click(screen.getAllByRole('button', { name: new RegExp(`^Open Test Player${out} player card`) })[0]!);
    await user.click(await screen.findByRole('button', { name: 'Substitute' }));
    await user.click(await screen.findByRole('button', { name: `Bench G: swap with Player${G[3]!.id}` }));
    await waitFor(() => expect(screen.getByTestId('round-score').textContent).toBe('41.5'));
    expect(screen.getAllByTestId('token-points').some((t) => t.textContent?.includes('4.5'))).toBe(true);
  });

  it('takes the double from a captain who has played when the captaincy moves on', async () => {
    const user = userEvent.setup();
    const scored = lockedScores();
    show(savedState({ status: 'SUBS_OPEN', playedPlayerIds: [G[0]!.id], lockedCaptainId: G[0]!.id }), { ...scored, current: { ...scored.current!, live: false } });
    await waitFor(() => expect(screen.getByTestId('round-score').textContent).toBe('46.0'));

    await user.click(screen.getByRole('combobox', { name: 'Captain' }));
    await user.click(screen.getByRole('option', { name: new RegExp(`^F\\s*Player${F[0]!.id}$`) }));
    await waitFor(() => expect(screen.getByTestId('round-score').textContent).toBe('31.0'));
    // And back: he was captain at the lock.
    await user.click(screen.getByRole('combobox', { name: 'Captain' }));
    await user.click(screen.getByRole('option', { name: new RegExp(`^G\\s*Player${G[0]!.id}$`) }));
    await waitFor(() => expect(screen.getByTestId('round-score').textContent).toBe('46.0'));
  });

  it('stays read-only while the final scores are checked', async () => {
    show(savedState({ status: 'CHECK_LIVE_SCORES' }), lockedScores());

    await screen.findByRole('region', { name: 'Team status' });
    expect(screen.queryByRole('button', { name: 'Save team' })).toBeNull();
    expect(document.querySelector('.token-grab')).toBeNull();
    // The market keeps its Sell buttons, disabled; the court and bench show none.
    expect(screen.getAllByRole('button', { name: /^Sell / }).every((b) => b.hasAttribute('disabled'))).toBe(true);
  });

  it('follows the game status: a completed Turn opens substitutions without a reload', async () => {
    show(savedState({ status: 'CHECK_LIVE_SCORES' }), lockedScores());
    await screen.findByRole('region', { name: 'Team status' });
    expect(document.querySelector('.token-grab')).toBeNull();
    await gameStateRead();

    // Chris completes the Turn; the shared game state is read again (here: the tab comes back into view).
    server.use(
      http.get(url('/api/public/game-state'), () => HttpResponse.json({ status: 'SUBS_OPEN', statusChangedAt: null, round: null, turn: null, liveGames: 0, firstGame: null, sponsor: null })),
      http.get(url('/api/userteams/7'), () => HttpResponse.json(savedState({ status: 'SUBS_OPEN' }))),
    );
    // One event is enough: a read asked while the first one is still on its way is queued after it.
    document.dispatchEvent(new Event('visibilitychange'));
    await waitFor(() => expect(document.querySelector('.token-grab')).not.toBeNull(), { timeout: 3000 });
  });

  it('says so when the game moves on and drops unsaved changes (also without Redis)', async () => {
    const user = userEvent.setup();
    show(savedState({ status: 'SUBS_OPEN', draftsKept: false }));
    expect(await screen.findByText('Unsaved changes are lost if you leave this page.')).toBeTruthy();
    await user.click((await screen.findAllByRole('button', { name: new RegExp(`^Open Test Player${G[0]!.id} player card`) }))[0]!);
    await user.click(await screen.findByRole('button', { name: 'Substitute' }));
    await user.click(await screen.findByRole('button', { name: `Bench G: swap with Player${G[3]!.id}` }));
    expect(screen.getAllByText('Unsaved changes').length).toBeGreaterThan(0);

    // The Turn locks elsewhere (the server's game state); the page loads the team again, without the swap.
    server.use(
      http.get(url('/api/public/game-state'), () => HttpResponse.json({ status: 'GAME_LOCKED', statusChangedAt: null, round: null, turn: null, liveGames: 0, firstGame: null, sponsor: null })),
      http.get(url('/api/userteams/7'), () => HttpResponse.json(savedState({ status: 'GAME_LOCKED', draftsKept: false }))),
    );
    document.dispatchEvent(new Event('visibilitychange'));
    expect((await screen.findAllByText('The game moved on to Live games: your unsaved changes were dropped.')).length).toBeGreaterThan(0);
  });

  describe('the warning in the last 5 minutes before the lock', () => {
    const lockIn = (ms: number) => ({ turn: { number: 2, lockAt: new Date(Date.now() + ms).toISOString() } });
    async function swapGuards(user: ReturnType<typeof userEvent.setup>) {
      await user.click((await screen.findAllByRole('button', { name: new RegExp(`^Open Test Player${G[0]!.id} player card`) }))[0]!);
      await user.click(await screen.findByRole('button', { name: 'Substitute' }));
      await user.click(await screen.findByRole('button', { name: `Bench G: swap with Player${G[3]!.id}` }));
      expect(screen.getAllByText('Unsaved changes').length).toBeGreaterThan(0);
    }

    it('shows only with unsaved changes, and goes away after Save', async () => {
      const user = userEvent.setup();
      show(savedState({ status: 'SUBS_OPEN', ...lockIn(4 * 60_000) }));
      await courtToken(G[0]!.id);
      expect(screen.queryByTestId('lock-warning')).toBeNull();

      await swapGuards(user);
      expect(screen.getByTestId('lock-warning').textContent).toMatch(/Locks in 3:\d\d\.\s+Save your changes or they will be lost\./);
      expect(screen.getByText('Your team locks in less than 5 minutes. Save your changes or they will be lost.')).toBeTruthy();

      await user.click(screen.getByRole('button', { name: 'Save team' }));
      await waitFor(() => expect(screen.queryByTestId('lock-warning')).toBeNull());
    });

    it('stays away while the lock is more than 5 minutes off', async () => {
      const user = userEvent.setup();
      show(savedState({ status: 'SUBS_OPEN', ...lockIn(10 * 60_000) }));
      await swapGuards(user);
      expect(screen.queryByTestId('lock-warning')).toBeNull();
    });

    it('asks to complete a team that cannot be saved yet, and says so again in the last minute', async () => {
      const user = userEvent.setup();
      show(state(lockIn(50_000)));
      await user.click(await screen.findByRole('button', { name: `Buy Player${G[0]!.id} for 8.0 credits` }));
      expect(screen.getByTestId('lock-warning').textContent).toContain('Complete your team and save it, or your changes will be lost.');
      expect(screen.getByText('Your team locks in less than a minute. Complete your team and save it, or your changes will be lost.')).toBeTruthy();
    });
  });

  it('says so when a Save elsewhere replaces unsaved changes in the same window', async () => {
    const user = userEvent.setup();
    show(savedState({ status: 'SUBS_OPEN' }));
    await user.click((await screen.findAllByRole('button', { name: new RegExp(`^Open Test Player${G[0]!.id} player card`) }))[0]!);
    server.use(http.put(url('/api/userteams/7/draft'), () => HttpResponse.json({ error: 'Your team was changed elsewhere. Reload it.' }, { status: 409 })));
    await user.click(await screen.findByRole('button', { name: 'Substitute' }));
    await user.click(await screen.findByRole('button', { name: `Bench G: swap with Player${G[3]!.id}` }));
    expect((await screen.findAllByText('Your team changed on another page or device: your unsaved changes were dropped.', {}, { timeout: 3000 })).length).toBeGreaterThan(0);
  });

  it('turns read-only at the lock second without a reload', async () => {
    // Fake clock (still ticking, so requests resolve): the lock is a minute away, then the test jumps past it.
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const lockAt = new Date(Date.now() + 60_000).toISOString();
      show(savedState({ turn: { number: 1, lockAt } }));

      expect(await screen.findByRole('button', { name: 'Save team' })).toBeTruthy();
      expect(screen.getAllByRole('button', { name: /^Sell / }).length).toBeGreaterThan(0);
      await vi.advanceTimersByTimeAsync(61_000);
      await waitFor(() => expect(screen.queryByRole('button', { name: 'Save team' })).toBeNull());
      expect(screen.getAllByRole('button', { name: /^Sell / }).every((b) => b.hasAttribute('disabled'))).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('marks hot players and shows the Turn with home or away', async () => {
    const hot = { ...G[0]!, hot: true };
    const team = savedState();
    show({ ...team, players: team.players.map((p) => (p.id === hot.id ? hot : p)) });

    const token = await courtToken(hot.id);
    expect(within(token as HTMLElement).getByText(/ is on fire right now!$/)).toBeTruthy();
    // His club (PAN) plays away at OLY in Turn 1 (the market's fixtures).
    expect(hot.teamCode).toBe('PAN');
    expect(await within(token as HTMLElement).findByText('away at')).toBeTruthy();
    expect(within(token as HTMLElement).getByText('T1')).toBeTruthy();
    expect(within(token as HTMLElement).getByText('OLY')).toBeTruthy();
  });

  it('makes a starter captain and sells him from his card, and buys from the players list', async () => {
    const user = userEvent.setup();
    show(savedState());
    const open = async (id: number) => {
      await user.click((await screen.findAllByRole('button', { name: new RegExp(`Test Player${id}[ ,]`) }))[0]!);
      return screen.findByRole('dialog');
    };
    // My captain can be sold, not made captain again; a head coach has no Captain or Substitute.
    let dialog = await open(G[0]!.id);
    expect(within(dialog).queryByRole('button', { name: 'Captain' })).toBeNull();
    await user.click(within(dialog).getByRole('button', { name: 'Close' }));
    dialog = await open(HC[0]!.id);
    expect(within(dialog).queryByRole('button', { name: /^(Captain|Substitute)$/ })).toBeNull();
    await user.click(within(dialog).getByRole('button', { name: 'Close' }));

    dialog = await open(G[1]!.id);
    await user.click(within(dialog).getByRole('button', { name: 'Captain' }));
    expect(screen.getAllByText(`Player${G[1]!.id} is your captain.`).length).toBeGreaterThan(0);
    expect(screen.queryByRole('dialog')).toBeNull();

    dialog = await open(G[1]!.id);
    await user.click(within(dialog).getByRole('button', { name: 'Sell' }));
    expect(screen.getAllByText(new RegExp(`^Player${G[1]!.id} sold\\.`)).length).toBeGreaterThan(0);

    // In the players list: not mine, so the only action is Buy.
    const row = (await screen.findByRole('button', { name: `Buy Player${G[5]!.id} for 8.0 credits` })).closest('li')!;
    await user.click(within(row).getAllByRole('button')[0]!);
    dialog = await screen.findByRole('dialog');
    expect(within(dialog).queryByRole('button', { name: /^(Captain|Substitute|Sell)$/ })).toBeNull();
    await user.click(within(dialog).getByRole('button', { name: 'Buy for 8.0 credits' }));
    expect(screen.getAllByText(new RegExp(`^Player${G[5]!.id} bought\\.`)).length).toBeGreaterThan(0);
  });

  it('offers no sale or purchase from a card while trades are closed', async () => {
    const user = userEvent.setup();
    show(savedState({ status: 'SUBS_OPEN' }));
    const row = (await screen.findByRole('button', { name: `Buy Player${G[5]!.id} for 8.0 credits` })).closest('li')!;
    await user.click(within(row).getAllByRole('button')[0]!);
    expect(within(await screen.findByRole('dialog')).queryByRole('button', { name: /^(Buy|Trades)/ })).toBeNull();
  });

  it('marks a bench player who is not Ready with the injury badge, as on the court', async () => {
    const hurt = { ...G[3]!, availabilityStatus: 'DOUBTFUL' as const, availability: 'Doubtful' };
    const team = savedState();
    show({ ...team, players: team.players.map((p) => (p.id === hurt.id ? hurt : p)) });

    expect(within(await courtToken(hurt.id)).getByTestId('injury-badge')).toBeTruthy();
    expect(within(await courtToken(G[2]!.id)).queryByTestId('injury-badge')).toBeNull();
  });
});
