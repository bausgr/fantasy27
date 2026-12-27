import { describe, expect, it } from 'vitest';
import { EUROLEAGUE } from '../src/game/rules.js';
import {
  SLOT_LAYOUT,
  applyBuy,
  applyCaptain,
  applyFormation,
  applySell,
  applySwap,
  emptyDraft,
  evaluate,
  formationOf,
  randomFill,
  type Draft,
  type TeamContext,
  type TeamPlayer,
} from '../src/shared/team-rules.js';

// ---------------------------------------------------------------------------
// Fixtures: 6 guards, 6 forwards, 4 centers, 2 coaches across a few clubs.
// ---------------------------------------------------------------------------

const P = (id: number, position: TeamPlayer['position'], teamCode: string, price: number, active = true): TeamPlayer => ({
  id,
  position,
  teamCode,
  price,
  active,
});

const PLAYERS: TeamPlayer[] = [
  P(1, 'G', 'AAA', 10), P(2, 'G', 'BBB', 9), P(3, 'G', 'CCC', 8), P(4, 'G', 'DDD', 7), P(5, 'G', 'EEE', 6), P(6, 'G', 'AAA', 5),
  P(11, 'F', 'AAA', 10), P(12, 'F', 'BBB', 9), P(13, 'F', 'CCC', 8), P(14, 'F', 'DDD', 7), P(15, 'F', 'EEE', 6), P(16, 'F', 'AAA', 5),
  P(21, 'C', 'AAA', 10), P(22, 'C', 'BBB', 9), P(23, 'C', 'CCC', 8), P(24, 'C', 'DDD', 7),
  P(31, 'HC', 'AAA', 3), P(32, 'HC', 'BBB', 2),
  P(40, 'G', 'FFF', 4, false), // inactive
];
const players = new Map(PLAYERS.map((p) => [p.id, p]));

function ctx(over: Partial<TeamContext> = {}): TeamContext {
  return {
    status: 'TRADES_OPEN',
    saved: null,
    startBank: 100,
    roundBasePlayerIds: null,
    tradesLimit: null,
    maxPerClub: 4,
    formations: EUROLEAGUE.formations,
    players,
    played: new Set(),
    ...over,
  };
}

/** A full 2-2-1 team: G 1,2 start (3 is 6th man), F 11,12 start, C 21 starts; coach 31; captain 1. Cost 87 + 3 = 90. */
function fullDraft(): Draft {
  let d = emptyDraft();
  const ids: Record<number, number> = { 1: 1, 2: 2, 3: 3, 4: 4, 5: 11, 6: 12, 7: 13, 8: 14, 9: 21, 10: 22, 11: 31 };
  d = { ...d, slots: d.slots.map((s) => ({ ...s, playerId: ids[s.slot] ?? null })) };
  return { ...d, captainPlayerId: 1 };
}

/** The same team, saved, with the bank left after buying it from 100. */
function savedCtx(over: Partial<TeamContext> = {}): TeamContext {
  const d = fullDraft();
  return ctx({
    saved: { slots: d.slots, captainPlayerId: d.captainPlayerId },
    startBank: 100 - evaluateCost(d),
    roundBasePlayerIds: d.slots.map((s) => s.playerId!).filter(Boolean),
    tradesLimit: 4,
    ...over,
  });
}

function evaluateCost(d: Draft): number {
  return d.slots.reduce((sum, s) => sum + (s.playerId ? players.get(s.playerId)!.price! : 0), 0);
}

const slotOf = (d: Draft, playerId: number) => d.slots.find((s) => s.playerId === playerId)!;
const codes = (d: Draft, c: TeamContext) => evaluate(d, c).errors.map((e) => e.code);

function ok<T extends { ok: boolean }>(r: T): Extract<T, { ok: true }> {
  if (!r.ok) throw new Error(`expected ok, got ${JSON.stringify(r)}`);
  return r as Extract<T, { ok: true }>;
}

// ---------------------------------------------------------------------------

describe('slot layout and empty draft', () => {
  it('matches the competition squad: 4 G, 4 F, 2 C and the coach in slot 11', () => {
    const count = (pos: string) => SLOT_LAYOUT.filter((s) => s.position === pos).length;
    expect(count('G')).toBe(EUROLEAGUE.squad.G);
    expect(count('F')).toBe(EUROLEAGUE.squad.F);
    expect(count('C')).toBe(EUROLEAGUE.squad.C);
    expect(count('HC')).toBe(EUROLEAGUE.squad.HC);
    expect(SLOT_LAYOUT.at(-1)).toEqual({ slot: 11, position: 'HC' });
  });

  it('starts as an empty 2-2-1 with one 6th man, four on the bench and the coach slot', () => {
    const d = emptyDraft();
    expect(d.slots.every((s) => s.playerId === null)).toBe(true);
    expect(formationOf(d.slots)).toBe('2-2-1');
    const roles = d.slots.map((s) => s.role);
    expect(roles.filter((r) => r === 'STARTER')).toHaveLength(5);
    expect(roles.filter((r) => r === 'SIXTH')).toHaveLength(1);
    expect(roles.filter((r) => r === 'BENCH')).toHaveLength(4);
    expect(d.slots[10]!.role).toBe('COACH');
  });
});

describe('evaluate', () => {
  it('a new team pays its picks from the budget and has unlimited trades', () => {
    const r = evaluate(fullDraft(), ctx());
    expect(r.bank).toBe(10);
    expect(r.tradesLeft).toBeNull();
    expect(r.complete).toBe(true);
    expect(r.errors).toEqual([]);
  });

  it('is incomplete with an empty slot or without a captain', () => {
    const d = fullDraft();
    expect(evaluate({ ...d, captainPlayerId: null }, ctx()).complete).toBe(false);
    expect(evaluate(ok(applySell(d, 31, ctx())).draft, ctx()).complete).toBe(false);
  });

  it('rejects a bank below 0', () => {
    expect(codes(fullDraft(), ctx({ startBank: 75 }))).toContain('BANK');
  });

  it('keeps tenths exact (no floating drift)', () => {
    const cheap = new Map(players);
    cheap.set(1, { ...players.get(1)!, price: 0.1 });
    cheap.set(2, { ...players.get(2)!, price: 0.2 });
    let d = emptyDraft();
    d = ok(applyBuy(d, 1, ctx({ players: cheap, startBank: 0.3 }))).draft;
    d = ok(applyBuy(d, 2, ctx({ players: cheap, startBank: 0.3 }))).draft;
    expect(evaluate(d, ctx({ players: cheap, startBank: 0.3 })).bank).toBe(0);
  });

  it('rejects unknown, inactive, duplicate and wrong-position picks', () => {
    const d = emptyDraft();
    const put = (slot: number, playerId: number): Draft => ({
      ...d,
      slots: d.slots.map((s) => (s.slot === slot ? { ...s, playerId } : s)),
    });
    expect(codes(put(1, 999), ctx())).toContain('UNKNOWN_PLAYER');
    expect(codes(put(1, 40), ctx())).toContain('INACTIVE_PLAYER');
    expect(codes(put(5, 1), ctx())).toContain('WRONG_POSITION');
    const twice = { ...put(1, 1), slots: put(1, 1).slots.map((s) => (s.slot === 2 ? { ...s, playerId: 1 } : s)) };
    expect(codes(twice, ctx())).toContain('DUPLICATE');
  });

  it('lets a held player stay after he becomes inactive', () => {
    const inactive = new Map(players);
    inactive.set(4, { ...players.get(4)!, active: false });
    expect(codes(fullDraft(), savedCtx({ players: inactive }))).toEqual([]);
  });

  it('keeps a held player in a slot of his position: no moving players across positions through the API', () => {
    // Guard 4 (bench, slot 4) and forward 14 (bench, slot 8) trade slots: same players, same roles, wrong positions.
    const d = fullDraft();
    const crossed = { ...d, slots: d.slots.map((s) => (s.slot === 4 ? { ...s, playerId: 14 } : s.slot === 8 ? { ...s, playerId: 4 } : s)) };
    expect(codes(crossed, savedCtx())).toEqual(['WRONG_POSITION', 'WRONG_POSITION']);
    expect(codes(crossed, savedCtx({ status: 'SUBS_OPEN' }))).toContain('WRONG_POSITION');
  });

  it('lets a held player stay in his saved slot after his position changes', () => {
    const moved = new Map(players);
    moved.set(4, { ...players.get(4)!, position: 'F' });
    expect(codes(fullDraft(), savedCtx({ players: moved }))).toEqual([]);
  });

  it('rejects a 5th player from one club, but not the coach', () => {
    let d = emptyDraft();
    for (const id of [1, 6, 11, 16]) d = ok(applyBuy(d, id, ctx())).draft; // 4 from AAA
    expect(ok(applyBuy(d, 31, ctx())).draft.slots[10]!.playerId).toBe(31); // AAA coach is fine
    const fifth = { ...d, slots: d.slots.map((s) => (s.slot === 9 ? { ...s, playerId: 21 } : s)) };
    expect(codes(fifth, ctx())).toContain('MAX_PER_CLUB');
  });

  it('does not block a swap in a club that was already over the limit', () => {
    // Five AAA players: the 5th came to the club by a transfer, after the team was saved.
    const at: Record<number, number> = { 1: 1, 2: 6, 5: 11, 6: 16, 9: 21 };
    const base = emptyDraft();
    const d = { ...base, slots: base.slots.map((s) => ({ ...s, playerId: at[s.slot] ?? null })) };
    const saved = { slots: d.slots, captainPlayerId: null };
    const c = ctx({ saved, startBank: 50, roundBasePlayerIds: [1, 6, 11, 16, 21], tradesLimit: 4 });
    expect(codes(d, c)).not.toContain('MAX_PER_CLUB');
  });

  it('counts a trade for each new player bought, not for sales or buy-backs', () => {
    const c = savedCtx();
    let d = fullDraft();
    d = ok(applySell(d, 4, c)).draft;
    expect(evaluate(d, c).tradesUsed).toBe(0); // a sale alone counts nothing
    d = ok(applyBuy(d, 5, c)).draft;
    expect(evaluate(d, c).tradesUsed).toBe(1);
    d = ok(applySell(d, 5, c)).draft;
    d = ok(applyBuy(d, 4, c)).draft; // buy back a player from the Round base
    expect(evaluate(d, c).tradesUsed).toBe(0);
  });

  it('allows selling more than the limit as long as the buys stay within it', () => {
    const c = savedCtx({ tradesLimit: 1 });
    let d = fullDraft();
    d = ok(applySell(d, 3, c)).draft;
    d = ok(applySell(d, 4, c)).draft;
    d = ok(applyBuy(d, 5, c)).draft;
    expect(applyBuy(d, 6, c).ok).toBe(false); // a 2nd new player is over the limit
    d = ok(applyBuy(d, 4, c)).draft; // buying back is free
    expect(evaluate(d, c)).toMatchObject({ tradesUsed: 1, tradesLeft: 0, complete: true, errors: [] });
  });

  it('rejects buys over the trade limit, unless trades are unlimited', () => {
    const c = savedCtx({ tradesLimit: 0 });
    const d = ok(applySell(fullDraft(), 4, c)).draft;
    const bought = { ...d, slots: d.slots.map((s) => (s.slot === 4 ? { ...s, playerId: 5 } : s)) };
    expect(codes(bought, c)).toContain('TRADES_LIMIT');
    expect(codes(bought, savedCtx({ tradesLimit: null }))).toEqual([]);
  });

  it('prices sales and buys at today\'s prices', () => {
    const risen = new Map(players);
    risen.set(4, { ...players.get(4)!, price: 9 }); // bought at 7, now 9
    const c = savedCtx({ players: risen, startBank: 24 });
    const d = ok(applySell(fullDraft(), 4, c)).draft;
    expect(evaluate(d, c).bank).toBe(33);
  });

  it('rejects any change while the game is locked', () => {
    const c = savedCtx({ status: 'GAME_LOCKED' });
    expect(codes(fullDraft(), c)).toEqual([]);
    const moved = { ...fullDraft(), captainPlayerId: 2 };
    expect(codes(moved, c)).toContain('LOCKED');
  });

  it('rejects trades while substitutions are open', () => {
    const c = savedCtx({ status: 'SUBS_OPEN' });
    const sold = { ...fullDraft(), slots: fullDraft().slots.map((s) => (s.slot === 4 ? { ...s, playerId: null } : s)) };
    expect(codes(sold, c)).toContain('TRADES_CLOSED');
  });

  it('lets a new team pick players only while trades are open', () => {
    expect(codes(emptyDraft(), ctx({ status: 'SUBS_OPEN' }))).toEqual([]);
    expect(codes(fullDraft(), ctx({ status: 'SUBS_OPEN' }))).toContain('PICKING_CLOSED');
    expect(codes(fullDraft(), ctx({ status: 'GAME_LOCKED' }))).toContain('PICKING_CLOSED');
  });

  it('rejects a starting five that is not an allowed formation', () => {
    const d = fullDraft();
    const bad = { ...d, slots: d.slots.map((s) => (s.slot === 9 ? { ...s, role: 'BENCH' as const } : s.slot === 4 ? { ...s, role: 'STARTER' as const } : s)) };
    expect(formationOf(bad.slots)).toBe('3-2-0');
    expect(codes(bad, ctx())).toContain('FORMATION');
  });

  it('rejects roles that break the squad shape', () => {
    const d = fullDraft();
    const twoSixth = { ...d, slots: d.slots.map((s) => (s.slot === 4 ? { ...s, role: 'SIXTH' as const } : s)) };
    expect(codes(twoSixth, ctx())).toContain('SHAPE');
  });

  it('requires the captain to be a starter', () => {
    expect(codes({ ...fullDraft(), captainPlayerId: 3 }, ctx())).toContain('CAPTAIN');
  });

  it('never moves a player who has played up from the bench', () => {
    const c = savedCtx({ status: 'SUBS_OPEN', played: new Set([4]) });
    const d = fullDraft();
    const moved = { ...d, slots: d.slots.map((s) => (s.slot === 2 ? { ...s, role: 'BENCH' as const } : s.slot === 4 ? { ...s, role: 'STARTER' as const } : s)) };
    expect(codes(moved, c)).toContain('PLAYED_MOVED');
  });

  it('moves the captaincy from a player who has played, never to one (except back to the captain at the last lock)', () => {
    expect(codes({ ...fullDraft(), captainPlayerId: 2 }, savedCtx({ status: 'SUBS_OPEN', played: new Set([1]) }))).toEqual([]);
    expect(codes({ ...fullDraft(), captainPlayerId: 2 }, savedCtx({ status: 'SUBS_OPEN', played: new Set([2]), lockedCaptainId: 2 }))).toEqual([]);
    expect(codes({ ...fullDraft(), captainPlayerId: 2 }, savedCtx({ status: 'SUBS_OPEN', played: new Set([2]) }))).toContain('CAPTAIN_PLAYED');
    expect(codes({ ...fullDraft(), captainPlayerId: 2 }, savedCtx({ status: 'SUBS_OPEN' }))).toEqual([]);
  });
});

describe('applyBuy', () => {
  it('puts the player in the first empty slot of his position, or the slot asked for', () => {
    const d = ok(applyBuy(emptyDraft(), 1, ctx())).draft;
    expect(slotOf(d, 1).slot).toBe(1);
    const d2 = ok(applyBuy(d, 2, ctx(), 4)).draft;
    expect(slotOf(d2, 2).slot).toBe(4);
  });

  it('makes the first starter bought the captain', () => {
    expect(ok(applyBuy(emptyDraft(), 1, ctx())).draft.captainPlayerId).toBe(1);
  });

  it('refuses a player the team cannot afford, with the amounts', () => {
    const r = applyBuy(emptyDraft(), 1, ctx({ startBank: 9.5 }));
    expect(r).toMatchObject({ ok: false, error: { code: 'BANK' } });
    if (!r.ok) expect(r.error.message).toBe('Not enough credits: this player costs 10.0, you have 9.5 left.');
  });

  it('refuses when no slot of his position is free', () => {
    expect(applyBuy(fullDraft(), 5, ctx())).toMatchObject({ ok: false, error: { code: 'NO_SLOT' } });
  });

  it('refuses a slot of another position', () => {
    expect(applyBuy(emptyDraft(), 1, ctx(), 5)).toMatchObject({ ok: false, error: { code: 'WRONG_POSITION' } });
  });

  it('refuses buys while substitutions are open', () => {
    const c = savedCtx({ status: 'SUBS_OPEN' });
    const d = { ...fullDraft(), slots: fullDraft().slots.map((s) => (s.slot === 4 ? { ...s, playerId: null } : s)) };
    expect(applyBuy(d, 5, c)).toMatchObject({ ok: false, error: { code: 'TRADES_CLOSED' } });
  });
});

describe('applySell', () => {
  it('empties the slot in place and drops the captaincy', () => {
    const d = ok(applySell(fullDraft(), 1, savedCtx())).draft;
    expect(d.slots[0]).toMatchObject({ slot: 1, role: 'STARTER', playerId: null });
    expect(d.captainPlayerId).toBeNull();
  });

  it('refuses while substitutions are open or the game is locked', () => {
    expect(applySell(fullDraft(), 4, savedCtx({ status: 'SUBS_OPEN' })).ok).toBe(false);
    expect(applySell(fullDraft(), 4, savedCtx({ status: 'GAME_LOCKED' })).ok).toBe(false);
  });
});

describe('applySwap', () => {
  it('swaps a starter with a bench player of the same position, free of charge', () => {
    const c = savedCtx({ status: 'SUBS_OPEN' });
    const d = ok(applySwap(fullDraft(), 2, 4, c)).draft; // G2 starter <-> G4 bench
    expect(slotOf(d, 2).role).toBe('BENCH');
    expect(slotOf(d, 4).role).toBe('STARTER');
    expect(evaluate(d, c)).toMatchObject({ tradesUsed: 0, errors: [] });
  });

  it('hands the captaincy to the player who takes the captain\'s place', () => {
    const d = ok(applySwap(fullDraft(), 1, 4, savedCtx())).draft;
    expect(d.captainPlayerId).toBe(4);
  });

  it('refuses a starter swap across positions (that is a formation change)', () => {
    expect(applySwap(fullDraft(), 2, 7, savedCtx())).toMatchObject({ ok: false, error: { code: 'SWAP_POSITION' } });
  });

  it('lets any bench player become the 6th man', () => {
    const d = ok(applySwap(fullDraft(), 3, 10, savedCtx({ status: 'SUBS_OPEN' }))).draft; // 6th man G3 <-> bench C22
    expect(slotOf(d, 22).role).toBe('SIXTH');
    expect(slotOf(d, 3).role).toBe('BENCH');
  });

  it('changes only the two places involved', () => {
    const before = fullDraft();
    const d = ok(applySwap(before, 2, 4, savedCtx({ status: 'SUBS_OPEN' }))).draft;
    expect(d.slots.map((s) => s.role)).toEqual(before.slots.map((s) => s.role));
    expect(d.slots.filter((s, i) => s.playerId !== before.slots[i]!.playerId).map((s) => s.slot)).toEqual([2, 4]);
  });

  it('refuses to bring in a player who has played this Round', () => {
    const c = savedCtx({ status: 'SUBS_OPEN', played: new Set([4]) });
    expect(applySwap(fullDraft(), 2, 4, c)).toMatchObject({ ok: false, error: { code: 'PLAYED_MOVED' } });
  });

  it('lets a bench player who has not played replace a starter or the 6th man who has', () => {
    const c = savedCtx({ status: 'SUBS_OPEN', played: new Set([2, 3]) });
    const d = ok(applySwap(fullDraft(), 2, 4, c)).draft;
    expect(slotOf(d, 4).role).toBe('STARTER');
    expect(slotOf(d, 2).role).toBe('BENCH');
    const sixth = ok(applySwap(fullDraft(), 3, 10, c)).draft; // any position for the 6th man
    expect(slotOf(sixth, 22).role).toBe('SIXTH');
    expect(slotOf(sixth, 3).role).toBe('BENCH');
    // Undone before saving; a captain who has played hands the captaincy to the player who replaces him.
    expect(ok(applySwap(d, 2, 4, c)).draft.slots).toEqual(fullDraft().slots);
    expect(ok(applySwap(fullDraft(), 1, 4, savedCtx({ status: 'SUBS_OPEN', played: new Set([1]) }))).draft.captainPlayerId).toBe(4);
  });

  it('lets a saved swap be undone up to the role at the last lock, not after it', () => {
    const swapped = ok(applySwap(fullDraft(), 2, 4, savedCtx({ status: 'SUBS_OPEN' }))).draft;
    const saved = { slots: swapped.slots, captainPlayerId: swapped.captainPlayerId };
    const c = savedCtx({ status: 'SUBS_OPEN', played: new Set([2]), saved });
    expect(applySwap(swapped, 2, 4, { ...c, lockedRoles: new Map([[2, 'STARTER']]) }).ok).toBe(true);
    expect(applySwap(swapped, 2, 4, { ...c, lockedRoles: new Map([[2, 'BENCH']]) })).toMatchObject({ ok: false, error: { code: 'PLAYED_MOVED' } });
  });

  it('lets two starters of one position trade places on the court (roles and captain unchanged)', () => {
    const d = ok(applySwap(fullDraft(), 1, 2, savedCtx({ status: 'SUBS_OPEN' }))).draft; // G1 starter <-> G2 starter
    expect(slotOf(d, 1)).toMatchObject({ slot: 2, role: 'STARTER' });
    expect(slotOf(d, 2)).toMatchObject({ slot: 1, role: 'STARTER' });
    expect(d.captainPlayerId).toBe(fullDraft().captainPlayerId);
  });

  it('refuses the same role across positions', () => {
    expect(applySwap(fullDraft(), 1, 5, savedCtx())).toMatchObject({ ok: false, error: { code: 'SWAP_POSITION' } }); // G1 <-> F11 starters
  });

  it('refuses while the game is locked, and the coach', () => {
    expect(applySwap(fullDraft(), 2, 4, savedCtx({ status: 'GAME_LOCKED' })).ok).toBe(false);
    expect(applySwap(fullDraft(), 1, 11, savedCtx()).ok).toBe(false); // the coach slot never swaps
  });
});

describe('applyFormation', () => {
  it('changes the shape with the fewest moves: the 6th man steps in when he fits', () => {
    // 2-2-1 -> 1-3-1: one guard out, one forward in. The 6th man is a guard, so a bench forward comes in.
    const d = ok(applyFormation(fullDraft(), '1-3-1', savedCtx())).draft;
    expect(formationOf(d.slots)).toBe('1-3-1');
    expect(d.slots.filter((s) => s.role === 'SIXTH')).toHaveLength(1);
    expect(d.slots.filter((s) => s.role === 'BENCH')).toHaveLength(4);
    expect(slotOf(d, 1).role).toBe('STARTER'); // the captain stays
  });

  it('works between Turns, keeping a captain who has played', () => {
    const c = savedCtx({ status: 'SUBS_OPEN', played: new Set([1]) });
    const d = ok(applyFormation(fullDraft(), '1-3-1', c)).draft;
    expect(slotOf(d, 1).role).toBe('STARTER');
    expect(slotOf(d, 2).role).not.toBe('STARTER');
  });

  it('benches a starter who has played when the shape needs it, but never brings one in', () => {
    const d = ok(applyFormation(fullDraft(), '1-3-1', savedCtx({ status: 'SUBS_OPEN', played: new Set([1, 2]) }))).draft;
    expect(slotOf(d, 2).role).toBe('BENCH');
    const forwards = fullDraft().slots.filter((s) => s.position === 'F').map((s) => s.playerId!);
    expect(applyFormation(fullDraft(), '1-3-1', savedCtx({ status: 'SUBS_OPEN', played: new Set(forwards) }))).toMatchObject({ ok: false, error: { code: 'PLAYED_MOVED' } });
  });

  it('refuses an unknown formation', () => {
    expect(applyFormation(fullDraft(), '5-0-0', savedCtx())).toMatchObject({ ok: false, error: { code: 'FORMATION' } });
  });
});

describe('applyCaptain', () => {
  it('accepts a starter only', () => {
    expect(ok(applyCaptain(fullDraft(), 2, savedCtx())).draft.captainPlayerId).toBe(2);
    expect(applyCaptain(fullDraft(), 3, savedCtx())).toMatchObject({ ok: false, error: { code: 'CAPTAIN' } });
  });

  it('replaces a captain who has played, but not with a player who has', () => {
    expect(ok(applyCaptain(fullDraft(), 2, savedCtx({ status: 'SUBS_OPEN', played: new Set([1]) }))).draft.captainPlayerId).toBe(2);
    const c = savedCtx({ status: 'SUBS_OPEN', played: new Set([1, 2]) });
    expect(applyCaptain(fullDraft(), 2, c)).toMatchObject({ ok: false, error: { code: 'CAPTAIN_PLAYED' } });
  });
});

describe('randomFill', () => {
  const seq = (seed: number) => () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;

  it('fills every empty slot within the budget and the club limit, and picks a captain', () => {
    for (const seed of [1, 7, 42, 99]) {
      const c = ctx({ startBank: 90 });
      const d = ok(randomFill(emptyDraft(), c, seq(seed))).draft;
      const r = evaluate(d, c);
      expect(r.errors).toEqual([]);
      expect(r.complete).toBe(true);
      expect(r.bank).toBeGreaterThanOrEqual(0);
    }
  });

  it('keeps the players already picked', () => {
    const start = ok(applyBuy(emptyDraft(), 1, ctx())).draft;
    const d = ok(randomFill(start, ctx(), seq(3))).draft;
    expect(slotOf(d, 1).slot).toBe(1);
  });

  it('is only for a team in its first Round, while trades are open', () => {
    expect(randomFill(fullDraft(), savedCtx(), seq(1)).ok).toBe(false);
    expect(randomFill(emptyDraft(), ctx({ status: 'SUBS_OPEN' }), seq(1)).ok).toBe(false);
  });

  it('always leaves enough for the rest: with the price of the cheapest squad it finds that squad', () => {
    const cheapest = [3, 4, 5, 6, 13, 14, 15, 16, 23, 24, 32]; // 26 + 26 + 15 + 2 = 69
    const ids = (d: Draft) => d.slots.map((s) => s.playerId!).sort((x, y) => x - y);
    for (let seed = 1; seed <= 25; seed++) {
      const d = ok(randomFill(emptyDraft(), ctx({ startBank: 69 }), seq(seed))).draft;
      expect(ids(d)).toEqual(cheapest);
      expect(randomFill(emptyDraft(), ctx({ startBank: 68.9 }), seq(seed))).toMatchObject({ ok: false, error: { code: 'BANK' } });
    }
    // One picked already, dearer than the cheapest guard he replaces (10 for 8): 2 credits more are needed.
    const start = (startBank: number) => ok(applyBuy(emptyDraft(), 1, ctx({ startBank }))).draft;
    expect(ids(ok(randomFill(start(71), ctx({ startBank: 71 }), seq(1))).draft)).toEqual([1, ...cheapest.slice(1)]);
    expect(randomFill(start(70.9), ctx({ startBank: 70.9 }), seq(1)).ok).toBe(false);
  });

  it('says so when the budget cannot fill the squad', () => {
    expect(randomFill(emptyDraft(), ctx({ startBank: 20 }), seq(1))).toMatchObject({ ok: false, error: { code: 'BANK' } });
  });
});
