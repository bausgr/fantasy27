<script setup lang="ts">
// Schedule: Games (every Round, its Turns and games, with key players) and Difficulty (#difficulty: what each club's
// next opponents allow to guards, forwards and centers). Rounds and games from /api/public/schedule; key players and
// difficulty from the season stats payload.
import { computed, nextTick, onMounted, ref, watch } from 'vue';
import type { ScheduleResponse } from '@shared/stats';
import DifficultyGrid from '~/components/stats/DifficultyGrid.vue';
import ScheduleGameRow from '~/components/stats/ScheduleGameRow.vue';
import { useGameMoved } from '~/composables/useGameState';
import { usePublicContent } from '~/composables/usePublicContent';
import { useSeasonStatsStore } from '~/stores/seasonStats';
import { formatDay } from '~/utils/game';
import { seasonAverages } from '~/utils/stats';

definePageMeta({ layout: 'app' });
useHead({ title: 'Schedule' });

type Tab = 'games' | 'difficulty';
const TABS: { key: Tab; label: string }[] = [
  { key: 'games', label: 'Games' },
  { key: 'difficulty', label: 'Difficulty' },
];

const { data, loading, error, reload } = usePublicContent<ScheduleResponse>(() => '/api/public/schedule');
const store = useSeasonStatsStore();
const stats = computed(() => store.stats);
onMounted(() => void store.load());
// When the game moves on, the played games, the next Rounds and what each club allows change: load both tabs' data again.
useGameMoved(() => {
  void reload();
  void store.load(true);
});

// The tab follows the address (#difficulty). The server never sees the hash, so the first render is the Games tab
// and the hash is read once mounted (reading it earlier breaks hydration).
const route = useRoute();
const tab = ref<Tab>('games');
const fromHash = (hash: string): Tab => (hash === '#difficulty' ? 'difficulty' : 'games');
watch(
  () => route.hash,
  (hash) => (tab.value = fromHash(hash)),
);
onMounted(() => (tab.value = fromHash(route.hash)));
async function select(next: Tab, focus = false) {
  tab.value = next;
  void navigateTo({ hash: next === 'difficulty' ? '#difficulty' : '' }, { replace: true });
  if (focus) {
    await nextTick();
    document.getElementById(`tab-${next}`)?.focus();
  }
}
function onTabKey(e: KeyboardEvent) {
  if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
  e.preventDefault();
  void select(tab.value === 'games' ? 'difficulty' : 'games', true);
}

const clubs = computed(() => new Map((data.value?.clubs ?? []).map((c) => [c.code, c])));
const averages = computed(() => (stats.value ? seasonAverages(stats.value) : new Map<number, number>()));

// The Round shown: the one picked, else the game's current Round, else the next with games to play.
const picked = ref<number | null>(null);
const shownRound = computed(() => {
  const rounds = data.value?.rounds ?? [];
  const want = picked.value ?? data.value?.currentRound ?? stats.value?.nextRound ?? null;
  return rounds.find((r) => r.number === want) ?? rounds[0] ?? null;
});
const strip = ref<HTMLElement | null>(null);
// Two sources, not one array: loading the same Round again must not scroll the page.
watch(
  [() => shownRound.value?.number, strip],
  async () => {
    await nextTick();
    strip.value?.querySelector<HTMLElement>('[aria-pressed="true"]')?.scrollIntoView?.({ inline: 'center', block: 'nearest' });
  },
);
const chipText = (r: { number: number; phase: string }) => (r.phase === 'RS' ? `R${r.number}` : `${r.phase} ${r.number}`);
const pastRound = (n: number) => {
  const current = data.value?.currentRound ?? stats.value?.nextRound ?? null;
  return current !== null && n < current;
};
</script>

<template>
  <div class="mx-auto max-w-[1100px] px-4 md:px-6 py-8">
    <div class="flex flex-wrap items-end justify-between gap-4 mb-5">
      <h1 class="sr-only">Schedule</h1>
      <div role="tablist" aria-label="Schedule views" class="flex gap-1" @keydown="onTabKey">
        <button
          v-for="t in TABS"
          :id="`tab-${t.key}`"
          :key="t.key"
          type="button"
          role="tab"
          aria-controls="schedule-panel"
          :aria-selected="tab === t.key"
          :tabindex="tab === t.key ? 0 : -1"
          class="chip tag px-5 !min-h-11 display text-lg"
          @click="select(t.key)"
        >
          {{ t.label }}
        </button>
      </div>
    </div>

    <div id="schedule-panel" role="tabpanel" :aria-labelledby="`tab-${tab}`">
      <template v-if="tab === 'games'">
        <p v-if="error" role="alert" class="slab p-6 text-(--bad) font-semibold">{{ error }}</p>
        <p v-else-if="loading && !data" role="status" class="slab p-6 text-(--muted)">Loading the schedule…</p>
        <p v-else-if="!shownRound" class="slab p-6 text-(--muted)">The Rounds of this season aren't set up yet.</p>
        <template v-else>
          <nav ref="strip" aria-label="Rounds" class="flex gap-1 overflow-x-auto scroll-x pb-2 mb-6">
            <button
              v-for="r in data!.rounds"
              :key="r.number"
              type="button"
              class="chip shrink-0 tag px-3"
              :class="{ 'text-(--muted)': pastRound(r.number) && r.number !== shownRound.number }"
              :aria-pressed="r.number === shownRound.number"
              :aria-label="`${chipText(r)}, ${r.name}`"
              @click="picked = r.number"
            >
              {{ chipText(r) }}
            </button>
          </nav>
          <section v-for="t in shownRound.turns" :key="t.number" class="mb-8" :aria-labelledby="`turn-${t.number}`">
            <h2 :id="`turn-${t.number}`" class="flex flex-wrap items-baseline gap-x-3 mb-3">
              <span class="display font-bold text-2xl">Turn {{ t.number }}</span>
              <span class="text-(--muted)">{{ formatDay(t.gameDate, { weekday: 'long', day: 'numeric', month: 'long' }) }}</span>
            </h2>
            <ul class="grid gap-2">
              <ScheduleGameRow v-for="g in t.games" :key="g.code" :game="g" :clubs="clubs" :stats="stats" :averages="averages" />
            </ul>
          </section>
          <p v-if="!shownRound.turns.length" class="text-(--muted)">No games in this Round yet.</p>
        </template>
      </template>
      <template v-else>
        <p v-if="store.error && !stats" role="alert" class="slab p-6 text-(--bad) font-semibold">{{ store.error }}</p>
        <p v-else-if="!stats" role="status" class="slab p-6 text-(--muted)">Loading the stats…</p>
        <DifficultyGrid v-else :stats="stats" />
      </template>
    </div>
  </div>
</template>
