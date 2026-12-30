<!--
  The player pop-up (mockup: design/mockups/player-popup): his numbers and what I can do with him on top, then two
  tabs. Info: next games, trend, Round by Round. Game: one game and how the points add up. Opened from the court, the
  bench, the players list, Stats, Lineups and other teams; only the team builder passes `moves` and `actions`. It
  opens at once with what the page knows of him; his numbers fill in when they arrive, in places kept for them. While
  his game is on it opens on that game and reads his numbers again every minute.
-->
<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, useId, watch } from 'vue';
import type { PlayerCard, TeamPlayerView } from '@shared/userteams';
import AvailabilityBar from '~/components/AvailabilityBar.vue';
import TeamCrest from '~/components/home/TeamCrest.vue';
import ClubJersey from '~/components/team/ClubJersey.vue';
import PlayerGameTab from '~/components/team/PlayerGameTab.vue';
import PlayerHistoryTable from '~/components/team/PlayerHistoryTable.vue';
import PlayerTrend from '~/components/team/PlayerTrend.vue';
import { apiRequest } from '~/composables/useApi';
import { formatDay, formatTime } from '~/utils/game';
import { fixed } from '~/utils/stats';
import { displayName, shortName, signed } from '~/utils/team';

const props = defineProps<{
  player: TeamPlayerView | null;
  /** Where this player of my team can go: the non-drag way to swap (WCAG 2.5.7). Empty: no Substitute. */
  moves?: { slot: number; label: string }[];
  /** What the team builder allows now. `buy`: he isn't in my team and trades are open. */
  actions?: { captain?: boolean; sell?: boolean; buy?: boolean };
}>();
const emit = defineEmits<{ close: []; move: [slot: number]; captain: [player: TeamPlayerView]; sell: [player: TeamPlayerView]; buy: [player: TeamPlayerView] }>();

type Tab = 'info' | 'game';
const TABS: { key: Tab; label: string }[] = [
  { key: 'info', label: 'Info' },
  { key: 'game', label: 'Game' },
];
const uid = useId();
const dialog = ref<HTMLDialogElement | null>(null);
const body = ref<HTMLElement | null>(null);
const head = ref<HTMLElement | null>(null);
const panel = ref<HTMLElement | null>(null);
const tabs = ref<HTMLElement | null>(null);
const card = ref<PlayerCard | null>(null);
const error = ref('');
const loading = computed(() => !card.value && !error.value);
const tab = ref<Tab>('info');
const moving = ref(false);
/** The game shown in the Game tab. */
const gameCode = ref('');
/** The Game tab's games: the live one first. The averages, the trend and the Round by Round table leave it out. */
const games = computed(() => (card.value ? [...(card.value.live ? [card.value.live] : []), ...card.value.games] : []));
/** He chose a tab himself: the arriving card doesn't change it. */
let chose = false;

const coach = computed(() => props.player?.position === 'HC');
/** Stats and Lineups don't know the number on his jersey: it comes with the card. */
const jerseyNumber = computed(() => props.player?.jerseyNumber ?? card.value?.player.jerseyNumber);
const headStats = computed(() => [
  { label: 'Credits', value: fixed(props.player?.price) },
  { label: 'Avg FPT', value: fixed(card.value?.averages.season) },
  { label: 'Gain', value: signed(card.value?.gain) },
  { label: 'Popularity', value: card.value ? `${card.value.pickedPct}%` : '–' },
]);

watch(
  () => props.player,
  async (player) => {
    if (!player) {
      dialog.value?.close();
      return;
    }
    card.value = null;
    error.value = '';
    tab.value = 'info';
    chose = false;
    moving.value = false;
    await nextTick();
    if (props.player === player && !dialog.value?.open) dialog.value?.showModal();
    try {
      const next = await loadCard(player);
      if (props.player !== player) return;
      // Open on the live game, else the last game he played (the newest one when he hasn't played at all).
      gameCode.value = (next.live ?? next.games.find((g) => !g.dnp) ?? next.games[0])?.gameCode ?? '';
      card.value = next;
      if (next.live?.playing && !chose) tab.value = 'game';
    } catch (err) {
      if (props.player !== player) return;
      error.value = err instanceof Error ? err.message : 'The player card could not be loaded.';
    }
  },
);

const LIVE_REFRESH_MS = 60_000;
const loadCard = (player: TeamPlayerView) => apiRequest<PlayerCard>(`/api/public/players/${encodeURIComponent(player.code)}/card`);
/** While his game is on: his numbers again, on the tab and game he looks at. A failed read keeps the old ones. */
async function refreshLive() {
  const player = props.player;
  if (!player || !card.value?.live || document.visibilityState !== 'visible') return;
  try {
    const next = await loadCard(player);
    if (props.player === player) card.value = next;
  } catch {
    // The next minute tries again.
  }
}
let timer: ReturnType<typeof setInterval> | undefined;
watch(
  () => card.value?.live !== undefined,
  (live) => {
    clearInterval(timer);
    timer = live ? setInterval(() => void refreshLive(), LIVE_REFRESH_MS) : undefined;
  },
);
onBeforeUnmount(() => clearInterval(timer));

/** Shows a tab from its start: the panel scrolls on wide screens, the whole card (tabs sticky) on phones. */
async function select(next: Tab, focus = false) {
  chose = true;
  tab.value = next;
  await nextTick();
  if (panel.value) panel.value.scrollTop = 0;
  if (body.value && head.value) body.value.scrollTop = Math.min(body.value.scrollTop, head.value.offsetHeight);
  if (focus) tabs.value?.querySelector<HTMLElement>('[aria-selected="true"]')?.focus({ preventScroll: true });
}
function onTabKey(e: KeyboardEvent) {
  if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
  e.preventDefault();
  void select(tab.value === 'info' ? 'game' : 'info', true);
}
function openGame(code: string) {
  gameCode.value = code;
  void select('game', true);
}
</script>

<template>
  <dialog ref="dialog" class="player-card" :aria-labelledby="`${uid}-title`" @close="emit('close')" @click.self="dialog?.close()">
    <div v-if="player" ref="body" class="pc-body slab">
      <header ref="head" class="pc-head p-4 sm:p-5 grid gap-3">
        <div class="flex items-start gap-4 uppercase">
          <ClubJersey :team-code="player.teamCode" :tag="player.teamTag" :number="jerseyNumber" :coach="coach" size="lg" />
          <div class="min-w-0 flex-1">
            <h2 :id="`${uid}-title`" class="display font-bold text-3xl leading-none"><span class="block font-(family-name:--font-body) text-sm font-normal text-(--muted) leading-tight">{{ displayName(player.firstName) }}</span>{{ ' ' }}{{ shortName(player) }}</h2>
            <p class="text-sm mt-1"><strong class="text-(--orange)">{{ player.position }}</strong> · {{ player.teamName }}</p>
            <p v-if="!player.active" class="mt-1 text-sm normal-case"><span class="inline-block rounded-sm bg-[#b3261e] text-white text-xs font-bold uppercase px-1.5 py-0.5">Inactive</span> Not in the game any more</p>
            <p v-else-if="!coach" class="mt-1"><AvailabilityBar :status="player.availabilityStatus" :label="player.availability" /></p>
          </div>
          <button type="button" class="w-11 h-11 -mt-1 -mr-1 grid place-items-center text-(--text) cursor-pointer" aria-label="Close" @click="dialog?.close()">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
          </button>
        </div>
        <dl class="grid grid-cols-4 bg-(--ink)/50 uppercase">
          <div v-for="s in headStats" :key="s.label" class="flex flex-col-reverse px-1 py-2 text-center">
            <dt class="text-xs max-[359px]:text-[0.6875rem] text-(--muted) mt-1">{{ s.label }}</dt>
            <dd class="num text-2xl leading-none">{{ s.value }}</dd>
          </div>
        </dl>
        <button v-if="actions?.buy" type="button" class="btn btn-orange w-full max-w-xs mx-auto" @click="emit('buy', player)">
          Buy for {{ fixed(player.price) }} credits
        </button>
        <div v-else-if="actions?.captain || moves?.length || actions?.sell" class="flex justify-center gap-6">
          <button v-if="actions?.captain" type="button" class="pc-act" @click="emit('captain', player)">
            <span class="pc-act-icon bg-(--orange) text-(--on-orange) display font-extrabold text-xl" aria-hidden="true">C</span>Captain
          </button>
          <button v-if="moves?.length" type="button" class="pc-act" :aria-expanded="moving" :aria-controls="`${uid}-moves`" @click="moving = !moving">
            <span class="pc-act-icon bg-(--text) text-(--ink)" aria-hidden="true"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M4 9h13l-3-3M20 15H7l3 3" /></svg></span>Substitute
          </button>
          <button v-if="actions?.sell" type="button" class="pc-act" @click="emit('sell', player)">
            <span class="pc-act-icon ring-2 ring-inset ring-(--text)" aria-hidden="true"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4"><path d="M6 6l12 12M18 6L6 18" /></svg></span>Sell
          </button>
        </div>
        <section v-if="moves?.length" v-show="moving" :id="`${uid}-moves`" :aria-labelledby="`${uid}-move-h`">
          <h3 :id="`${uid}-move-h`" class="display font-bold text-xl mb-2">Move to</h3>
          <ul class="flex flex-wrap gap-2">
            <li v-for="m in moves" :key="m.slot">
              <button type="button" class="btn btn-ghost !min-h-11 !px-3 text-sm bg-(--ink)/40" @click="emit('move', m.slot)">{{ m.label }}</button>
            </li>
          </ul>
        </section>
      </header>

      <div ref="tabs" role="tablist" aria-label="Player card views" class="pc-tabs" @keydown="onTabKey">
        <button
          v-for="t in TABS"
          :id="`${uid}-tab-${t.key}`"
          :key="t.key"
          type="button"
          role="tab"
          class="pc-tab"
          :aria-controls="`${uid}-panel`"
          :aria-selected="tab === t.key"
          :tabindex="tab === t.key ? 0 : -1"
          @click="select(t.key)"
        >
          {{ t.label }}
        </button>
      </div>

      <div :id="`${uid}-panel`" ref="panel" role="tabpanel" :aria-labelledby="`${uid}-tab-${tab}`" class="pc-panel p-4 sm:p-5" :class="{ 'pc-loading': loading }">
        <p class="text-sm text-(--muted)" role="status">{{ loading ? 'Loading his numbers…' : '' }}</p>
        <p v-if="error" role="alert" class="text-sm text-(--bad) font-semibold">{{ error }}</p>
        <div v-else-if="card && tab === 'info'" class="grid gap-5 [&>*]:min-w-0">
          <section :aria-labelledby="`${uid}-next`">
            <h3 :id="`${uid}-next`" class="sr-only">Next {{ player.active && card.next.length > 1 ? card.next.length : 'game' }}</h3>
            <div class="text-right mb-2">
              <NuxtLink to="/schedule" class="font-semibold text-(--orange) py-2" @click="dialog?.close()">Schedule <span aria-hidden="true">→</span></NuxtLink>
            </div>
            <!-- An inactive player's club still has games, but not for him. -->
            <p v-if="!player.active || !card.next.length" class="text-sm text-(--muted)">No games scheduled.</p>
            <ul v-else class="slab grid grid-cols-5 py-3">
              <li v-for="g in card.next" :key="g.gameCode" class="flex flex-col items-center gap-0.5 text-center text-sm">
                <span class="sr-only">Round {{ g.round }}: </span>
                <span class="display font-bold text-lg leading-tight">{{ formatDay(g.date, { day: 'numeric', month: 'numeric' }) }}</span>
                <span class="text-xs text-(--muted)">{{ g.confirmed ? formatTime(g.date) : 'TBC' }}</span>
                <span class="pc-crest"><TeamCrest :code="g.opponent.tag" :url="g.opponent.crestUrl" size="w-7 h-7" /></span>
                <span class="font-semibold">{{ g.home ? 'vs' : '@' }} {{ g.opponent.tag }}</span>
              </li>
            </ul>
          </section>
          <p v-if="!card.games.length" class="text-sm text-(--muted)">No games played yet.</p>
          <template v-else>
            <section :aria-labelledby="`${uid}-trend`">
              <h3 :id="`${uid}-trend`" class="sr-only">Trend</h3>
              <PlayerTrend :games="card.games" :averages="card.averages" :price="player.price" />
            </section>
            <section :aria-labelledby="`${uid}-stats`">
              <h3 :id="`${uid}-stats`" class="sr-only">Stats</h3>
              <div class="text-right mb-2">
                <NuxtLink to="/stats" class="font-semibold text-(--orange) py-2" @click="dialog?.close()">All stats <span aria-hidden="true">→</span></NuxtLink>
              </div>
              <PlayerHistoryTable :games="card.games" :coach="coach" @open="openGame" />
            </section>
          </template>
        </div>
        <PlayerGameTab v-else-if="card && games.length" v-model="gameCode" :games="games" :coach="coach" />
        <p v-else-if="card" class="text-sm text-(--muted)">No games played yet.</p>
      </div>
    </div>
  </dialog>
</template>
