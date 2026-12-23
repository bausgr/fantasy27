<script setup lang="ts">
// The team builder: status cards, the court (starting five), 6th man, bench and head coach, and the market.
// Every move is checked at once with the shared rules; the server keeps the draft and checks it again on Save.
import { computed, onMounted, ref, watch } from 'vue';
import type { Position, Role, Slot } from '@shared/team-rules';
import type { Market, MarketFixture, MarketPlayer, TeamPlayerView } from '@shared/userteams';
import CourtLines from '~/components/CourtLines.vue';
import FormAlert from '~/components/FormAlert.vue';
import LiveScores from '~/components/team/LiveScores.vue';
import MarketPanel from '~/components/team/MarketPanel.vue';
import PlayerCardDialog from '~/components/team/PlayerCardDialog.vue';
import PlayerPhoto from '~/components/team/PlayerPhoto.vue';
import PlayerToken from '~/components/team/PlayerToken.vue';
import ReserveRow from '~/components/team/ReserveRow.vue';
import ResetDialog from '~/components/team/ResetDialog.vue';
import TeamStatusCards from '~/components/team/TeamStatusCards.vue';
import ToolbarMenu from '~/components/team/ToolbarMenu.vue';
import { apiRequest } from '~/composables/useApi';
import { useDragSlots } from '~/composables/useDragSlots';
import { useGameState } from '~/composables/useGameState';
import { useTeamDraft } from '~/composables/useTeamDraft';
import { useTeamScores } from '~/composables/useTeamScores';
import { useUserteamsStore } from '~/stores/userteams';
import { isReadOnlyStatus, STATUS_LABEL } from '~/utils/game';
import { shortName } from '~/utils/team';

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
// The status as of now: it turns to Game locked at the lock second, without a reload.
const status = team.status;
const readOnly = computed(() => isReadOnlyStatus(status.value));
// The lock (or the end of the games) moves the points on: read them again.
watch(readOnly, (locked) => {
  if (locked && state.value?.team.saved) void loadScores();
});
// Every other move of the game (games final → Check live scores, a completed Turn → Substitutions or Trades open)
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
/**
 * Round points on the court and the bench, from the latest locked lineup: while the Turn is locked, and in
 * Substitutions open for the players who have played (a Turn 1 player keeps his points through Turn 2).
 */
const scoreOf = (s: Slot) => {
  const current = scores.value?.current;
  if (!current || s.playerId === null) return undefined;
  if (!readOnly.value && !(status.value === 'SUBS_OPEN' && isPlayed(s))) return undefined;
  const scored = current.slots.find((x) => x.player?.id === s.playerId);
  return scored ? { points: scored.roundPoints, dnp: scored.roundDnp } : undefined;
};
const isPlayed = (s: Slot) => s.playerId !== null && played.value.has(s.playerId);
const ofRole = (role: Role) => draft.value?.slots.filter((s) => s.role === role) ?? [];

// Court spots: guards at the bottom, forwards in the middle, centers at the top, spread by count.
const SPOT_X: Record<number, string[]> = { 1: ['left-[50%]'], 2: ['left-[28%]', 'left-[72%]'], 3: ['left-[16%]', 'left-[50%]', 'left-[84%]'] };
const SPOT_Y: Record<'G' | 'F' | 'C', string> = { G: 'top-[83%]', F: 'top-[50%]', C: 'top-[17%]' };
const courtSpots = computed(() =>
  (['G', 'F', 'C'] as const).flatMap((pos) => {
    const list = ofRole('STARTER').filter((s) => s.position === pos);
    return list.map((s, i) => ({ slot: s, spot: `${SPOT_X[list.length]?.[i] ?? 'left-[50%]'} ${SPOT_Y[pos]}` }));
  }),
);

const hint = computed(() => {
  if (!team.canEdit.value) return '';
  return 'Drag a player onto another to swap them (on a phone, press and hold first), or open his card and use Substitute.';
});
const saveHint = computed(() => {
  if (!state.value?.round) return 'Teams can be saved once the game has a current Round.';
  if (evaluation.value && !evaluation.value.complete) return 'Pick 10 players, a head coach and a captain to save.';
  return '';
});
const CLOSED_TEXT: Record<string, string> = { SUBS_OPEN: 'No trades between Turns', GAME_LOCKED: 'Game locked', CHECK_LIVE_SCORES: 'Final scores being checked' };
const closedText = computed(() => CLOSED_TEXT[status.value ?? ''] ?? '');

// --- Moves ------------------------------------------------------------------------------------------------
const bankText = () => `${evaluation.value?.bank.toFixed(1) ?? '–'} credits left.`;

function buy(p: MarketPlayer | TeamPlayerView) {
  message.value = team.buy(p.id) ?? `${shortName(p)} bought. ${bankText()}`;
}
function sell(p: TeamPlayerView) {
  message.value = team.sell(p.id) ?? `${shortName(p)} sold. ${bankText()}`;
}
/** The starting five for the CAP menu (guards first); empty slots are left out. */
const starters = computed(() =>
  (['G', 'F', 'C'] as const).flatMap((pos) => ofRole('STARTER').filter((s) => s.position === pos)).flatMap((s) => playerOf(s) ?? []),
);
const captainItems = computed(() => starters.value.map((p) => ({ value: String(p.id), label: shortName(p), prefix: p.position })));
function makeCaptain(p: TeamPlayerView) {
  message.value = team.setCaptain(p.id) ?? `${shortName(p)} is your captain.`;
}
function pickCaptain(id: string) {
  const p = starters.value.find((s) => String(s.id) === id);
  if (p) makeCaptain(p);
}
function changeFormation(formation: string) {
  message.value = team.setFormation(formation) ?? `Formation ${formation}.`;
}
function findPlayer(pos: Position) {
  position.value = pos;
  marketPanel.value?.focusSearch();
}
function randomTeam() {
  message.value = team.random() ?? 'Random team picked. Save it to keep it.';
}
function reset() {
  team.reset();
  message.value = status.value === 'TRADES_OPEN' && !neverSaved.value ? 'Team reset to the start of the Round.' : 'Changes reset.';
}
async function save() {
  // The button stays on with unsaved changes: say what is missing instead of doing nothing.
  if (saveHint.value) {
    message.value = saveHint.value;
    return;
  }
  const error = await team.save();
  message.value = error ?? 'Team saved.';
  if (!error) void store.load(true);
}

// --- Drag and drop, and the card's "Move to" (the same swap) ------------------------------------------
const slotOf = (no: number) => draft.value?.slots.find((s) => s.slot === no);
/** A player who can be moved: on my team, not the coach, not played this Round, while I can edit. */
const movable = (s: Slot | undefined) => !!s && s.playerId !== null && s.role !== 'COACH' && !isPlayed(s) && team.canEdit.value;
const drag = useDragSlots(
  (from, to) => {
    // A drop anywhere but a lit-up slot does nothing.
    if (!validTargets.value.has(to)) return;
    message.value = team.swap(from, to) ?? 'Players swapped.';
  },
  (slot) => movable(slotOf(slot)),
);
const validTargets = computed(() => {
  const from = drag.dragging.value;
  if (from === null || !draft.value) return new Set<number>();
  // A player who has played this Round stays where he is: never a drop target either.
  return new Set(draft.value.slots.filter((s) => s.slot !== from && !isPlayed(s) && team.canSwap(from, s.slot)).map((s) => s.slot));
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
  if (!from || !movable(from) || !draft.value) return [];
  return draft.value.slots
    .filter((s) => s.slot !== from.slot && !isPlayed(s) && team.canSwap(from.slot, s.slot))
    .map((s) => {
      const other = playerOf(s);
      return { slot: s.slot, label: `${ROLE_WORD[s.role]} ${s.position}: ${other ? `swap with ${shortName(other)}` : 'empty'}` };
    });
});
/** What the pop-up offers: my player can be made captain or sold, anyone else bought. */
const cardActions = computed(() => {
  const player = cardPlayer.value;
  if (!player || !draft.value) return undefined;
  const slot = draft.value.slots.find((s) => s.playerId === player.id);
  if (!slot) return { buy: team.canTrade.value ? ('open' as const) : ('closed' as const) };
  return {
    captain: team.canEdit.value && slot.role === 'STARTER' && !isPlayed(slot) && draft.value.captainPlayerId !== player.id,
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
  message.value = team.swap(from.slot, to) ?? 'Players swapped.';
  cardPlayer.value = null;
}
</script>

<template>
  <div class="mx-auto max-w-[1360px] px-4 md:px-6 py-6">
    <FormAlert v-if="team.loadError.value" :message="team.loadError.value" />
    <p v-else-if="!state || !draft || !evaluation" class="text-(--muted)" role="status">Loading your team…</p>
    <template v-else>
      <nav v-if="store.teams.length > 1" aria-label="Your teams" class="flex flex-wrap gap-2 mb-4">
        <NuxtLink
          v-for="t in store.teams"
          :key="t.id"
          :to="`/team/${t.id}`"
          class="chip tag px-3 grid place-items-center"
          :aria-current="t.id === state.team.id ? 'page' : undefined"
        >
          {{ t.name }}
        </NuxtLink>
      </nav>

      <div class="flex flex-wrap items-center gap-3 mb-4">
        <h1 class="display font-bold text-4xl leading-none mr-auto">{{ state.team.name }}</h1>
        <span v-if="team.dirty.value && team.canEdit.value" class="text-sm font-semibold text-[#f2d16b]">Unsaved changes</span>
        <button v-if="neverSaved && team.canTrade.value" type="button" class="btn btn-ghost" :disabled="!market" @click="randomTeam">Random team</button>
        <button
          v-if="team.canEdit.value"
          type="button"
          class="btn btn-orange tag"
          :disabled="!team.dirty.value || team.saving.value"
          :aria-describedby="saveHint ? 'save-hint' : undefined"
          @click="save"
        >
          {{ team.saving.value ? 'Saving…' : 'Save team' }}
        </button>
      </div>
      <p v-if="team.canEdit.value && saveHint" id="save-hint" class="text-sm text-(--muted) -mt-2 mb-4">{{ saveHint }}</p>

      <div class="grid gap-3 mb-4">
        <p v-if="waitingForTrades" class="bg-(--panel-2) border-l-4 border-(--orange) px-4 py-3">
          <strong>You can pick your players when trades open.</strong> Your team counts from the Round you first save it.
        </p>
        <p v-else-if="neverSaved" class="bg-(--panel-2) border-l-4 border-(--orange) px-4 py-3">
          New team: pick 10 players (4 guards, 4 forwards, 2 centers) and a head coach for {{ state.team.budget.toFixed(1) }} credits. Trades are unlimited in your first Round.
        </p>
        <p v-if="status === 'GAME_LOCKED' && !neverSaved" class="bg-[#3a1712] border-l-4 border-[#ff5c5c] px-4 py-3">
          <strong>Game locked.</strong> Your team is read-only while Turn {{ state.turn?.number }} is played. Live scores update by themselves.
        </p>
        <p v-if="status === 'CHECK_LIVE_SCORES' && !neverSaved" class="bg-[#3a2a0e] border-l-4 border-[#f2b53c] px-4 py-3">
          <strong>Final scores being checked.</strong> Your team stays read-only until Turn {{ state.turn?.number }} is completed; then points and rankings are updated.
        </p>
        <p v-if="status === 'SUBS_OPEN' && !neverSaved" class="bg-(--panel-2) border-l-4 border-(--orange) px-4 py-3">
          <strong>Substitutions open.</strong> Drag players to swap them, pick your captain and formation as often as you like. Players who have played this Round stay where they are. No trades until the next Round.
        </p>
        <p v-if="!state.draftsKept && team.canEdit.value" class="text-sm text-(--muted)">Unsaved changes are lost if you leave this page.</p>
        <FormAlert v-if="team.syncError.value" :message="team.syncError.value" />
        <div v-if="evaluation.errors.length" role="alert" class="bg-[#3a1712] border-l-4 border-(--bad) px-3 py-2 text-sm font-semibold">
          <p v-for="e in evaluation.errors" :key="`${e.code}-${e.slot ?? ''}-${e.playerId ?? ''}`">{{ e.message }}</p>
        </div>
      </div>

      <p class="sr-only" aria-live="polite">{{ message }}</p>
      <TeamStatusCards :state="state" :status="status" :evaluation="evaluation" :value="value" :scores="scores" class="mb-6" />

      <div class="grid gap-6 xl:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
        <section aria-labelledby="squad-h" class="min-w-0">
          <div class="flex flex-wrap items-baseline justify-between gap-2 mb-3">
            <h2 id="squad-h" class="display font-bold text-3xl">Starting five <span class="text-base font-normal text-(--muted) font-[Barlow]">full points</span></h2>
            <p class="text-sm text-(--muted)">{{ hint }}</p>
          </div>
          <!-- Always there, so a message never moves the court. -->
          <p class="mb-3 min-h-5 text-sm font-semibold" aria-hidden="true">{{ message }}</p>
          <div class="drag-zone" :class="{ dragging: drag.dragging.value !== null }" @pointerdown="drag.down" @click.capture="drag.click">
            <div class="flex flex-col sm:flex-row gap-2">
              <div class="flex sm:flex-col gap-1 shrink-0" role="toolbar" aria-label="Court tools">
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
                  :items="state.formations.map((f) => ({ value: f, label: f }))"
                  :value="evaluation.formation ?? ''"
                  :disabled="!team.canEdit.value"
                  @change="changeFormation"
                />
                <button
                  type="button"
                  class="chip w-14 !min-h-14 grid place-items-center disabled:opacity-50"
                  :disabled="!team.canReset.value"
                  :aria-label="status === 'TRADES_OPEN' && !neverSaved ? 'Reset: undo all trades this Round' : 'Reset unsaved changes'"
                  :title="status === 'TRADES_OPEN' && !neverSaved ? 'Reset to the start of the Round' : 'Reset unsaved changes'"
                  @click="resetDialog?.open()"
                >
                  <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M4 4v6h6M4.5 15a8 8 0 1 0 1.9-8.3L4 10" /></svg>
                </button>
              </div>
              <div class="court court-warm border border-(--line) sm:flex-1 min-w-0 h-[372px] sm:h-[400px]">
                <CourtLines />
                <div v-for="{ slot, spot } in courtSpots" :key="slot.slot" class="absolute -translate-x-1/2 -translate-y-1/2" :class="spot">
                  <PlayerToken
                    :place="slot"
                    :player="playerOf(slot)"
                    :captain="slot.playerId !== null && slot.playerId === draft.captainPlayerId"
                    :played="isPlayed(slot)"
                    :picked="drag.dragging.value === slot.slot"
                    :target="isTarget(slot)"
                    :over="isOver(slot)"
                    :can-trade="team.canTrade.value"
                    :can-edit="team.canEdit.value"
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

            <!-- Two rows: 6th man over the coach, a gap, then the bench 2x2. On a phone the bench goes below. -->
            <div class="mt-3 grid gap-x-6 gap-y-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
              <div class="flex flex-col min-w-0">
                <h3 class="display font-bold text-lg leading-tight mb-1.5">6th man &amp; coach</h3>
                <ul class="grid flex-1 auto-rows-fr gap-2 grid-cols-2 sm:grid-cols-1">
                  <ReserveRow
                    v-for="s in ofRole('SIXTH')"
                    :key="s.slot"
                    :place="s"
                    label="6th man"
                    :player="playerOf(s)"
                    :played="isPlayed(s)"
                    :picked="drag.dragging.value === s.slot"
                    :target="isTarget(s)"
                    :over="isOver(s)"
                    :can-trade="team.canTrade.value"
                    :can-edit="team.canEdit.value"
                    :fixtures="fixturesOf(s)"
                    :score="scoreOf(s)"
                    compact
                    show-label
                    @open="cardPlayer = $event"
                    @sell="sell"
                    @find="findPlayer"
                  />
                  <ReserveRow
                    v-for="s in ofRole('COACH')"
                    :key="s.slot"
                    :place="s"
                    label="Head coach"
                    :player="playerOf(s)"
                    :played="false"
                    :picked="false"
                    :target="false"
                    :can-trade="team.canTrade.value"
                    :can-edit="team.canEdit.value"
                    :fixtures="fixturesOf(s)"
                    :score="scoreOf(s)"
                    compact
                    show-label
                    @open="cardPlayer = $event"
                    @sell="sell"
                    @find="findPlayer"
                  />
                </ul>
              </div>
              <div class="flex flex-col min-w-0">
                <h3 class="display font-bold text-lg leading-tight mb-1.5">Bench <span class="text-sm font-normal text-(--muted) font-[Barlow]">half points</span></h3>
                <ul class="grid flex-1 auto-rows-fr gap-2 grid-cols-2">
                  <ReserveRow
                    v-for="s in ofRole('BENCH')"
                    :key="s.slot"
                    :place="s"
                    label="Bench"
                    :player="playerOf(s)"
                    :played="isPlayed(s)"
                    :picked="drag.dragging.value === s.slot"
                    :target="isTarget(s)"
                    :over="isOver(s)"
                    :can-trade="team.canTrade.value"
                    :can-edit="team.canEdit.value"
                    :fixtures="fixturesOf(s)"
                    :score="scoreOf(s)"
                    compact
                    @open="cardPlayer = $event"
                    @sell="sell"
                    @find="findPlayer"
                  />
                </ul>
              </div>
            </div>
          </div>
          <LiveScores v-if="scores && !neverSaved" class="mt-6" :scores="scores" :status="status" />
        </section>

        <MarketPanel
          ref="marketPanel"
          v-model:position="position"
          :market="market"
          :error="marketError"
          :in-team="inTeam"
          :can-trade="team.canTrade.value"
          :closed-text="closedText"
          @buy="buy"
          @sell="sell"
          @open="cardPlayer = $event"
        />
      </div>

      <ResetDialog ref="resetDialog" :mode="status === 'TRADES_OPEN' && !neverSaved ? 'round' : 'saved'" :round-number="state.round?.number ?? null" @confirm="reset" />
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
