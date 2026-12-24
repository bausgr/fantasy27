// The team builder's working copy: the saved team, the draft and every move. Moves run through the shared
// rules (src/shared/team-rules.ts) at once on the page; the server checks the same rules on every draft it keeps
// and on Save. Drafts are sent at most once a second; Save sends the whole team. Browser only (onMounted).
import { computed, onBeforeUnmount, ref, shallowRef } from 'vue';
import {
  applyBuy,
  applyCaptain,
  applyFormation,
  applySell,
  applySwap,
  evaluate,
  isLockedStatus,
  randomFill,
  type Draft,
  type Evaluation,
  type MoveResult,
  type TeamContext,
  type TeamPlayer,
  type TeamStatus,
} from '@shared/team-rules';
import type { SaveResult, TeamPlayerView, UserteamState } from '@shared/userteams';
import { ApiError, apiRequest } from '~/composables/useApi';

export const DRAFT_SYNC_MS = 1000;
/** setTimeout's longest delay; a lock further away is picked up by a later load. */
const MAX_TIMER_MS = 2_147_483_647;

const ids = (d: Draft | null) => (d ? d.slots.map((s) => s.playerId).filter((id): id is number => id !== null) : []);

/** Same players in the same roles, same captain. */
export function sameTeam(a: Draft | null, b: Draft | null): boolean {
  if (!a || !b) return a === b;
  if (a.captainPlayerId !== b.captainPlayerId || a.slots.length !== b.slots.length) return false;
  return a.slots.every((s, i) => s.playerId === b.slots[i]!.playerId && s.role === b.slots[i]!.role);
}

/** The first rule message of a failed request, or its error message. */
export function errorText(err: unknown, fallback: string): string {
  if (err instanceof ApiError) return err.rules[0]?.message ?? err.message;
  return err instanceof Error ? err.message : fallback;
}

export function useTeamDraft(teamId: () => number) {
  const state = shallowRef<UserteamState | null>(null);
  const draft = shallowRef<Draft | null>(null);
  const players = shallowRef(new Map<number, TeamPlayerView>());
  const loadError = ref('');
  /** A problem keeping the draft on the server (shown next to Save). */
  const syncError = ref('');
  const saving = ref(false);
  /**
   * The last reload that replaced unsaved changes (the page tells the player; watch it for a change): `count` goes up
   * each time, `movedOn` says whether the game had moved on (status, Round or Turn) or the team changed elsewhere.
   */
  const droppedChanges = ref<{ count: number; movedOn: boolean }>({ count: 0, movedOn: false });
  /** The browser clock, moved forward when the Turn's lock time comes (the page turns read-only at 00:00:00). */
  const clock = ref(Date.now());
  let lockTimer: ReturnType<typeof setTimeout> | undefined;

  /** The status as of now: an open status counts as Live games from the lock second, before the server says so. */
  const status = computed<TeamStatus | null>(() => {
    const s = state.value;
    if (!s) return null;
    const lockAt = s.turn?.lockAt ? Date.parse(s.turn.lockAt) : NaN;
    return !isLockedStatus(s.status) && clock.value >= lockAt ? 'GAME_LOCKED' : s.status;
  });

  function watchLock(next: UserteamState) {
    clearTimeout(lockTimer);
    clock.value = Date.now();
    const delay = next.turn?.lockAt ? Date.parse(next.turn.lockAt) - clock.value : NaN;
    if (isLockedStatus(next.status) || !(delay > 0) || delay > MAX_TIMER_MS) return;
    lockTimer = setTimeout(() => {
      clock.value = Date.now();
      void load();
    }, delay);
  }

  /**
   * Adds players to the known ones. `keepKnown` (the market, cached up to 60 s) leaves players already known from
   * the team's own state alone, so the rules here use the fresher prices.
   */
  function addPlayers(list: readonly TeamPlayerView[], options: { keepKnown?: boolean } = {}) {
    const next = new Map(players.value);
    for (const p of list) if (!options.keepKnown || !next.has(p.id)) next.set(p.id, p);
    players.value = next;
  }

  const ctx = computed<TeamContext | null>(() => {
    const s = state.value;
    if (!s) return null;
    const rules = new Map<number, TeamPlayer>();
    for (const p of players.value.values()) rules.set(p.id, { id: p.id, position: p.position, teamCode: p.teamCode, price: p.price, active: p.active });
    return {
      status: status.value ?? s.status,
      saved: s.team.saved ? { slots: s.saved.slots, captainPlayerId: s.saved.captainPlayerId } : null,
      startBank: s.team.saved ? s.team.bank : s.team.budget,
      roundBasePlayerIds: s.roundBase ? ids(s.roundBase) : null,
      tradesLimit: s.tradesLimit,
      maxPerClub: s.maxPerClub,
      formations: s.formations,
      players: rules,
      played: new Set(s.playedPlayerIds),
      lockedRoles: new Map(s.lockedRoles.map((x) => [x.playerId, x.role])),
      lockedCaptainId: s.lockedCaptainId,
    };
  });

  const evaluation = computed<Evaluation | null>(() => (draft.value && ctx.value ? evaluate(draft.value, ctx.value) : null));
  const dirty = computed(() => !!state.value && !sameTeam(draft.value, state.value.saved));
  const isNewTeam = computed(() => !!state.value && !state.value.team.saved);
  /** Buying and selling: trades open (a team never saved also only then). */
  const canTrade = computed(() => status.value === 'TRADES_OPEN');
  /** Random team: until the team's first Round locks (saved or not), never in a later Round. */
  const canRandom = computed(() => {
    const s = state.value;
    if (!s || !canTrade.value) return false;
    return !s.team.saved || (!!s.round && s.team.joinedRoundNumber === s.round.number);
  });
  /** Swaps, formation and captain: any open status, once the team exists (a new team picks while trades are open). */
  const canEdit = computed(() => {
    if (!state.value || isLockedStatus(status.value ?? '')) return false;
    return state.value.team.saved || status.value === 'TRADES_OPEN';
  });
  const played = computed(() => new Set(state.value?.playedPlayerIds ?? []));

  /**
   * Takes the server's state of the team (a load or a Save). Its players update the known ones; the rest (the
   * market's, added with `addPlayers`) stay, so buying still works after a save or a reload.
   */
  function applyState(next: UserteamState, options: { saved?: boolean } = {}) {
    const before = !options.saved && dirty.value ? draft.value : null;
    const prev = state.value;
    const movedOn = !!prev && (prev.status !== next.status || prev.round?.number !== next.round?.number || prev.turn?.number !== next.turn?.number);
    addPlayers(next.players);
    state.value = next;
    draft.value = next.draft ?? next.saved;
    watchLock(next);
    syncError.value = '';
    // A reload replaced changes that were never saved (the lock, the game moving on, another device's Save).
    if (before && !sameTeam(draft.value, before)) droppedChanges.value = { count: droppedChanges.value.count + 1, movedOn };
  }

  async function load() {
    loadError.value = '';
    try {
      applyState(await apiRequest<UserteamState>(`/api/userteams/${teamId()}`));
    } catch (err) {
      loadError.value = errorText(err, 'Your team could not be loaded.');
    }
  }

  // --- Keeping the draft on the server -------------------------------------------------------------
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pending = false;

  function schedule() {
    pending = true;
    clearTimeout(timer);
    timer = setTimeout(() => void flush(), DRAFT_SYNC_MS);
  }

  async function flush() {
    clearTimeout(timer);
    if (!pending || !draft.value) return;
    pending = false;
    const sent = draft.value;
    try {
      if (state.value && sameTeam(sent, state.value.saved)) {
        await apiRequest<void>(`/api/userteams/${teamId()}/draft`, { method: 'DELETE' });
      } else {
        const res = await apiRequest<{ evaluation: Evaluation; players: TeamPlayerView[] }>(`/api/userteams/${teamId()}/draft`, {
          method: 'PUT',
          body: sent as unknown as Record<string, unknown>,
        });
        addPlayers(res.players);
      }
      syncError.value = '';
    } catch (err) {
      syncError.value = errorText(err, 'Your changes could not be kept. Try again.');
      // The window closed or another device saved: start again from the server's team.
      if (err instanceof ApiError && err.status === 409) await load().then(() => (syncError.value = errorText(err, '')));
    }
  }

  onBeforeUnmount(() => {
    clearTimeout(lockTimer);
    if (pending) void flush();
  });

  // --- Moves ---------------------------------------------------------------------------------------
  /** Applies a move; returns the rule's message when it is refused. */
  function apply(move: (d: Draft, c: TeamContext) => MoveResult): string | null {
    if (!draft.value || !ctx.value) return 'Your team is still loading.';
    const result = move(draft.value, ctx.value);
    if (!result.ok) return result.error.message;
    draft.value = result.draft;
    schedule();
    return null;
  }

  const buy = (playerId: number, slot?: number) => apply((d, c) => applyBuy(d, playerId, c, slot));
  const sell = (playerId: number) => apply((d, c) => applySell(d, playerId, c));
  const swap = (slotA: number, slotB: number) => apply((d, c) => applySwap(d, slotA, slotB, c));
  /** Whether a swap would be accepted (drop targets while dragging, the card's "Move to" list). Changes nothing. */
  const canSwap = (slotA: number, slotB: number) => !!draft.value && !!ctx.value && applySwap(draft.value, slotA, slotB, ctx.value).ok;
  const setFormation = (formation: string) => apply((d, c) => applyFormation(d, formation, c));
  /** Whether the team can take this formation now (the menu dims the others). Changes nothing. */
  const canSetFormation = (formation: string) => !!draft.value && !!ctx.value && applyFormation(draft.value, formation, ctx.value).ok;
  const setCaptain = (playerId: number) => apply((d, c) => applyCaptain(d, playerId, c));
  /** Whether he can be made captain now (the menu dims the others). Changes nothing. */
  const canSetCaptain = (playerId: number) => !!draft.value && !!ctx.value && applyCaptain(draft.value, playerId, ctx.value).ok;
  /** Fills the empty slots; a full squad is replaced by a new random one. */
  const random = () =>
    apply((d, c) => {
      const full = d.slots.every((s) => s.playerId !== null);
      return randomFill(full ? { ...d, slots: d.slots.map((s) => ({ ...s, playerId: null })), captainPlayerId: null } : d, c);
    });

  /** Substitutions open: the squad in the roles, and with the captain, of the Turn just played; null when there is none. */
  const lockedLineup = computed<Draft | null>(() => {
    const s = state.value;
    const now = draft.value;
    if (!s || !now || status.value !== 'SUBS_OPEN' || !s.lockedRoles.length) return null;
    const roles = new Map(s.lockedRoles.map((x) => [x.playerId, x.role]));
    // No trades between Turns, so the squad is the same; anyone unknown means there is no lineup to go back to.
    if (!now.slots.every((slot) => slot.playerId !== null && roles.has(slot.playerId))) return null;
    return { ...now, slots: now.slots.map((slot) => ({ ...slot, role: roles.get(slot.playerId!)! })), captainPlayerId: s.lockedCaptainId };
  });
  /**
   * Until the team's first Round locks (as Random team): every slot empty, the formation kept. Later, with trades
   * open: back to the team at the start of the Round. Substitutions open: back to the lineup and captain the last Turn
   * was played with, also after substitutions were saved. Otherwise: back to the saved team.
   */
  const resetTarget = computed<Draft | null>(() => {
    const s = state.value;
    if (!s) return null;
    if (canRandom.value && draft.value) {
      return { ...draft.value, slots: draft.value.slots.map((slot) => ({ ...slot, playerId: null })), captainPlayerId: null };
    }
    if (lockedLineup.value) return lockedLineup.value;
    return status.value === 'TRADES_OPEN' && s.roundBase ? s.roundBase : s.saved;
  });
  const canReset = computed(() => canEdit.value && !!resetTarget.value && !sameTeam(draft.value, resetTarget.value));

  function reset() {
    if (!resetTarget.value) return;
    draft.value = { ...resetTarget.value, baseVersion: state.value!.team.version };
    schedule();
  }

  /** Saves the whole team; returns null on success or the message to show. */
  async function save(): Promise<string | null> {
    if (!draft.value) return 'Your team is still loading.';
    clearTimeout(timer);
    pending = false;
    saving.value = true;
    try {
      const result = await apiRequest<SaveResult>(`/api/userteams/${teamId()}/save`, {
        method: 'POST',
        body: draft.value as unknown as Record<string, unknown>,
      });
      // The answer carries the saved team's state: no second request (unless the server couldn't read it).
      if (result.state) applyState(result.state, { saved: true });
      else await load();
      return null;
    } catch (err) {
      const message = errorText(err, 'Your team was not saved. Try again.');
      if (err instanceof ApiError && err.status === 409) await load();
      return message;
    } finally {
      saving.value = false;
    }
  }

  return {
    state,
    draft,
    players,
    evaluation,
    dirty,
    droppedChanges,
    status,
    isNewTeam,
    canTrade,
    canRandom,
    canEdit,
    canReset,
    lockedLineup,
    played,
    loadError,
    syncError,
    saving,
    load,
    addPlayers,
    buy,
    sell,
    swap,
    canSwap,
    setFormation,
    canSetFormation,
    setCaptain,
    canSetCaptain,
    random,
    reset,
    save,
    flush,
  };
}
