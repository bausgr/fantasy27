// The season simulation's managers (src/sim/decide.ts): every decision goes through the shared team rules, so
// whatever they decide must evaluate with no errors. Pure: no database.
import { describe, expect, it } from 'vitest';
import { createRandom, formFrom, initialTeam, swapTeam, tradeTeam, type Form } from '../src/sim/decide.js';
import { applyBuy, applySell, emptyDraft, evaluate, type Draft, type Position, type Slot, type TeamContext, type TeamPlayer, type TeamStatus } from '../src/shared/team-rules.js';

const FORMATIONS = ['2-2-1', '1-2-2', '2-1-2', '1-3-1', '3-1-1'];
const CLUBS = ['AAA', 'BBB', 'CCC', 'DDD', 'EEE', 'FFF'];

/** 6 clubs, each with 3 G, 3 F, 2 C and a coach; prices from 4.0 to 12.0. Ids: club index * 100 + n. */
function market(): TeamPlayer[] {
  const players: TeamPlayer[] = [];
  CLUBS.forEach((club, c) => {
    const add = (n: number, position: Position) =>
      players.push({ id: c * 100 + n, position, teamCode: club, price: 4 + ((c * 7 + n * 3) % 9), active: true });
    [1, 2, 3].forEach((n) => add(n, 'G'));
    [4, 5, 6].forEach((n) => add(n, 'F'));
    [7, 8].forEach((n) => add(n, 'C'));
    add(9, 'HC');
  });
  return players;
}

function ctxFor(status: TeamStatus, players: TeamPlayer[], saved: Draft | null, opts: Partial<TeamContext> = {}): TeamContext {
  const ids = (d: Draft | null) => (d ? d.slots.map((s) => s.playerId).filter((id): id is number => id !== null) : null);
  return {
    status,
    saved: saved ? { slots: saved.slots, captainPlayerId: saved.captainPlayerId } : null,
    startBank: saved ? 10 : 100,
    roundBasePlayerIds: ids(saved),
    tradesLimit: saved ? 4 : null,
    maxPerClub: 4,
    formations: FORMATIONS,
    players: new Map(players.map((p) => [p.id, p])),
    played: new Set(),
    ...opts,
  };
}

/** A valid saved team built with the managers' own first pick. */
function savedTeam(players: TeamPlayer[], seed = 1): Draft {
  const first = initialTeam(emptyDraft(3), ctxFor('TRADES_OPEN', players, null), createRandom(seed));
  return first.draft;
}

const formOf = (players: TeamPlayer[], score: (p: TeamPlayer) => number): Form => new Map(players.map((p) => [p.id, score(p)]));
const ids = (d: Draft) => d.slots.map((s) => s.playerId).filter((id): id is number => id !== null);

describe('createRandom', () => {
  it('repeats with the same seed and stays in [0, 1)', () => {
    const a = createRandom(27);
    const b = createRandom(27);
    const xs = Array.from({ length: 50 }, () => a());
    expect(xs).toEqual(Array.from({ length: 50 }, () => b()));
    expect(xs.every((x) => x >= 0 && x < 1)).toBe(true);
  });
});

describe('formFrom', () => {
  it('is the last Round score, 0 for a player who did not play though his club did, else 1.1 × price', () => {
    const players = [
      { id: 1, position: 'G' as const, teamCode: 'AAA', price: 10, active: true },
      { id: 2, position: 'G' as const, teamCode: 'AAA', price: 10, active: true },
      { id: 3, position: 'G' as const, teamCode: 'BBB', price: 10, active: true },
      { id: 4, position: 'G' as const, teamCode: 'BBB', price: null, active: false },
    ];
    const form = formFrom(players, new Map([[1, 17.5]]), new Set([2]));
    expect([...form.entries()]).toEqual([
      [1, 17.5],
      [2, 0],
      [3, 11],
      [4, 0],
    ]);
  });
});

describe('initialTeam', () => {
  it('fills a valid team within budget', () => {
    const players = market();
    const ctx = ctxFor('TRADES_OPEN', players, null);
    const result = initialTeam(emptyDraft(0), ctx, createRandom(5));
    const evaluation = evaluate(result.draft, ctx);
    expect(evaluation.errors).toEqual([]);
    expect(evaluation.complete).toBe(true);
    expect(evaluation.bank).toBeGreaterThanOrEqual(0);
    expect(FORMATIONS).toContain(evaluation.formation);
  });

  it('gives the same team for the same seed', () => {
    const players = market();
    const ctx = ctxFor('TRADES_OPEN', players, null);
    expect(initialTeam(emptyDraft(0), ctx, createRandom(9)).draft).toEqual(initialTeam(emptyDraft(0), ctx, createRandom(9)).draft);
  });
});

describe('tradeTeam', () => {
  const players = market();
  const saved = savedTeam(players);
  const weak = formOf(players, (p) => (ids(saved).includes(p.id) ? 0 : 20));

  it('uses at most tradesLimit trades and keeps the bank >= 0', () => {
    for (let seed = 1; seed <= 30; seed++) {
      const ctx = ctxFor('TRADES_OPEN', players, saved);
      const result = tradeTeam(saved, ctx, weak, players, createRandom(seed));
      const evaluation = evaluate(result.draft, ctx);
      expect(evaluation.errors).toEqual([]);
      expect(evaluation.complete).toBe(true);
      expect(evaluation.tradesUsed).toBeLessThanOrEqual(4);
      expect(result.trades).toBe(evaluation.tradesUsed);
      expect(evaluation.bank).toBeGreaterThanOrEqual(0);
    }
  });

  it('makes a random number of trades: none up to the limit, and no more than 4', () => {
    const made = new Set<number>();
    for (let seed = 1; seed <= 60; seed++) made.add(tradeTeam(saved, ctxFor('TRADES_OPEN', players, saved), weak, players, createRandom(seed)).trades);
    expect([...made].sort()).toEqual([0, 1, 2, 3, 4]);
  });

  /** The saved team after buying `n` new players this Round (the Round's base stays the saved team). */
  const after = (n: number): Draft => {
    let draft = saved;
    const ctx = ctxFor('TRADES_OPEN', players, saved, { startBank: 100 });
    for (const slot of saved.slots.slice(0, n)) {
      const sold = applySell(draft, slot.playerId!, ctx);
      if (!sold.ok) throw new Error('the sale was refused');
      const buy = players.filter((p) => p.position === slot.position && !ids(saved).includes(p.id)).map((p) => applyBuy(sold.draft, p.id, ctx, slot.slot));
      const bought = buy.find((r) => r.ok);
      if (!bought?.ok) throw new Error('nobody could be bought');
      draft = bought.draft;
    }
    return draft;
  };

  it.each([[1, 3], [3, 1], [4, 0]])('with %i trades used this Round it makes at most %i more', (used, left) => {
    const now = after(used);
    const ctx = ctxFor('TRADES_OPEN', players, now, { roundBasePlayerIds: ids(saved) });
    expect(evaluate(now, ctx).tradesUsed).toBe(used);
    const form = formOf(players, (p) => (ids(now).includes(p.id) ? 0 : 20));
    const made = new Set<number>();
    for (let seed = 1; seed <= 40; seed++) {
      const result = tradeTeam(now, ctx, form, players, createRandom(seed));
      const evaluation = evaluate(result.draft, ctx);
      expect(evaluation.errors).toEqual([]);
      expect(evaluation.complete).toBe(true);
      expect(evaluation.tradesUsed).toBeLessThanOrEqual(4);
      expect(ids(result.draft).filter((id) => !ids(now).includes(id))).toHaveLength(result.trades);
      made.add(result.trades);
    }
    expect(Math.max(...made)).toBe(left);
  });

  it('can change more than 4 players while trades are unlimited', () => {
    const ctx = ctxFor('TRADES_OPEN', players, saved, { tradesLimit: null });
    const made: number[] = [];
    for (let seed = 1; seed <= 40; seed++) {
      const result = tradeTeam(saved, ctx, weak, players, createRandom(seed));
      expect(evaluate(result.draft, ctx)).toMatchObject({ errors: [], complete: true });
      made.push(result.trades);
    }
    expect(Math.max(...made)).toBeGreaterThan(4);
    expect(Math.min(...made)).toBe(0);
  });

  it('also swaps in some teams, not in others', () => {
    const starters = saved.slots.filter((s) => s.role === 'STARTER').map((s) => s.playerId!);
    const form = formOf(players, (p) => (starters.includes(p.id) ? 1 : 20));
    const swaps: number[] = [];
    for (let seed = 1; seed <= 30; seed++) {
      const ctx = ctxFor('TRADES_OPEN', players, saved);
      const result = tradeTeam(saved, ctx, form, players, createRandom(seed));
      expect(evaluate(result.draft, ctx)).toMatchObject({ errors: [], complete: true });
      swaps.push(result.swaps);
    }
    expect(swaps.some((n) => n > 0)).toBe(true);
    expect(swaps.some((n) => n === 0)).toBe(true);
  });

  it('never buys an inactive or unpriced player', () => {
    const blocked = players.map((p) => (ids(saved).includes(p.id) ? p : p.id % 2 === 0 ? { ...p, active: false } : { ...p, price: null }));
    // Leave one priced, active player per position so a trade is still possible.
    const open = new Set<number>();
    for (const pos of ['G', 'F', 'C', 'HC']) open.add(blocked.find((p) => p.position === pos && !ids(saved).includes(p.id))!.id);
    const pool = blocked.map((p) => (open.has(p.id) ? { ...players.find((q) => q.id === p.id)! } : p));
    for (let seed = 1; seed <= 20; seed++) {
      const ctx = ctxFor('TRADES_OPEN', pool, saved);
      const result = tradeTeam(saved, ctx, weak, pool, createRandom(seed));
      const bought = ids(result.draft).filter((id) => !ids(saved).includes(id));
      for (const id of bought) expect(open.has(id)).toBe(true);
      expect(evaluate(result.draft, ctx).errors).toEqual([]);
    }
  });

  it('sells an inactive player it holds first, when it trades', () => {
    const gone = ids(saved).find((id) => players.find((p) => p.id === id)!.position === 'G')!;
    const pool = players.map((p) => (p.id === gone ? { ...p, active: false } : p));
    let sold = 0;
    for (let seed = 1; seed <= 20; seed++) {
      const ctx = ctxFor('TRADES_OPEN', pool, saved);
      const result = tradeTeam(saved, ctx, formOf(pool, () => 10), pool, createRandom(seed));
      if (result.trades > 0) {
        expect(ids(result.draft)).not.toContain(gone);
        sold += 1;
      }
    }
    expect(sold).toBeGreaterThan(0);
  });

  it('never goes above maxPerClub', () => {
    for (let seed = 1; seed <= 20; seed++) {
      const ctx = ctxFor('TRADES_OPEN', players, saved, { maxPerClub: 2 });
      const result = tradeTeam(saved, ctx, weak, players, createRandom(seed));
      const before = new Map<string, number>();
      const after = new Map<string, number>();
      for (const [set, map] of [[ids(saved), before], [ids(result.draft), after]] as const) {
        for (const id of set) {
          const p = players.find((q) => q.id === id)!;
          if (p.position !== 'HC') map.set(p.teamCode, (map.get(p.teamCode) ?? 0) + 1);
        }
      }
      for (const [club, n] of after) expect(n <= 2 || n <= (before.get(club) ?? 0)).toBe(true);
    }
  });

  it('keeps a team over the club limit after a switch', () => {
    // Five of the saved court players now play for one club (a mid-season switch): the team stays valid.
    const court = saved.slots.filter((s) => s.position !== 'HC').slice(0, 5).map((s) => s.playerId!);
    const switched = players.map((p) => (court.includes(p.id) ? { ...p, teamCode: 'AAA' } : p));
    for (let seed = 1; seed <= 20; seed++) {
      const ctx = ctxFor('TRADES_OPEN', switched, saved);
      const result = tradeTeam(saved, ctx, weak, switched, createRandom(seed));
      expect(evaluate(result.draft, ctx).errors).toEqual([]);
      expect(evaluate(result.draft, ctx).complete).toBe(true);
    }
  });
});

describe('swapTeam', () => {
  const players = market();
  const saved = savedTeam(players, 4);
  const role = (d: Draft, id: number) => d.slots.find((s) => s.playerId === id)!.role;

  it('never moves a player in ctx.played up and stays valid', () => {
    const played = new Set(ids(saved).filter((_, i) => i % 2 === 0));
    for (let seed = 1; seed <= 30; seed++) {
      const ctx = ctxFor('SUBS_OPEN', players, saved, { played });
      const form = formOf(players, (p) => (p.id * 37) % 23);
      const result = swapTeam(saved, ctx, form, createRandom(seed));
      expect(evaluate(result.draft, ctx).errors).toEqual([]);
      expect(evaluate(result.draft, ctx).complete).toBe(true);
      for (const id of played) if (role(result.draft, id) !== role(saved, id)) expect(role(result.draft, id)).not.toBe('STARTER');
      expect(new Set(ids(result.draft))).toEqual(new Set(ids(saved)));
    }
  });

  it('benches a starter who played badly, and keeps one who played well', () => {
    const starter = saved.slots.find((s) => s.role === 'STARTER' && s.playerId !== saved.captainPlayerId && saved.slots.some((b) => b.role === 'BENCH' && b.position === s.position))!;
    const ctx = ctxFor('SUBS_OPEN', players, saved, { played: new Set([starter.playerId!]) });
    const form = formOf(players, () => 10);
    const rolesAfter = (points: number) =>
      Array.from({ length: 20 }, (_, i) => role(swapTeam(saved, ctx, form, createRandom(i + 1), new Map([[starter.playerId!, points]])).draft, starter.playerId!));
    expect(rolesAfter(0).some((r) => r !== 'STARTER')).toBe(true);
    expect(rolesAfter(30).every((r) => r === 'STARTER')).toBe(true);
  });

  it('leaves the lineup of some teams as it is', () => {
    const starters = saved.slots.filter((s) => s.role === 'STARTER').map((s) => s.playerId!);
    const form = formOf(players, (p) => (starters.includes(p.id) ? 1 : 30));
    const results = Array.from({ length: 30 }, (_, i) => swapTeam(saved, ctxFor('SUBS_OPEN', players, saved), form, createRandom(i + 1)));
    const same = results.filter((r) => r.moves === 0);
    expect(same.length).toBeGreaterThan(5);
    expect(same.length).toBeLessThan(25);
    for (const r of same) expect(r.draft).toEqual(saved);
  });

  it('brings a better unplayed bench player in for a poor unplayed starter, within the rules', () => {
    const starters = saved.slots.filter((s) => s.role === 'STARTER').map((s) => s.playerId!);
    const bench = saved.slots.filter((s) => s.role === 'SIXTH' || s.role === 'BENCH').map((s) => s.playerId!);
    const form = formOf(players, (p) => (starters.includes(p.id) ? 1 : bench.includes(p.id) ? 30 : 0));
    let swaps = 0;
    for (let seed = 1; seed <= 10; seed++) {
      const ctx = ctxFor('SUBS_OPEN', players, saved);
      const result = swapTeam(saved, ctx, form, createRandom(seed));
      swaps += result.swaps;
      const after: Slot[] = result.draft.slots;
      // Every starter still stands at his own position (6th man and bench may be any position).
      for (const s of after.filter((x) => x.role === 'STARTER')) expect(players.find((p) => p.id === s.playerId)!.position).toBe(s.position);
    }
    expect(swaps).toBeGreaterThan(0);
  });
});
