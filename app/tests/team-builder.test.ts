import { render, screen, within } from '@testing-library/vue';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { createPinia, setActivePinia } from 'pinia';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { emptyDraft, SLOT_LAYOUT, type Draft, type Evaluation, type Position, type Role } from '@shared/team-rules';
import type { Market, MarketPlayer, UserteamState } from '@shared/userteams';
import TeamPage from '~/pages/team/[teamId].vue';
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
const MARKET: Market = { season: 'E2026', round: { number: 5, name: 'Round 5' }, fixtures: { OLY: [{ turn: 1, opponentCode: 'PAN', home: true }] }, players: [...G, ...F, ...C, ...HC] };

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
    team: { id: 7, teamNumber: 1, name: 'Galis Fans', favouriteTeamCode: 'OLY', bank: 100, value: 100, saved: false, budget: 100, version: 0, joinedRoundNumber: null },
    saved: emptyDraft(0),
    roundBase: null,
    status: 'TRADES_OPEN',
    round: { id: 5, number: 5, name: 'Round 5', unlimitedTrades: false },
    turn: { number: 1, lockAt: null },
    tradesLimit: null,
    maxPerClub: 4,
    formations: ['2-2-1', '2-1-2', '1-2-2', '3-1-1', '1-3-1', '3-2-0', '2-3-0'],
    playedPlayerIds: [],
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
    team: { id: 7, teamNumber: 1, name: 'Galis Fans', favouriteTeamCode: 'OLY', bank: 12, value: 100, saved: true, budget: 100, version: 3, joinedRoundNumber: 4 },
    saved,
    roundBase: saved,
    tradesLimit: 4,
    evaluation: evaluation({ bank: 12, tradesLeft: 4, complete: true }),
    players: MARKET.players.filter((p) => saved.slots.some((s) => s.playerId === p.id)),
    ...over,
  });
}

function show(teamState: UserteamState) {
  const drafts: Draft[] = [];
  const saves: Draft[] = [];
  server.use(
    http.get(url('/api/userteams'), () => HttpResponse.json({ items: [], maxTeams: 2, newTeamBudget: 100, roundsPlayed: 0, joiningRound: null, budget: 100, lateJoinPerRound: 0.3, maxPerClub: 4 })),
    http.get(url('/api/userteams/7'), () => HttpResponse.json(teamState)),
    http.get(url('/api/public/market'), () => HttpResponse.json(MARKET)),
    http.put(url('/api/userteams/7/draft'), async ({ request }) => {
      drafts.push((await request.json()) as Draft);
      return HttpResponse.json({ evaluation: evaluation(), players: [] });
    }),
    http.delete(url('/api/userteams/7/draft'), () => new HttpResponse(null, { status: 204 })),
    http.post(url('/api/userteams/7/save'), async ({ request }) => {
      saves.push((await request.json()) as Draft);
      return HttpResponse.json({ version: 1, evaluation: evaluation({ complete: true }) });
    }),
    http.get(url('/api/health'), () => new HttpResponse(null, { status: 200, headers: { 'Set-Cookie': `csrf_token=${'c'.repeat(43)}; Path=/` } })),
  );
  document.cookie = `csrf_token=${'c'.repeat(43)}; path=/`;
  render(TeamPage, { global: { plugins: [createPinia()] } });
  return { drafts, saves };
}

describe('team builder', () => {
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
    expect(screen.getAllByRole('button', { name: `Sell Player${G[0]!.id} for 8.0 credits` }).length).toBeGreaterThan(0);
    await vi.waitFor(() => expect(drafts.at(-1)?.slots.some((s) => s.playerId === G[0]!.id)).toBe(true), { timeout: 3000 });

    await user.click(screen.getByRole('button', { name: 'Random team' }));
    expect(within(status).getByText('12.0')).toBeTruthy();
    expect(save.hasAttribute('disabled')).toBe(false);
    await user.click(save);
    await vi.waitFor(() => expect(saves).toHaveLength(1));
    expect(saves[0]!.slots.every((s) => s.playerId !== null)).toBe(true);
    expect(saves[0]!.captainPlayerId).not.toBeNull();
  });

  it('refuses a buy the credits cannot cover', async () => {
    const user = userEvent.setup();
    const expensive = player('C', 120);
    MARKET.players.push(expensive);
    try {
      show(state());
      await user.click(await screen.findByRole('button', { name: `Buy Player${expensive.id} for 120.0 credits` }));
      expect(screen.getAllByText('Not enough credits: this player costs 120.0, you have 100.0 left.').length).toBeGreaterThan(0);
      // Credits left and team value both stay at 100.0: nothing was bought.
      expect(within(screen.getByRole('region', { name: 'Team status' })).getAllByText('100.0')).toHaveLength(2);
    } finally {
      MARKET.players.pop();
    }
  });

  it('swaps freely between Turns but never buys, and keeps players who have played in place', async () => {
    const user = userEvent.setup();
    const played = G[1]!.id; // a starting guard
    const { drafts } = show(savedState({ status: 'SUBS_OPEN', playedPlayerIds: [played] }));

    expect(await screen.findByText(/Substitutions open\./)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Random team' })).toBeNull();
    expect((await screen.findByRole('button', { name: `Buy Player${G[5]!.id} for 8.0 credits` })).hasAttribute('disabled')).toBe(true);
    expect(screen.getAllByRole('button', { name: /^Sell / }).every((b) => b.hasAttribute('disabled'))).toBe(true);
    expect(screen.queryByRole('button', { name: `Swap Player${played}` })).toBeNull();

    // A starting guard for a bench guard: fine. A starting guard for a bench forward: refused.
    await user.click(screen.getByRole('button', { name: `Swap Player${G[0]!.id}` }));
    await user.click(screen.getByRole('button', { name: `Swap Player${F[3]!.id}` }));
    expect(screen.getAllByText(/A starter can only swap with a player of the same position/).length).toBeGreaterThan(0);
    await user.click(screen.getByRole('button', { name: `Swap Player${G[0]!.id}` }));
    await user.click(screen.getByRole('button', { name: `Swap Player${G[3]!.id}` }));
    expect(screen.getAllByText('Players swapped.').length).toBeGreaterThan(0);
    await vi.waitFor(() => expect(drafts).toHaveLength(1), { timeout: 3000 });
    const sent = drafts[0]!;
    expect(sent.slots.find((s) => s.playerId === G[3]!.id)?.role).toBe('STARTER');
    // The captain went to the bench: the incoming starter takes the armband.
    expect(sent.captainPlayerId).toBe(G[3]!.id);
  });

  it('shows a locked game read-only', async () => {
    show(savedState({ status: 'GAME_LOCKED' }));

    expect(await screen.findByText(/Game locked\./)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Save team' })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Swap / })).toBeNull();
    expect(screen.getByRole('button', { name: 'CAP' }).hasAttribute('disabled')).toBe(true);
  });

  it('asks a team that was never saved to wait for trades to open', async () => {
    show(state({ status: 'SUBS_OPEN' }));

    expect(await screen.findByText('You can pick your players when trades open.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Save team' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Random team' })).toBeNull();
  });
});
