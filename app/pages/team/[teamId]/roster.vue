<script setup lang="ts">
// The team builder: status cards, the court (starting five), 6th man, bench and head coach, and the market.
// Every move is checked at once with the shared rules; the server keeps the draft and checks it again on Save.
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import type { Position, Role, Slot } from '@shared/team-rules';
import { roundPointsInRole, type Market, type MarketFixture, type MarketPlayer, type TeamPlayerView } from '@shared/userteams';
import CourtLines from '~/components/CourtLines.vue';
import FormAlert from '~/components/FormAlert.vue';
import MarketPanel from '~/components/team/MarketPanel.vue';
import PlayerCardDialog from '~/components/team/PlayerCardDialog.vue';
import PlayerPhoto from '~/components/team/PlayerPhoto.vue';
import PlayerToken from '~/components/team/PlayerToken.vue';
import ResetDialog from '~/components/team/ResetDialog.vue';
import TeamStatusCards from '~/components/team/TeamStatusCards.vue';
import TeamToast from '~/components/team/TeamToast.vue';
import ToolbarMenu from '~/components/team/ToolbarMenu.vue';
import { apiRequest } from '~/composables/useApi';
import { useDragSlots } from '~/composables/useDragSlots';
import { useGameState } from '~/composables/useGameState';
import { useTeamDraft } from '~/composables/useTeamDraft';
import { useTeamScores } from '~/composables/useTeamScores';
import { useUserteamsStore } from '~/stores/userteams';
import { isReadOnlyStatus, STATUS_LABEL } from '~/utils/game';
import { courtSpotsOf, shortName } from '~/utils/team';

definePageMeta({ layout: 'app', middleware: 'signed-in', key: (route) => route.fullPath });

const route = useRoute();
const teamId = Number(route.params.teamId);
const store = useUserteamsStore();
const team = useTeamDraft(() => teamId);
const { state, draft, players, evaluation, played } = team;
// Re-read while the page is read-only too (`readOnly` is defined below; the getter runs only after mount).
const { scores, load: loadScores } = useTeamScores(() => teamId, () => readOnly.value && Boolean(state.value?.team.saved));

useHead({ title: () => state.value?.team.name ?? 'My team' });

const market = ref<Market | null>(null);
const marketError = ref('');
const message = ref('');
/** Successful moves show on the page by themselves, so they are only told to screen readers (see `tell`). */
const quietText = ref('');
const position = ref<'ALL' | Position>('ALL');
const marketPanel = ref<InstanceType<typeof MarketPanel> | null>(null);
const resetDialog = ref<InstanceType<typeof ResetDialog> | null>(null);
const cardPlayer = ref<TeamPlayerView | null>(null);

onMounted(async () => {
  void store.load();
  if (!Number.isInteger(teamId) || teamId < 1) {
    team.loadError.value = 'This team does not exist.';
    return;
  }
  // The market doesn't depend on the team: ask for both at once. Its players join the known ones as soon as it
  // answers (a later team load keeps them); players the team's state already brought keep their fresher data.
  const marketLoad = apiRequest<Market>('/api/public/market').then(
    (m) => {
      market.value = m;
      team.addPlayers(m.players, { keepKnown: true });
    },
    (err: unknown) => {
      marketError.value = err instanceof Error ? err.message : 'The players could not be loaded.';
    },
  );
  await team.load();
  if (state.value?.team.saved) void loadScores();
  await marketLoad;
});


// --- What the page shows ------------------------------------------------------------------------------
// The status as of now: it turns to Live games at the lock second, without a reload.
const status = team.status;
const readOnly = computed(() => isReadOnlyStatus(status.value));
// The lock (or the end of the games) moves the points on: read them again.
watch(readOnly, (locked) => {
  if (locked && state.value?.team.saved) void loadScores();
});
// Every other move of the game (games final → Check results, a completed Turn → Substitutions or Trades open)
// comes from the server: follow the shared game state (re-read every 60 s and when the tab comes back) and load the
// team and its points again when the status, Round or Turn changes. The page's own clock covers the lock itself.
const { state: game } = useGameState();
const gameKey = computed(() => (game.value ? `${game.value.status}|${game.value.round?.number ?? '-'}|${game.value.turn?.number ?? '-'}` : null));
watch(gameKey, async (next, previous) => {
  if (next === null || previous === null || !state.value) return;
  await team.load();
  if (state.value?.team.saved) void loadScores();
});
// Unsaved changes never outlive their status window (with or without Redis): say so when a reload drops them.
watch(team.droppedChanges, (dropped) => {
  const now = status.value;
  message.value =
    dropped.movedOn && now
      ? `The game moved on to ${STATUS_LABEL[now]}: your unsaved changes were dropped.`
      : 'Your team changed on another page or device: your unsaved changes were dropped.';
});
const neverSaved = computed(() => !!state.value && !state.value.team.saved);
const waitingForTrades = computed(() => neverSaved.value && status.value !== 'TRADES_OPEN');
const inTeam = computed(() => new Set(draft.value?.slots.map((s) => s.playerId).filter((id): id is number => id !== null) ?? []));
const value = computed(() => {
  if (!evaluation.value) return 0;
  let sum = evaluation.value.bank;
  for (const id of inTeam.value) sum += players.value.get(id)?.price ?? 0;
  return Math.round(sum * 10) / 10;
});
const playerOf = (s: Slot) => (s.playerId === null ? undefined : players.value.get(s.playerId));
const fixturesOf = (s: Slot): MarketFixture[] | undefined => {
  const p = playerOf(s);
  return p ? market.value?.fixtures[p.teamCode] : undefined;
};
/** Captain at the latest lock, but not in the team as it stands now: his points no longer count double. */
const lostCaptaincy = (id: number | undefined) => id !== undefined && id === scores.value?.current?.captainPlayerId && id !== draft.value?.captainPlayerId;
/**
 * Round points on the court and the bench, from the latest locked lineup: while the Turn is locked, and in
 * Substitutions open for the players who have played (a Turn 1 player keeps his points through Turn 2).
 * The coach never counts as played (that list only stops swaps): his points show as soon as his club's game gave him some.
 */
const scoreOf = (s: Slot) => {
  const current = scores.value?.current;
  if (!current || s.playerId === null) return undefined;
  if (!readOnly.value && !(status.value === 'SUBS_OPEN' && (isPlayed(s) || s.role === 'COACH'))) return undefined;
  const scored = current.slots.find((x) => x.player?.id === s.playerId);
  return scored ? { points: roundPointsInRole(scored, s.role, lostCaptaincy(s.playerId)), dnp: scored.roundDnp } : undefined;
};
/** The team's Round points as the team stands now: a player benched after he played already counts half here, a former captain once. */
const roundScore = computed(() => {
  const stored = scores.value?.roundScore ?? null;
  const scored = scores.value?.current?.slots;
  if (stored === null || !scored || !draft.value || status.value !== 'SUBS_OPEN') return stored;
  const change = draft.value.slots.reduce((sum, s) => {
    const x = s.playerId === null ? undefined : scored.find((y) => y.player?.id === s.playerId);
    return x ? sum + (roundPointsInRole(x, s.role, lostCaptaincy(x.player?.id)) ?? 0) - (x.roundPoints ?? 0) : sum;
  }, 0);
  return Math.round((stored + change) * 10) / 10;
});
const isPlayed = (s: Slot) => s.playerId !== null && played.value.has(s.playerId);
const ofRole = (role: Role) => draft.value?.slots.filter((s) => s.role === role) ?? [];

/**
 * The order the bench is shown in (slot numbers): a slot that joins the bench takes the place of the one that left, so
 * a swap with the 6th man never moves the other bench players. Kept in this browser, so a reload shows the same order.
 */
const BENCH_ORDER_KEY = `f27-bench-order-${teamId}`;
const benchOrder = ref<number[]>([]);
function storedBenchOrder(): number[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(BENCH_ORDER_KEY) ?? '[]');
    return Array.isArray(value) ? value.filter((n): n is number => typeof n === 'number') : [];
  } catch {
    return [];
  }
}
watch(
  () => ofRole('BENCH').map((s) => s.slot).join(),
  (key) => {
    if (!key) return;
    const now = key.split(',').map(Number);
    const before = benchOrder.value.length ? benchOrder.value : storedBenchOrder();
    const joined = now.filter((n) => !before.includes(n));
    const kept = before.map((n) => (now.includes(n) ? n : joined.shift())).filter((n) => n !== undefined);
    benchOrder.value = [...new Set([...kept, ...joined])];
    try {
      localStorage.setItem(BENCH_ORDER_KEY, JSON.stringify(benchOrder.value));
    } catch {
      // No storage: the order lasts until the page is left.
    }
  },
  { immediate: true },
);
const benchSlots = computed(() => ofRole('BENCH').sort((a, b) => benchOrder.value.indexOf(a.slot) - benchOrder.value.indexOf(b.slot)));

const courtSpots = computed(() => courtSpotsOf(ofRole('STARTER')));

const noRound = computed(() => !state.value?.round);
/** Save stays off until the team is complete (screen readers hear why). */
const incomplete = computed(() => !evaluation.value?.complete);
const CLOSED_TEXT: Record<string, string> = { SUBS_OPEN: 'No trades between Turns', GAME_LOCKED: 'Live games', CHECK_LIVE_SCORES: 'Check results' };
const closedText = computed(() => CLOSED_TEXT[status.value ?? ''] ?? '');

// --- Moves ------------------------------------------------------------------------------------------------
/** After a move: a refusal shows on the page; a success shows by itself, so only screen readers hear it. */
function tell(error: string | null, done: string) {
  message.value = error ?? '';
  quietText.value = error ? '' : done;
}
const bankText = () => `${evaluation.value?.bank.toFixed(1) ?? '–'} credits left.`;

function buy(p: MarketPlayer | TeamPlayerView) {
  const error = team.buy(p.id);
  if (error) return refuseBuy(p, error);
  hideToast();
  tell(null, `${shortName(p)} bought. ${bankText()}`);
}
/** A refused buy (not enough credits, no free slot) and a save pop up for 3 seconds; screen readers hear them from the live region. */
const TOAST_MS = 3000;
const toast = ref<{ kind: 'refused' | 'saved'; title: string; text: string } | null>(null);
let toastTimer: ReturnType<typeof setTimeout> | undefined;
function hideToast() {
  clearTimeout(toastTimer);
  toast.value = null;
}
function showToast(next: NonNullable<typeof toast.value>) {
  clearTimeout(toastTimer);
  toast.value = next;
  toastTimer = setTimeout(hideToast, TOAST_MS);
}
function refuseBuy(p: TeamPlayerView, reason: string) {
  const title = `You can't buy ${shortName(p)}`;
  tell(null, `${title}. ${reason}`);
  showToast({ kind: 'refused', title, text: reason });
}
onBeforeUnmount(() => clearTimeout(toastTimer));
function sell(p: TeamPlayerView) {
  const error = team.sell(p.id);
  tell(error, `${shortName(p)} sold. ${bankText()}`);
}
/** The starting five for the CAP menu (guards first); empty slots are left out. */
const starters = computed(() =>
  (['G', 'F', 'C'] as const).flatMap((pos) => ofRole('STARTER').filter((s) => s.position === pos)).flatMap((s) => playerOf(s) ?? []),
);
/** Starters who can't be captain now (they have already played) can't be chosen. */
const captainItems = computed(() =>
  starters.value.map((p) => ({ value: String(p.id), label: shortName(p), prefix: p.position, disabled: p.id !== draft.value?.captainPlayerId && !team.canSetCaptain(p.id) })),
);
function makeCaptain(p: TeamPlayerView) {
  tell(team.setCaptain(p.id), `${shortName(p)} is your captain.`);
}
function pickCaptain(id: string) {
  const p = starters.value.find((s) => String(s.id) === id);
  if (p) makeCaptain(p);
}
/** Formations the team can't take now (they need a player who has already played) can't be chosen. */
const formationItems = computed(() =>
  (state.value?.formations ?? []).map((f) => ({ value: f, label: f, disabled: f !== evaluation.value?.formation && !team.canSetFormation(f) })),
);
function changeFormation(formation: string) {
  tell(team.setFormation(formation), `Formation ${formation}.`);
}
function findPlayer(pos: Position) {
  position.value = pos;
  marketPanel.value?.focusSearch();
}
function randomTeam() {
  tell(team.random(), 'Random team picked. Save it to keep it.');
}
/** What Reset does now: empties the team (its first Round), undoes the Round's trades or the substitutions, or drops unsaved changes. */
const resetMode = computed(() => {
  if (team.canRandom.value) return 'empty';
  if (team.lockedLineup.value) return 'turn';
  return status.value === 'TRADES_OPEN' && !neverSaved.value ? 'round' : 'saved';
});
/** Substitutions open: the Turn just played (the current one is the next). */
const lastTurn = computed(() => (state.value?.turn ? `Turn ${state.value.turn.number - 1}` : 'the last Turn'));
const RESET_TEXT = computed(() => ({
  empty: { label: 'Reset: empty all slots', title: 'Empty all slots', done: 'All slots emptied.' },
  round: { label: 'Reset: undo all trades this Round', title: 'Reset to the start of the Round', done: 'Team reset to the start of the Round.' },
  turn: { label: `Reset: back to the ${lastTurn.value} lineup`, title: `Back to the ${lastTurn.value} lineup`, done: `Back to the ${lastTurn.value} lineup. Save to keep it.` },
  saved: { label: 'Reset unsaved changes', title: 'Reset unsaved changes', done: 'Changes reset.' },
}));

function reset() {
  const { done } = RESET_TEXT.value[resetMode.value];
  team.reset();
  tell(null, done);
}
async function save() {
  const error = await team.save();
  tell(error, 'Team saved.');
  if (error) hideToast();
  else showToast({ kind: 'saved', title: 'Team saved', text: `${state.value?.team.name ?? 'Your team'} is ready for Round ${state.value?.round?.number ?? '–'}.` });
  if (!error) void store.load(true);
}

// --- Drag and drop, and the card's "Move to" (the same swap) ------------------------------------------
const slotOf = (no: number) => draft.value?.slots.find((s) => s.slot === no);
/**
 * The slots a player can swap with. One who has played this Round only makes room for a player who hasn't (or takes
 * his place back): two of the same role trading places would change nothing for him.
 */
const targetsOf = (from: Slot) =>
  (draft.value?.slots ?? []).filter((s) => s.slot !== from.slot && !(s.role === from.role && (isPlayed(s) || isPlayed(from))) && team.canSwap(from.slot, s.slot));
/** A player who can be moved: on my team, not the coach, while I can edit; once he has played, only with somewhere to go. */
const movable = (s: Slot | undefined) =>
  !!s && s.playerId !== null && s.role !== 'COACH' && team.canEdit.value && (!isPlayed(s) || targetsOf(s).length > 0);
const drag = useDragSlots(
  (from, to) => {
    // A drop anywhere but a lit-up slot does nothing.
    if (!validTargets.value.has(to)) return;
    tell(team.swap(from, to), 'Players swapped.');
  },
  (slot) => movable(slotOf(slot)),
);
const validTargets = computed(() => {
  const from = drag.dragging.value === null ? undefined : slotOf(drag.dragging.value);
  return new Set(from ? targetsOf(from).map((s) => s.slot) : []);
});
const isTarget = (s: Slot) => validTargets.value.has(s.slot);
const isOver = (s: Slot) => drag.over.value === s.slot && validTargets.value.has(s.slot);
const draggedPlayer = computed(() => {
  const s = drag.dragging.value === null ? undefined : slotOf(drag.dragging.value);
  return s ? playerOf(s) : undefined;
});
const ghostStyle = computed(() => (drag.point.value ? { left: `${drag.point.value.x}px`, top: `${drag.point.value.y}px` } : {}));

const ROLE_WORD: Record<Role, string> = { STARTER: 'Starter', SIXTH: '6th man', BENCH: 'Bench', COACH: 'Head coach' };
const cardMoves = computed(() => {
  const player = cardPlayer.value;
  const from = player && draft.value?.slots.find((s) => s.playerId === player.id);
  if (!from || !movable(from)) return [];
  return targetsOf(from).map((s) => {
    const other = playerOf(s);
    return { slot: s.slot, label: `${ROLE_WORD[s.role]} ${s.position}: ${other ? `swap with ${shortName(other)}` : 'empty'}` };
  });
});
/** What the pop-up offers: my player can be made captain or sold, anyone else bought. */
const cardActions = computed(() => {
  const player = cardPlayer.value;
  if (!player || !draft.value) return undefined;
  const slot = draft.value.slots.find((s) => s.playerId === player.id);
  if (!slot) return { buy: team.canTrade.value };
  return {
    captain: team.canEdit.value && draft.value.captainPlayerId !== player.id && team.canSetCaptain(player.id),
    sell: team.canTrade.value,
  };
});
/** The pop-up closes first, so the page's message is in view. */
function fromCard(action: (player: TeamPlayerView) => void, player: TeamPlayerView) {
  cardPlayer.value = null;
  action(player);
}
function moveFromCard(to: number) {
  const player = cardPlayer.value;
  const from = player && draft.value?.slots.find((s) => s.playerId === player.id);
  if (!from) return;
  tell(team.swap(from.slot, to), 'Players swapped.');
  cardPlayer.value = null;
}
</script>

<template>
  <div class="mx-auto max-w-[1360px] px-4 md:px-6 pt-2 pb-6">
    <NuxtLink :to="`/team/${route.params.teamId}`" class="inline-flex items-center gap-1 text-sm uppercase text-(--muted) hover:text-(--text) min-h-11">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M15 6l-6 6 6 6" /></svg>Team overview
    </NuxtLink>
    <FormAlert v-if="team.loadError.value" :message="team.loadError.value" />
    <p v-else-if="!state || !draft || !evaluation" class="text-(--muted)" role="status">Loading your team…</p>
    <template v-else>
      <!-- From xl up the player list is its own column beside everything else, as high as the window. -->
      <div class="grid gap-6 xl:grid-cols-[minmax(0,1fr)_25rem]">
        <div class="min-w-0">
          <div class="flex flex-wrap items-center gap-3 mb-4 sm:pl-16">
            <h1 class="display font-bold text-4xl leading-none">{{ state.team.name }}</h1>
            <!-- Always there, so a message never moves the court (on a phone: its own line under the buttons). -->
            <p class="order-last sm:order-none w-full sm:w-auto sm:flex-1 sm:min-w-40 min-h-5 text-sm font-semibold sm:text-right" aria-hidden="true">{{ message }}</p>
            <span v-if="team.dirty.value && team.canEdit.value" class="unsaved text-sm font-semibold">Unsaved changes</span>
            <button v-if="team.canRandom.value" type="button" class="btn btn-ghost" :disabled="!market" @click="randomTeam">Random team</button>
            <button
              v-if="team.canEdit.value"
              type="button"
              class="btn btn-orange tag"
              :disabled="!team.dirty.value || team.saving.value || noRound || incomplete"
              :aria-describedby="noRound || incomplete ? 'save-hint' : undefined"
              @click="save"
            >
              {{ team.saving.value ? 'Saving…' : 'Save team' }}
            </button>
          </div>
          <p v-if="team.canEdit.value && noRound" id="save-hint" class="text-sm text-(--muted) -mt-2 mb-4 sm:pl-16">Teams can be saved once the game has a current Round.</p>
          <p v-else-if="team.canEdit.value && incomplete" id="save-hint" class="sr-only">Pick 10 players, a head coach and a captain to save.</p>

          <div class="grid gap-3 mb-4">
            <p v-if="waitingForTrades" class="bg-(--panel-2) border-l-4 border-(--orange) px-4 py-3">
              <strong>You can pick your players when trades open.</strong> Your team counts from the Round you first save it.
            </p>
            <p v-else-if="neverSaved" class="bg-(--panel-2) border-l-4 border-(--orange) px-4 py-3">
              New team: pick 10 players (4 guards, 4 forwards, 2 centers) and a head coach for {{ state.team.budget.toFixed(1) }} credits. Trades are unlimited in your first Round.
            </p>
            <p v-if="!state.draftsKept && team.canEdit.value" class="text-sm text-(--muted)">Unsaved changes are lost if you leave this page.</p>
            <FormAlert v-if="team.syncError.value" :message="team.syncError.value" />
            <div v-if="evaluation.errors.length" role="alert" class="bg-[#3a1712] border-l-4 border-(--bad) px-3 py-2 text-sm font-semibold">
              <p v-for="e in evaluation.errors" :key="`${e.code}-${e.slot ?? ''}-${e.playerId ?? ''}`">{{ e.message }}</p>
            </div>
          </div>

          <p class="sr-only" aria-live="polite">{{ message || quietText }}</p>
          <!-- pl-16: from the left edge of the court (past the toolbar and its gap). -->
          <TeamStatusCards :state="state" :status="status" :evaluation="evaluation" :value="value" :filled="inTeam.size" :round-score="roundScore" class="mb-4 sm:pl-16" />

          <section aria-labelledby="squad-h" class="min-w-0">
            <h2 id="squad-h" class="sr-only">Starting five</h2>
            <div class="drag-zone" :class="{ dragging: drag.dragging.value !== null }" @pointerdown="drag.down" @click.capture="drag.click">
              <div class="flex flex-col sm:flex-row gap-2">
                <!-- Gone while the team is read-only (Live games, Check results); the court keeps its place (ml-16). -->
                <div v-if="!readOnly" class="flex sm:flex-col gap-1 shrink-0" role="toolbar" aria-label="Court tools">
                  <ToolbarMenu
                    label="Captain"
                    title="Choose your captain from the starting five"
                    text="CAP"
                    wide
                    :items="captainItems"
                    :value="String(draft.captainPlayerId ?? '')"
                    :disabled="!team.canEdit.value || !captainItems.length"
                    @change="pickCaptain"
                  />
                  <ToolbarMenu
                    label="Formation"
                    title="Formation (guards-forwards-centers)"
                    :items="formationItems"
                    :value="evaluation.formation ?? ''"
                    :disabled="!team.canEdit.value"
                    @change="changeFormation"
                  />
                  <button
                    type="button"
                    class="chip rounded-r-[10px] w-14 !min-h-14 grid place-items-center disabled:opacity-50"
                    :disabled="!team.canReset.value"
                    :aria-label="RESET_TEXT[resetMode].label"
                    :title="RESET_TEXT[resetMode].title"
                    @click="resetDialog?.open()"
                  >
                    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M4 4v6h6M4.5 15a8 8 0 1 0 1.9-8.3L4 10" /></svg>
                  </button>
                </div>
                <div class="court court-warm rounded-[10px] border border-(--line) sm:flex-1 min-w-0 h-[440px] sm:h-[520px]" :class="{ 'sm:ml-16': readOnly }">
                  <CourtLines />
                  <div v-for="{ slot, spot } in courtSpots" :key="slot.slot" class="absolute -translate-x-1/2 -translate-y-1/2" :class="spot">
                    <PlayerToken
                      :place="slot"
                      :player="playerOf(slot)"
                      :captain="slot.playerId !== null && slot.playerId === draft.captainPlayerId"
                      :played="isPlayed(slot)"
                      :movable="movable(slot)"
                      :picked="drag.dragging.value === slot.slot"
                      :target="isTarget(slot)"
                      :over="isOver(slot)"
                      :can-trade="team.canTrade.value"
                      :fixtures="fixturesOf(slot)"
                      :score="scoreOf(slot)"
                      compact
                      @open="cardPlayer = $event"
                      @sell="sell"
                      @find="findPlayer"
                    />
                  </div>
                </div>
              </div>

              <!-- The court's own tokens, so every slot looks the same (the plates a little lighter, to show on the dark page). Two rows: 6th man over the coach, a gap, then the bench 2x2 (on a phone the bench goes below). ml-16: the toolbar and its gap. -->
              <div class="mt-4 sm:ml-16 grid justify-center gap-x-10 lg:gap-x-16 xl:gap-x-9 2xl:gap-x-20 gap-y-8 sm:grid-cols-[auto_auto]">
                <div>
                  <h3 class="display font-bold text-lg leading-tight mb-5 uppercase text-center">6th <span class="sr-only">man &amp; coach</span> <span class="text-sm font-semibold text-(--muted)">(100% FPT)</span></h3>
                  <ul class="reserve-grid grid-cols-2 sm:grid-cols-1">
                    <li v-for="s in ofRole('SIXTH')" :key="s.slot" class="pale-slot">
                      <span class="sr-only">6th man</span>
                      <PlayerToken
                        :place="s"
                        :player="playerOf(s)"
                        :captain="false"
                        :played="isPlayed(s)"
                        :movable="movable(s)"
                        :picked="drag.dragging.value === s.slot"
                        :target="isTarget(s)"
                        :over="isOver(s)"
                        :can-trade="team.canTrade.value"
                        :fixtures="fixturesOf(s)"
                        :score="scoreOf(s)"
                        compact
                        @open="cardPlayer = $event"
                        @sell="sell"
                        @find="findPlayer"
                      />
                    </li>
                    <li v-for="s in ofRole('COACH')" :key="s.slot" class="pale-slot pale-slot-dim">
                      <span class="sr-only">Head coach</span>
                      <PlayerToken
                        :place="s"
                        :player="playerOf(s)"
                        :captain="false"
                        :played="false"
                        :movable="false"
                        :picked="false"
                        :target="false"
                        :can-trade="team.canTrade.value"
                        :fixtures="fixturesOf(s)"
                        :score="scoreOf(s)"
                        compact
                        @open="cardPlayer = $event"
                        @sell="sell"
                        @find="findPlayer"
                      />
                    </li>
                  </ul>
                </div>
                <div>
                  <h3 class="display font-bold text-lg leading-tight mb-5 uppercase text-center">Bench <span class="text-sm font-semibold text-(--muted)">(50% FPT)</span></h3>
                  <ul class="reserve-grid grid-cols-2 pale-slot">
                    <li v-for="s in benchSlots" :key="s.slot">
                      <span class="sr-only">Bench</span>
                      <PlayerToken
                        :place="s"
                        :player="playerOf(s)"
                        :captain="false"
                        :played="isPlayed(s)"
                        :movable="movable(s)"
                        :picked="drag.dragging.value === s.slot"
                        :target="isTarget(s)"
                        :over="isOver(s)"
                        :can-trade="team.canTrade.value"
                        :fixtures="fixturesOf(s)"
                        :score="scoreOf(s)"
                        compact
                        @open="cardPlayer = $event"
                        @sell="sell"
                        @find="findPlayer"
                      />
                    </li>
                  </ul>
                </div>
              </div>
            </div>
          </section>
        </div>

        <MarketPanel
          ref="marketPanel"
          v-model:position="position"
          :market="market"
          :error="marketError"
          :in-team="inTeam"
          :can-trade="team.canTrade.value"
          :closed-text="closedText"
          :bank="evaluation.bank"
          @buy="buy"
          @sell="sell"
          @open="cardPlayer = $event"
        />
      </div>

      <TeamToast :toast="toast" />
      <ResetDialog ref="resetDialog" :mode="resetMode" :round-number="state.round?.number ?? null" :last-turn="lastTurn" @confirm="reset" />
      <PlayerCardDialog
        :player="cardPlayer"
        :moves="cardMoves"
        :actions="cardActions"
        @close="cardPlayer = null"
        @move="moveFromCard"
        @captain="fromCard(makeCaptain, $event)"
        @sell="fromCard(sell, $event)"
        @buy="fromCard(buy, $event)"
      />
      <div v-if="drag.point.value && draggedPlayer" class="drag-ghost" :style="ghostStyle" aria-hidden="true">
        <span class="flex items-center gap-2 bg-(--ink) border-2 border-(--orange) rounded-full pr-3 shadow-lg">
          <PlayerPhoto :url="draggedPlayer.headshotUrl" :label="draggedPlayer.position" size="sm" />
          <span class="display font-bold">{{ shortName(draggedPlayer) }}</span>
        </span>
      </div>
    </template>
  </div>
</template>
