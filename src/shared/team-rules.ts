// Team rules for Classic mode: one pure module shared by the server (draft and save checks) and the player app
// (every move applied at once on the page). No Prisma, no I/O. The server always re-checks with the same code.
//
// The rules (Chris, 2026-12-11):
// - Credits are a bank: a buy takes the player's current price, a sale gives his current price back. Never below 0.
// - Trades open: buy and sell. A trade = a new player bought (one not in the team at the start of the Round);
//   sales and buy-backs count nothing. A new team has unlimited trades in its first Round.
// - Substitutions open: no trades. Swaps, formation and captain are free (Chris, 2026-12-24): a player who hasn't
//   played yet can take the place of one who has. The one who has played then counts from his new place for the whole
//   Round (bench = half his points) and can't move back up, except to undo a change made since the last lock.
//   The captaincy can move to any starter who hasn't played, also from a captain who has: his points of the Round then
//   count without the double.
// - Live games and Check results (Phase 6): nothing changes. A team that has never been saved picks its
//   players only while trades are open.

export type Position = 'G' | 'F' | 'C' | 'HC';
export type Role = 'STARTER' | 'SIXTH' | 'BENCH' | 'COACH';
export type TeamStatus = 'TRADES_OPEN' | 'GAME_LOCKED' | 'CHECK_LIVE_SCORES' | 'SUBS_OPEN';

/** The two statuses in which no team changes at all (games on, or their scores being checked). */
export const isLockedStatus = (status: string): boolean => status === 'GAME_LOCKED' || status === 'CHECK_LIVE_SCORES';

export interface Slot {
  /** 1–11: 1–4 guards, 5–8 forwards, 9–10 centers, 11 head coach. */
  slot: number;
  position: Position;
  role: Role;
  playerId: number | null;
}

export interface Draft {
  slots: Slot[];
  captainPlayerId: number | null;
  /** The userteam version the draft started from (Save answers 409 when it no longer matches). */
  baseVersion: number;
}

/** What the rules need to know about a game player. */
export interface TeamPlayer {
  id: number;
  position: Position;
  teamCode: string;
  /** Current price in credits (one decimal); null when the admin has not priced him. */
  price: number | null;
  active: boolean;
}

export interface SavedTeam {
  slots: Slot[];
  captainPlayerId: number | null;
}

export interface TeamContext {
  status: TeamStatus;
  /** The saved team; null for a team that has never been saved. */
  saved: SavedTeam | null;
  /** The saved bank, or the team's starting budget when it has never been saved. */
  startBank: number;
  /** Player ids in the team at the start of the current Round; null when it has never been saved. */
  roundBasePlayerIds: readonly number[] | null;
  /** Buys allowed this Round; null = unlimited (a new team's first Round, or an unlimited Round). */
  tradesLimit: number | null;
  /** Max players from one club (the head coach doesn't count). */
  maxPerClub: number;
  formations: readonly string[];
  /** Every player in the draft, the saved team and the market, by id. */
  players: ReadonlyMap<number, TeamPlayer>;
  /** Players whose club has already played in the current Round. */
  played: ReadonlySet<number>;
  /**
   * Each player's role at the Round's latest lock, while substitutions are open. A player who has played may go back
   * up to it, so a saved swap can still be undone; missing = the saved team's roles.
   */
  lockedRoles?: ReadonlyMap<number, Role>;
  /** The captain at that lock: he may take the captaincy back after he has played (a saved change undone). */
  lockedCaptainId?: number | null;
}

export type TeamErrorCode =
  | 'SHAPE'
  | 'LOCKED'
  | 'PICKING_CLOSED'
  | 'TRADES_CLOSED'
  | 'UNKNOWN_PLAYER'
  | 'INACTIVE_PLAYER'
  | 'WRONG_POSITION'
  | 'DUPLICATE'
  | 'MAX_PER_CLUB'
  | 'BANK'
  | 'TRADES_LIMIT'
  | 'FORMATION'
  | 'CAPTAIN'
  | 'PLAYED_MOVED'
  | 'CAPTAIN_PLAYED'
  | 'NO_SLOT'
  | 'IN_TEAM'
  | 'NOT_IN_TEAM'
  | 'SWAP_POSITION'
  | 'SWAP_ROLES'
  | 'NOT_NEW';

export interface TeamError {
  code: TeamErrorCode;
  message: string;
  /** The slot or the player the error is about, when there is one. */
  slot?: number;
  playerId?: number;
}

export interface Evaluation {
  bank: number;
  tradesUsed: number;
  /** null = unlimited. */
  tradesLeft: number | null;
  /** The starting five as guards-forwards-centers. */
  formation: string;
  /** 11 players, a valid shape and a captain in the starting five: the only kind of team that can be saved. */
  complete: boolean;
  errors: TeamError[];
}

export type MoveResult = { ok: true; draft: Draft } | { ok: false; error: TeamError };

/** The fixed slot layout: 4 G, 4 F, 2 C and the head coach. */
export const SLOT_LAYOUT: readonly { slot: number; position: Position }[] = [
  ...[1, 2, 3, 4].map((slot) => ({ slot, position: 'G' as const })),
  ...[5, 6, 7, 8].map((slot) => ({ slot, position: 'F' as const })),
  ...[9, 10].map((slot) => ({ slot, position: 'C' as const })),
  { slot: 11, position: 'HC' as const },
];

export const DEFAULT_FORMATION = '2-2-1';
const COURT_POSITIONS = ['G', 'F', 'C'] as const;
const ROLE_ORDER: Readonly<Record<Role, number>> = { STARTER: 0, SIXTH: 1, BENCH: 2, COACH: 3 };

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Credits are kept in tenths so sums never drift. */
const tenths = (credits: number) => Math.round(credits * 10);
const credits = (t: number) => t / 10;
export const formatCredits = (value: number) => value.toFixed(1);

const err = (code: TeamErrorCode, message: string, at: { slot?: number; playerId?: number } = {}): TeamError => ({
  code,
  message,
  ...at,
});
const fail = (error: TeamError): MoveResult => ({ ok: false, error });

function parseFormation(formation: string): Record<'G' | 'F' | 'C', number> | null {
  const m = /^(\d)-(\d)-(\d)$/.exec(formation);
  if (!m) return null;
  return { G: Number(m[1]), F: Number(m[2]), C: Number(m[3]) };
}

/** The starting five's shape, e.g. "2-2-1". */
export function formationOf(slots: readonly Slot[]): string {
  return COURT_POSITIONS.map((p) => slots.filter((s) => s.position === p && s.role === 'STARTER').length).join('-');
}

const playerIds = (slots: readonly Slot[]) => slots.map((s) => s.playerId).filter((id): id is number => id !== null);
const roleOfPlayer = (slots: readonly Slot[], playerId: number) => slots.find((s) => s.playerId === playerId)?.role ?? null;

/**
 * Whether a player may have this role now. One who has played this Round can only stay or move down (starter → 6th man
 * → bench), counted from his best place in the saved team and at the last lock.
 */
function mayHaveRole(playerId: number, role: Role | null, ctx: TeamContext): boolean {
  if (!ctx.saved || !ctx.played.has(playerId)) return true;
  const saved = roleOfPlayer(ctx.saved.slots, playerId);
  if (saved === null || role === saved) return true;
  if (role === null) return false;
  const locked = ctx.lockedRoles?.get(playerId);
  return ROLE_ORDER[role] >= Math.min(ROLE_ORDER[saved], locked ? ROLE_ORDER[locked] : ROLE_ORDER[saved]);
}

/** Gives the slots of one formation their roles: starters first, then the 6th man, then the bench. */
function rolesForFormation(formation: string): Role[] {
  const need = parseFormation(formation) ?? parseFormation(DEFAULT_FORMATION)!;
  let sixthGiven = false;
  return SLOT_LAYOUT.map(({ position }, i) => {
    if (position === 'HC') return 'COACH';
    const index = SLOT_LAYOUT.slice(0, i).filter((s) => s.position === position).length;
    if (index < need[position]) return 'STARTER';
    if (!sixthGiven) {
      sixthGiven = true;
      return 'SIXTH';
    }
    return 'BENCH';
  });
}

/** A new team: all slots empty, in the default formation. */
export function emptyDraft(baseVersion = 0): Draft {
  const roles = rolesForFormation(DEFAULT_FORMATION);
  return {
    slots: SLOT_LAYOUT.map((s, i) => ({ ...s, role: roles[i]!, playerId: null })),
    captainPlayerId: null,
    baseVersion,
  };
}

function shapeError(slots: readonly Slot[]): TeamError | null {
  const bad = err('SHAPE', 'The squad must have 5 starters, a 6th man, 4 bench players and a head coach.');
  if (slots.length !== SLOT_LAYOUT.length) return bad;
  for (const [i, layout] of SLOT_LAYOUT.entries()) {
    const s = slots[i]!;
    if (s.slot !== layout.slot || s.position !== layout.position) return bad;
    if ((s.position === 'HC') !== (s.role === 'COACH')) return bad;
  }
  const count = (role: Role) => slots.filter((s) => s.role === role).length;
  if (count('STARTER') !== 5 || count('SIXTH') !== 1 || count('BENCH') !== 4) return bad;
  return null;
}

function sameTeam(a: SavedTeam, b: SavedTeam): boolean {
  if (a.captainPlayerId !== b.captainPlayerId || a.slots.length !== b.slots.length) return false;
  return a.slots.every((s, i) => s.playerId === b.slots[i]!.playerId && s.role === b.slots[i]!.role);
}

// ---------------------------------------------------------------------------
// Evaluation
// ---------------------------------------------------------------------------

/** Checks a whole draft against the saved team and the Round. The server's verdict on every draft and Save. */
export function evaluate(draft: Draft, ctx: TeamContext): Evaluation {
  const errors: TeamError[] = [];
  const draftIds = playerIds(draft.slots);
  const savedIds = new Set(ctx.saved ? playerIds(ctx.saved.slots) : []);
  const draftSet = new Set(draftIds);
  const price = (id: number) => tenths(ctx.players.get(id)?.price ?? 0);

  // Bank: sales and buys at today's prices, compared with the saved team.
  let bankT = tenths(ctx.startBank);
  for (const id of savedIds) if (!draftSet.has(id)) bankT += price(id);
  for (const id of draftSet) if (!savedIds.has(id)) bankT -= price(id);

  const shape = shapeError(draft.slots);
  if (shape) errors.push(shape);

  // Status: what may change at all.
  if (!ctx.saved) {
    if (ctx.status !== 'TRADES_OPEN' && draftIds.length > 0) {
      errors.push(err('PICKING_CLOSED', 'You can pick your players when trades open.'));
    }
  } else if (isLockedStatus(ctx.status)) {
    if (!sameTeam(draft, ctx.saved)) {
      errors.push(err('LOCKED', 'The game is locked: no changes until this Turn\'s scores are verified.'));
    }
  } else if (ctx.status === 'SUBS_OPEN') {
    const changed = draftSet.size !== savedIds.size || [...draftSet].some((id) => !savedIds.has(id));
    if (changed) errors.push(err('TRADES_CLOSED', 'Trades are closed while substitutions are open: only swaps are allowed.'));
  }

  // Each player in his slot.
  const savedPosition = new Map((ctx.saved?.slots ?? []).flatMap((s) => (s.playerId === null ? [] : [[s.playerId, s.position] as const])));
  const seen = new Set<number>();
  for (const s of draft.slots) {
    if (s.playerId === null) continue;
    const at = { slot: s.slot, playerId: s.playerId };
    const p = ctx.players.get(s.playerId);
    if (seen.has(s.playerId)) errors.push(err('DUPLICATE', 'A player can only be in the team once.', at));
    seen.add(s.playerId);
    if (!p) {
      errors.push(err('UNKNOWN_PLAYER', 'This player is not in the game.', at));
      continue;
    }
    // Held players may stay after a transfer, deactivation or a new position (then in a slot of their saved position).
    const held = savedIds.has(p.id);
    if (!held && (!p.active || p.price === null)) errors.push(err('INACTIVE_PLAYER', 'This player is not available in the game.', at));
    if (p.position !== s.position && !(held && savedPosition.get(p.id) === s.position)) {
      errors.push(err('WRONG_POSITION', 'This player does not play that position.', at));
    }
  }

  // Club limit: only what the draft makes worse.
  const perClub = (ids: Iterable<number>) => {
    const m = new Map<string, number>();
    for (const id of ids) {
      const p = ctx.players.get(id);
      if (p && p.position !== 'HC') m.set(p.teamCode, (m.get(p.teamCode) ?? 0) + 1);
    }
    return m;
  };
  const savedClubs = perClub(savedIds);
  for (const [club, n] of perClub(draftSet)) {
    if (n > ctx.maxPerClub && n > (savedClubs.get(club) ?? 0)) {
      errors.push(err('MAX_PER_CLUB', `You can have at most ${ctx.maxPerClub} players from one club (the coach doesn't count).`));
    }
  }

  if (bankT < 0) errors.push(err('BANK', `Not enough credits: you are ${formatCredits(credits(-bankT))} over.`));

  // Trades: each new player bought (not in the team at the start of the Round).
  const base = ctx.roundBasePlayerIds ? new Set(ctx.roundBasePlayerIds) : null;
  const tradesUsed = base ? draftIds.filter((id) => !base.has(id)).length : 0;
  const tradesLeft = ctx.tradesLimit === null ? null : Math.max(0, ctx.tradesLimit - tradesUsed);
  if (ctx.tradesLimit !== null && tradesUsed > ctx.tradesLimit) {
    errors.push(err('TRADES_LIMIT', `You can buy ${ctx.tradesLimit} new players this Round.`));
  }

  const formation = formationOf(draft.slots);
  if (!shape && !ctx.formations.includes(formation)) {
    errors.push(err('FORMATION', `${formation} is not an allowed formation.`));
  }

  const captainRole = draft.captainPlayerId === null ? null : roleOfPlayer(draft.slots, draft.captainPlayerId);
  if (draft.captainPlayerId !== null && captainRole !== 'STARTER') {
    errors.push(err('CAPTAIN', 'The captain must be in the starting five.', { playerId: draft.captainPlayerId }));
  }

  // Players who have played this Round can only move down, and can't become captain (only take it back).
  if (ctx.saved) {
    for (const id of savedIds) {
      if (!mayHaveRole(id, roleOfPlayer(draft.slots, id), ctx)) {
        errors.push(err('PLAYED_MOVED', 'A player who has already played this Round can only make room for one who hasn\'t.', { playerId: id }));
      }
    }
    const before = ctx.saved.captainPlayerId;
    const after = draft.captainPlayerId;
    if (after !== null && after !== before && after !== ctx.lockedCaptainId && ctx.played.has(after)) {
      errors.push(err('CAPTAIN_PLAYED', 'A player who has already played this Round can\'t become captain.'));
    }
  }

  const complete = !shape && draftIds.length === SLOT_LAYOUT.length && captainRole === 'STARTER';
  return { bank: credits(bankT), tradesUsed, tradesLeft, formation, complete, errors };
}

const errorKey = (e: TeamError) => `${e.code}:${e.slot ?? ''}:${e.playerId ?? ''}`;

/** Accepts a move only if it adds no new error (moves never make a draft worse). */
function commit(before: Draft, after: Draft, ctx: TeamContext, preferred?: TeamErrorCode): MoveResult {
  const had = new Set(evaluate(before, ctx).errors.map(errorKey));
  const added = evaluate(after, ctx).errors.filter((e) => !had.has(errorKey(e)));
  if (added.length === 0) return { ok: true, draft: after };
  return fail(added.find((e) => e.code === preferred) ?? added[0]!);
}

/** Status check shared by buy, sell and random fill. */
function tradeClosed(ctx: TeamContext): TeamError | null {
  if (isLockedStatus(ctx.status)) {
    return ctx.saved
      ? err('LOCKED', 'The game is locked: no changes until this Turn\'s scores are verified.')
      : err('PICKING_CLOSED', 'You can pick your players when trades open.');
  }
  if (ctx.status === 'SUBS_OPEN') {
    return ctx.saved
      ? err('TRADES_CLOSED', 'Trades are closed while substitutions are open: only swaps are allowed.')
      : err('PICKING_CLOSED', 'You can pick your players when trades open.');
  }
  return null;
}

/** When the captain leaves the starting five, the captaincy passes to the player who took his place. */
function keepCaptain(draft: Draft, replacement: number | null): number | null {
  const cap = draft.captainPlayerId;
  if (cap !== null && roleOfPlayer(draft.slots, cap) === 'STARTER') return cap;
  return replacement;
}

// ---------------------------------------------------------------------------
// Moves
// ---------------------------------------------------------------------------

/** Buys a player into an empty slot of his position (the one asked for, or the first free one). */
export function applyBuy(draft: Draft, playerId: number, ctx: TeamContext, slotNumber?: number): MoveResult {
  const closed = tradeClosed(ctx);
  if (closed) return fail(closed);
  const p = ctx.players.get(playerId);
  if (!p) return fail(err('UNKNOWN_PLAYER', 'This player is not in the game.'));
  if (draft.slots.some((s) => s.playerId === playerId)) return fail(err('IN_TEAM', 'This player is already in your team.'));
  if (!p.active || p.price === null) return fail(err('INACTIVE_PLAYER', 'This player is not available in the game.'));

  const target =
    slotNumber === undefined
      ? draft.slots.find((s) => s.position === p.position && s.playerId === null)
      : draft.slots.find((s) => s.slot === slotNumber);
  if (!target) return fail(err('NO_SLOT', 'No free slot for his position: sell a player of that position first.'));
  if (target.position !== p.position) return fail(err('WRONG_POSITION', 'This player does not play that position.'));
  if (target.playerId !== null) return fail(err('NO_SLOT', 'That slot is taken: sell its player first.'));

  const bank = evaluate(draft, ctx).bank;
  if (tenths(p.price) > tenths(bank)) {
    return fail(
      err('BANK', `Not enough credits: this player costs ${formatCredits(p.price)}, you have ${formatCredits(bank)} left.`),
    );
  }
  const slots = draft.slots.map((s) => (s.slot === target.slot ? { ...s, playerId } : s));
  const captainPlayerId = draft.captainPlayerId ?? (target.role === 'STARTER' ? playerId : null);
  return commit(draft, { ...draft, slots, captainPlayerId }, ctx);
}

/** Sells a player: his slot empties in place (nothing rotates). */
export function applySell(draft: Draft, playerId: number, ctx: TeamContext): MoveResult {
  const closed = tradeClosed(ctx);
  if (closed) return fail(closed);
  if (!draft.slots.some((s) => s.playerId === playerId)) return fail(err('NOT_IN_TEAM', 'This player is not in your team.'));
  const slots = draft.slots.map((s) => (s.playerId === playerId ? { ...s, playerId: null } : s));
  const captainPlayerId = draft.captainPlayerId === playerId ? null : draft.captainPlayerId;
  return commit(draft, { ...draft, slots, captainPlayerId }, ctx);
}

/**
 * Swaps two slots (the team builder's drag and drop, or "Move to" on the player card). A swap with a starter keeps
 * the position (a guard for a guard): changing the shape goes through the formation. The 6th man and the bench swap
 * at any position. Two players with the same role and position (two guard starters, two bench forwards) trade
 * places: only where they stand changes. Free in both open statuses.
 */
export function applySwap(draft: Draft, slotA: number, slotB: number, ctx: TeamContext): MoveResult {
  const a = draft.slots.find((s) => s.slot === slotA);
  const b = draft.slots.find((s) => s.slot === slotB);
  if (!a || !b || a === b || a.role === 'COACH' || b.role === 'COACH') {
    return fail(err('SWAP_ROLES', 'Pick two different players. The head coach stays in his place.'));
  }
  if (a.role === b.role) {
    if (a.position !== b.position) {
      return fail(err('SWAP_POSITION', 'Players with the same role can only trade places within one position.'));
    }
    // Same role and position: the players trade slots (each slot keeps its position), the captain stays.
    const slots = draft.slots.map((s) => (s.slot === a.slot ? { ...s, playerId: b.playerId } : s.slot === b.slot ? { ...s, playerId: a.playerId } : s));
    return commit(draft, { ...draft, slots }, ctx);
  }
  if ((a.role === 'STARTER' || b.role === 'STARTER') && a.position !== b.position) {
    return fail(err('SWAP_POSITION', 'A starter can only swap with a player of the same position. Change the formation to change the shape.'));
  }
  // Of one position the players trade slots, so nobody else's place changes; across positions (6th man and bench) the
  // slots, which keep their position, trade roles.
  const samePosition = a.position === b.position;
  const slots = draft.slots.map((s) => {
    const other = s.slot === a.slot ? b : s.slot === b.slot ? a : null;
    if (!other) return s;
    return samePosition ? { ...s, playerId: other.playerId } : { ...s, role: other.role };
  });
  const incoming = a.role === 'STARTER' ? b.playerId : a.playerId;
  const next = { ...draft, slots };
  return commit(draft, { ...next, captainPlayerId: keepCaptain(next, incoming) }, ctx);
}

/**
 * Changes the formation with the fewest moves. Per position, starters who must leave swap roles with players
 * who come in (the 6th man first, then the lowest bench slot). Starters who haven't played leave first; a player
 * who has played comes in only to undo a change (mayHaveRole). The captain stays a starter when he can.
 */
export function applyFormation(draft: Draft, formation: string, ctx: TeamContext): MoveResult {
  const need = parseFormation(formation);
  if (!need || !ctx.formations.includes(formation)) {
    return fail(err('FORMATION', `${formation} is not an allowed formation.`));
  }
  const hasPlayed = (s: Slot) => s.playerId !== null && ctx.played.has(s.playerId);
  const isCaptain = (s: Slot) => s.playerId !== null && s.playerId === draft.captainPlayerId;
  const out: Slot[] = [];
  const inn: Slot[] = [];
  for (const pos of COURT_POSITIONS) {
    const ofPos = draft.slots.filter((s) => s.position === pos);
    const starters = ofPos.filter((s) => s.role === 'STARTER');
    const diff = starters.length - need[pos];
    if (diff > 0) {
      const leave = [...starters]
        .sort((x, y) => Number(isCaptain(x)) - Number(isCaptain(y)) || Number(hasPlayed(x)) - Number(hasPlayed(y)) || y.slot - x.slot);
      out.push(...leave.slice(0, diff));
    } else if (diff < 0) {
      const come = ofPos
        .filter((s) => s.role !== 'STARTER' && (s.playerId === null || mayHaveRole(s.playerId, 'STARTER', ctx)))
        .sort((x, y) => ROLE_ORDER[x.role] - ROLE_ORDER[y.role] || x.slot - y.slot);
      if (come.length < -diff) return fail(err('PLAYED_MOVED', `${formation} is not possible now.`));
      inn.push(...come.slice(0, -diff));
    }
  }
  const newRole = new Map<number, Role>();
  out.forEach((s, i) => {
    newRole.set(s.slot, inn[i]!.role);
    newRole.set(inn[i]!.slot, 'STARTER');
  });
  const slots = draft.slots.map((s) => ({ ...s, role: newRole.get(s.slot) ?? s.role }));
  const next = { ...draft, slots };
  const capOut = out.findIndex((s) => s.playerId !== null && s.playerId === draft.captainPlayerId);
  return commit(draft, { ...next, captainPlayerId: keepCaptain(next, capOut >= 0 ? (inn[capOut]!.playerId ?? null) : null) }, ctx);
}

/** Makes a starter the captain. */
export function applyCaptain(draft: Draft, playerId: number, ctx: TeamContext): MoveResult {
  if (roleOfPlayer(draft.slots, playerId) !== 'STARTER') {
    return fail(err('CAPTAIN', 'The captain must be in the starting five.', { playerId }));
  }
  return commit(draft, { ...draft, captainPlayerId: playerId }, ctx, 'CAPTAIN_PLAYED');
}

/**
 * Random team: fills the empty slots of a team in its first Round (unlimited trades), within the bank and the club limit.
 * Each pick leaves enough credits to fill the rest with the cheapest players. `random` returns [0, 1).
 */
export function randomFill(draft: Draft, ctx: TeamContext, random: () => number = Math.random): MoveResult {
  if (ctx.saved && ctx.tradesLimit !== null) return fail(err('NOT_NEW', 'Random team is only for a team in its first Round.'));
  const closed = tradeClosed(ctx);
  if (closed) return fail(closed);

  const market = [...ctx.players.values()].filter((p) => p.active && p.price !== null);
  const taken = new Set(playerIds(draft.slots));
  const clubs = new Map<string, number>();
  for (const id of taken) {
    const p = ctx.players.get(id);
    if (p && p.position !== 'HC') clubs.set(p.teamCode, (clubs.get(p.teamCode) ?? 0) + 1);
  }
  let bankT = tenths(evaluate(draft, ctx).bank);
  const slots = draft.slots.map((s) => ({ ...s }));
  const empty = slots.filter((s) => s.playerId === null).sort((x, y) => ROLE_ORDER[x.role] - ROLE_ORDER[y.role] || x.slot - y.slot);

  // Per position, cheapest first: the reserve below only has to look at the front of a list.
  const byPrice = new Map(
    (['G', 'F', 'C', 'HC'] as const).map((pos) => [pos, market.filter((p) => p.position === pos).map((p) => ({ id: p.id, price: tenths(p.price!) })).sort((x, y) => x.price - y.price)]),
  );
  /** The cheapest way to fill these slots with players not yet taken (club limit ignored: a lower bound). */
  const reserve = (need: ReadonlyMap<Position, number>, skip: number) => {
    let sum = 0;
    for (const [pos, n] of need) {
      let left = n;
      for (const p of byPrice.get(pos)!) {
        if (left === 0) break;
        if (p.id === skip || taken.has(p.id)) continue;
        sum += p.price;
        left -= 1;
      }
      if (left > 0) return Infinity;
    }
    return sum;
  };

  for (const [i, slot] of empty.entries()) {
    const rest = new Map<Position, number>();
    for (const s of empty.slice(i + 1)) rest.set(s.position, (rest.get(s.position) ?? 0) + 1);
    const options = market.filter(
      (p) =>
        p.position === slot.position &&
        !taken.has(p.id) &&
        (p.position === 'HC' || (clubs.get(p.teamCode) ?? 0) < ctx.maxPerClub) &&
        tenths(p.price!) + reserve(rest, p.id) <= bankT,
    );
    if (options.length === 0) return fail(err('BANK', 'Not enough credits to fill the squad at random.'));
    const pick = options[Math.floor(random() * options.length)]!;
    slot.playerId = pick.id;
    taken.add(pick.id);
    bankT -= tenths(pick.price!);
    if (pick.position !== 'HC') clubs.set(pick.teamCode, (clubs.get(pick.teamCode) ?? 0) + 1);
  }

  let captainPlayerId = draft.captainPlayerId;
  if (captainPlayerId === null || roleOfPlayer(slots, captainPlayerId) !== 'STARTER') {
    const starters = slots.filter((s) => s.role === 'STARTER' && s.playerId !== null);
    captainPlayerId = starters[Math.floor(random() * starters.length)]?.playerId ?? null;
  }
  return commit(draft, { ...draft, slots, captainPlayerId }, ctx);
}
