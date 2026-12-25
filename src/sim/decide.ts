// The season simulation's managers (Chris, 2026-12-18): how a simulated team picks, trades and swaps. Pure: every
// move goes through the shared team rules (src/shared/team-rules.ts), so a decision can never be a team a real
// player couldn't save. A move the rules refuse is skipped and counted. The runner (run.ts) saves the result with
// the app's own save code.
import {
  applyBuy,
  applyCaptain,
  applyFormation,
  applySell,
  applySwap,
  evaluate,
  formationOf,
  randomFill,
  type Draft,
  type MoveResult,
  type TeamContext,
  type TeamPlayer,
} from '../shared/team-rules.js';

export type Random = () => number;

/** A seeded random in [0, 1) (mulberry32), so a run can be repeated. */
export function createRandom(seed: number): Random {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/** A shuffled copy (Fisher–Yates). */
export function shuffle<T>(rand: Random, items: readonly T[]): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

export function pick<T>(rand: Random, items: readonly T[]): T {
  if (items.length === 0) throw new Error('pick from an empty list');
  return items[Math.floor(rand() * items.length)]!;
}

/** Player id → score in the last completed Round (missing = 0, a DNP or no Round yet). */
export type Form = ReadonlyMap<number, number>;

/**
 * What a manager goes by: each player's score in the last completed Round (`scored`); 0 for a player who did not play
 * though his club did (`didNotPlay`); otherwise 1.1 × price, the score that keeps his price (Round 1, or no game).
 */
export function formFrom(players: readonly TeamPlayer[], scored: ReadonlyMap<number, number>, didNotPlay: ReadonlySet<number>): Form {
  return new Map(players.map((p) => [p.id, scored.get(p.id) ?? (didNotPlay.has(p.id) ? 0 : (p.price ?? 0) * 1.1)]));
}

export interface Decision {
  draft: Draft;
  /** Moves the rules accepted. */
  moves: number;
  /** Moves the rules refused (skipped). */
  refused: number;
  /** New players bought in this decision. */
  trades: number;
  /** Swaps made. */
  swaps: number;
}

/** How many teams also swap (or, while substitutions are open, move at all): the others keep their lineup. */
const SWAP_CHANCE = 0.5;

const formOf = (form: Form, id: number | null) => (id === null ? 0 : (form.get(id) ?? 0));
const playerIds = (d: Draft) => d.slots.map((s) => s.playerId).filter((id): id is number => id !== null);

/** Applies a move, counting it; the draft stays as it was when the rules refuse. */
function tally(state: { draft: Draft; moves: number; refused: number }, result: MoveResult): boolean {
  if (result.ok) {
    state.draft = result.draft;
    state.moves += 1;
    return true;
  }
  state.refused += 1;
  return false;
}

/** Makes one of the best starters (by form, a random one of the top `top`) the captain. */
function chooseCaptain(state: { draft: Draft; moves: number; refused: number }, ctx: TeamContext, form: Form, rand: Random, top: number) {
  const starters = state.draft.slots
    .filter((s) => s.role === 'STARTER' && s.playerId !== null && !ctx.played.has(s.playerId))
    .map((s) => s.playerId!)
    .sort((a, b) => formOf(form, b) - formOf(form, a));
  if (starters.length === 0) return;
  const captain = pick(rand, starters.slice(0, top));
  if (captain !== state.draft.captainPlayerId) tally(state, applyCaptain(state.draft, captain, ctx));
}

/** A formation other than today's, sometimes. */
function maybeFormation(state: { draft: Draft; moves: number; refused: number }, ctx: TeamContext, rand: Random, chance: number) {
  if (rand() >= chance) return;
  const options = ctx.formations.filter((f) => f !== formationOf(state.draft.slots));
  if (options.length > 0) tally(state, applyFormation(state.draft, pick(rand, options), ctx));
}

function finish(original: Draft, state: { draft: Draft; moves: number; refused: number }, ctx: TeamContext, made: { trades?: number; swaps?: number } = {}): Decision {
  const evaluation = evaluate(state.draft, ctx);
  // The rules never accept a move that adds an error, so this only guards against a draft that was invalid already.
  if (evaluation.errors.length > 0 || !evaluation.complete) {
    return { draft: original, moves: 0, refused: state.refused + 1, trades: 0, swaps: 0 };
  }
  return { draft: state.draft, moves: state.moves, refused: state.refused, trades: made.trades ?? 0, swaps: made.swaps ?? 0 };
}

/** A new team's first pick: a random team, a random allowed formation, a random starter as captain. */
export function initialTeam(draft: Draft, ctx: TeamContext, rand: Random): Decision {
  const state = { draft, moves: 0, refused: 0 };
  tally(state, randomFill(state.draft, ctx, rand));
  maybeFormation(state, ctx, rand, 1);
  chooseCaptain(state, ctx, new Map(), rand, 5);
  return finish(draft, state, ctx);
}

/**
 * Trades open: a random number of trades, from none to all the team has left this Round (the whole team while they
 * are unlimited). Each sells one of the weakest players (inactive ones first) and buys a player of the same position,
 * at random among the 8 best in form it can afford and the rules accept; a sale nobody can replace is undone. Then
 * sometimes a new formation, for some teams swaps, and a captain among the best starters.
 */
export function tradeTeam(draft: Draft, ctx: TeamContext, form: Form, market: readonly TeamPlayer[], rand: Random): Decision {
  const state = { draft, moves: 0, refused: 0 };
  const left = evaluate(draft, ctx).tradesLeft ?? draft.slots.length;
  const count = Math.floor(rand() * (left + 1));
  let trades = 0;
  const inactive = (id: number) => {
    const p = ctx.players.get(id);
    return !p || !p.active || p.price === null;
  };
  const toSell = playerIds(draft)
    .sort((a, b) => Number(inactive(b)) - Number(inactive(a)) || formOf(form, a) - formOf(form, b))
    .slice(0, count);
  const selling = new Set(toSell); // not bought back in the same decision
  const available = market.filter((p) => p.active && p.price !== null && !selling.has(p.id)).sort((a, b) => formOf(form, b.id) - formOf(form, a.id));

  for (const out of toSell) {
    const before = state.draft;
    const position = ctx.players.get(out)?.position ?? draft.slots.find((s) => s.playerId === out)?.position;
    if (!tally(state, applySell(state.draft, out, ctx))) continue;
    const bank = evaluate(state.draft, ctx).bank;
    const inTeam = new Set(playerIds(state.draft));
    const options = available.filter((p) => p.position === position && !inTeam.has(p.id) && p.price! <= bank);
    // The 8 best in random order first, then the rest by form.
    const order = shuffle(rand, options.slice(0, 8)).concat(options.slice(8));
    let bought = false;
    for (const p of order) {
      const slot = before.slots.find((s) => s.playerId === out)?.slot;
      const result = applyBuy(state.draft, p.id, ctx, slot);
      if (result.ok) {
        tally(state, result);
        bought = true;
        trades += 1;
        break;
      }
    }
    if (!bought) {
      state.refused += 1;
      state.draft = before; // nobody to replace him: keep him
      state.moves -= 1;
    }
  }
  maybeFormation(state, ctx, rand, 0.2);
  const swaps = rand() < SWAP_CHANCE ? swapWeakStarters(state, ctx, form) : 0;
  chooseCaptain(state, ctx, form, rand, 3);
  return finish(draft, state, ctx, { trades, swaps });
}

/**
 * Each starter in the team's bottom third swaps with the best unplayed 6th man or bench player who is in better form
 * and the rules accept. The number of swaps made.
 */
function swapWeakStarters(state: { draft: Draft; moves: number; refused: number }, ctx: TeamContext, form: Form): number {
  let swaps = 0;
  const before = state.draft.slots;
  const court = before.filter((s) => s.position !== 'HC' && s.playerId !== null);
  const ranked = [...court].sort((a, b) => formOf(form, a.playerId) - formOf(form, b.playerId));
  const poor = new Set(ranked.slice(0, Math.ceil(ranked.length / 3)).map((s) => s.playerId!));

  for (const starterId of before.filter((s) => s.role === 'STARTER').map((s) => s.playerId!)) {
    if (!poor.has(starterId)) continue;
    const starter = state.draft.slots.find((s) => s.playerId === starterId);
    if (!starter || starter.role !== 'STARTER') continue;
    const bench = state.draft.slots
      .filter((s) => (s.role === 'SIXTH' || s.role === 'BENCH') && s.playerId !== null && !ctx.played.has(s.playerId))
      .filter((s) => formOf(form, s.playerId) > formOf(form, starterId))
      .sort((a, b) => formOf(form, b.playerId) - formOf(form, a.playerId));
    for (const candidate of bench) {
      if (tally(state, applySwap(state.draft, starter.slot, candidate.slot, ctx))) {
        swaps += 1;
        break;
      }
    }
  }
  return swaps;
}

/**
 * Substitutions open: some teams keep their lineup; the others swap their weak starters (swapWeakStarters) and
 * sometimes name a new captain among the unplayed starters. One who has played is judged by his points this Round
 * (`soFar`, 0 = didn't play), the others by form; a captain who has played gives the captaincy away only after a
 * poor game (below 10).
 */
export function swapTeam(draft: Draft, ctx: TeamContext, lastForm: Form, rand: Random, soFar: ReadonlyMap<number, number> = new Map()): Decision {
  const form: Form = new Map([...lastForm, ...[...ctx.played].map((id) => [id, soFar.get(id) ?? 0] as const)]);
  const state = { draft, moves: 0, refused: 0 };
  if (rand() >= SWAP_CHANCE) return finish(draft, state, ctx);
  const swaps = swapWeakStarters(state, ctx, form);
  const captain = state.draft.captainPlayerId;
  const keeps = captain !== null && ctx.played.has(captain) && formOf(form, captain) >= 10;
  if (!keeps && rand() < 0.3) chooseCaptain(state, ctx, form, rand, 3);
  return finish(draft, state, ctx, { swaps });
}
