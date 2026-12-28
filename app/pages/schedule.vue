<script setup lang="ts">
// Schedule: every Round, its Turns and games, with key players. Rounds and games from /api/public/schedule; key players
// from the season stats payload. Difficulty is a tab of the Statistics Centre (Chris, 2026-12-28).
import { computed, nextTick, onMounted, ref, watch } from 'vue';
import type { ScheduleResponse } from '@shared/stats';
import ScheduleGameRow from '~/components/stats/ScheduleGameRow.vue';
import { useGameMoved } from '~/composables/useGameState';
import { usePublicContent } from '~/composables/usePublicContent';
import { useSeasonStatsStore } from '~/stores/seasonStats';
import { formatDay } from '~/utils/game';
import { seasonAverages } from '~/utils/stats';

definePageMeta({ layout: 'app' });
useHead({ title: 'Schedule' });

const { data, loading, error, reload } = usePublicContent<ScheduleResponse>(() => '/api/public/schedule');
const store = useSeasonStatsStore();
const stats = computed(() => store.stats);
onMounted(() => void store.load());
// When the game moves on, the played games and the key players change.
useGameMoved(() => {
  void reload();
  void store.load(true);
});

// Difficulty was #difficulty here: old links open its new place. The server never sees the hash.
const route = useRoute();
onMounted(() => {
  if (route.hash === '#difficulty') void navigateTo({ path: '/stats', hash: '#difficulty' }, { replace: true });
});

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
    <h1 class="sr-only">Schedule</h1>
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
  </div>
</template>
