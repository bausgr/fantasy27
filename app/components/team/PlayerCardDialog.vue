<!--
  The player pop-up (mockup: design/mockups/player-popup): his numbers and what I can do with him on top, then two
  tabs. Info: next games, trend, Round by Round. Game: one game and how the points add up. Opened from the court, the
  bench, the players list, Stats, Lineups and other teams; only the team builder passes `moves` and `actions`. It
  shows only once its numbers and pictures are there, so nothing moves or fills in afterwards.
-->
<script setup lang="ts">
import { computed, nextTick, ref, useId, watch } from 'vue';
import type { PlayerCard, TeamPlayerView } from '@shared/userteams';
import AvailabilityBar from '~/components/AvailabilityBar.vue';
import TeamCrest from '~/components/home/TeamCrest.vue';
import HotBadge from '~/components/team/HotBadge.vue';
import PlayerGameTab from '~/components/team/PlayerGameTab.vue';
import PlayerHistoryTable from '~/components/team/PlayerHistoryTable.vue';
import PlayerPhoto from '~/components/team/PlayerPhoto.vue';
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
const tab = ref<Tab>('info');
const moving = ref(false);
/** The game shown in the Game tab. */
const gameCode = ref('');

const coach = computed(() => props.player?.position === 'HC');
const headStats = computed(() => [
  { label: 'Credits', value: fixed(props.player?.price) },
  { label: 'Avg FPT', value: fixed(card.value?.averages.season) },
  { label: 'Gain', value: signed(card.value?.gain) },
  { label: 'Picked', value: card.value && card.value.pickedPct !== null ? `${card.value.pickedPct}%` : '–' },
]);

/** The longest wait for pictures: a slow or dead image host never keeps the pop-up closed. */
const IMAGES_MS = 1500;
/** Loads the pictures the pop-up opens with (and the Game tab's) into the browser's cache. */
async function loadImages(player: TeamPlayerView, next: PlayerCard) {
  const game = next.games.find((g) => g.gameCode === gameCode.value);
  const urls = [player.position === 'HC' ? player.crestUrl : null, player.headshotUrl, ...next.next.map((g) => g.opponent.crestUrl), game?.team.crestUrl, game?.opponent.crestUrl];
  const loads = [...new Set(urls.filter((u): u is string => !!u))].map((url) => {
    const img = new Image();
    img.src = url;
    // A picture that fails has its own fallback in the pop-up.
    return typeof img.decode === 'function' ? img.decode().catch(() => undefined) : undefined;
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([Promise.all(loads), new Promise((resolve) => (timer = setTimeout(resolve, IMAGES_MS)))]);
  clearTimeout(timer);
}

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
    moving.value = false;
    try {
      const next = await apiRequest<PlayerCard>(`/api/public/players/${encodeURIComponent(player.code)}/card`);
      if (props.player !== player) return;
      // Open on the last game he played (the newest one when he hasn't played at all).
      gameCode.value = (next.games.find((g) => !g.dnp) ?? next.games[0])?.gameCode ?? '';
      await loadImages(player, next);
      if (props.player !== player) return;
      card.value = next;
    } catch (err) {
      if (props.player !== player) return;
      error.value = err instanceof Error ? err.message : 'The player card could not be loaded.';
    }
    await nextTick();
    if (props.player === player && !dialog.value?.open) dialog.value?.showModal();
  },
);

/** Shows a tab from its start: the panel scrolls on wide screens, the whole card (tabs sticky) on phones. */
async function select(next: Tab, focus = false) {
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
  <p class="sr-only" role="status">{{ player && !card && !error ? 'Loading the player card…' : '' }}</p>
  <dialog ref="dialog" class="player-card" :aria-labelledby="`${uid}-title`" @close="emit('close')" @click.self="dialog?.close()">
    <div v-if="player && (card || error)" ref="body" class="pc-body slab">
      <header ref="head" class="pc-head p-4 sm:p-5 grid gap-3">
        <div class="flex items-start gap-4">
          <PlayerPhoto :url="player.headshotUrl" :crest="player.position === 'HC' ? player.crestUrl : null" :label="player.position" size="lg" />
          <div class="min-w-0 flex-1">
            <h2 :id="`${uid}-title`" class="display font-bold text-3xl leading-none"><span class="block font-[Barlow] text-sm font-normal text-(--muted) leading-tight">{{ displayName(player.firstName) }}</span>{{ ' ' }}{{ shortName(player) }}</h2>
            <p class="text-sm mt-1"><strong class="text-(--orange)">{{ player.position }}</strong> · {{ player.teamName }}</p>
            <p v-if="!coach" class="mt-1"><AvailabilityBar :status="player.availabilityStatus" :label="player.availability" /></p>
            <p v-if="player.hot" class="flex items-center gap-1.5 text-sm font-semibold text-[#f2c14e] mt-1"><span aria-hidden="true"><HotBadge small /></span>Hot: beat his price 3 Rounds in a row</p>
          </div>
          <button type="button" class="w-11 h-11 -mt-1 -mr-1 grid place-items-center text-(--text) cursor-pointer" aria-label="Close" @click="dialog?.close()">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
          </button>
        </div>
        <dl class="grid grid-cols-4 bg-(--ink)/50">
          <div v-for="s in headStats" :key="s.label" class="flex flex-col-reverse px-1 py-2 text-center">
            <dt class="text-xs text-(--muted) mt-1">{{ s.label }}</dt>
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

      <div :id="`${uid}-panel`" ref="panel" role="tabpanel" :aria-labelledby="`${uid}-tab-${tab}`" class="pc-panel p-4 sm:p-5">
        <p v-if="error" role="alert" class="text-sm text-(--bad) font-semibold">{{ error }}</p>
        <div v-else-if="card && tab === 'info'" class="grid gap-5 [&>*]:min-w-0">
          <section :aria-labelledby="`${uid}-next`">
            <div class="flex items-baseline justify-between mb-2">
              <h3 :id="`${uid}-next`" class="display font-bold text-2xl">Next {{ card.next.length > 1 ? card.next.length : 'game' }}</h3>
              <NuxtLink to="/schedule" class="font-semibold text-(--orange) py-2" @click="dialog?.close()">Schedule <span aria-hidden="true">→</span></NuxtLink>
            </div>
            <p v-if="!card.next.length" class="text-sm text-(--muted)">No games scheduled.</p>
            <ul v-else class="slab grid grid-cols-5 py-3">
              <li v-for="g in card.next" :key="g.gameCode" class="flex flex-col items-center gap-0.5 text-center text-sm">
                <span class="sr-only">Round {{ g.round }}: </span>
                <span class="display font-bold text-lg leading-tight">{{ formatDay(g.date, { day: 'numeric', month: 'numeric' }) }}</span>
                <span class="text-xs text-(--muted)">{{ g.confirmed ? formatTime(g.date) : 'TBC' }}</span>
                <span class="pc-crest"><TeamCrest :code="g.opponent.tag" :url="g.opponent.crestUrl" size="w-7 h-7" /></span>
                <span class="font-semibold">{{ g.home ? 'v' : '@' }} {{ g.opponent.tag }}</span>
              </li>
            </ul>
          </section>
          <p v-if="!card.games.length" class="text-sm text-(--muted)">No games played yet.</p>
          <template v-else>
            <section :aria-labelledby="`${uid}-trend`">
              <h3 :id="`${uid}-trend`" class="display font-bold text-2xl mb-2">Trend</h3>
              <PlayerTrend :games="card.games" :averages="card.averages" :price="player.price" />
            </section>
            <section :aria-labelledby="`${uid}-stats`">
              <div class="flex items-baseline justify-between mb-2">
                <h3 :id="`${uid}-stats`" class="display font-bold text-2xl">Stats</h3>
                <NuxtLink to="/stats" class="font-semibold text-(--orange) py-2" @click="dialog?.close()">All stats <span aria-hidden="true">→</span></NuxtLink>
              </div>
              <PlayerHistoryTable :games="card.games" :coach="coach" @open="openGame" />
            </section>
          </template>
        </div>
        <PlayerGameTab v-else-if="card?.games.length" v-model="gameCode" :games="card.games" :coach="coach" />
        <p v-else class="text-sm text-(--muted)">No games played yet.</p>
      </div>
    </div>
  </dialog>
</template>
