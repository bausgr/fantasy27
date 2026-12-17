<script setup lang="ts">
// Stats: Players (the official stats columns plus ours) and Teams (club ratings as charts), all from the season
// stats payload, loaded in the browser and aggregated there. The Teams tab is #teams in the address.
import { computed, nextTick, onMounted, ref, watch } from 'vue';
import type { StatsPlayer } from '@shared/stats';
import type { TeamPlayerView } from '@shared/userteams';
import PlayerStatsTable from '~/components/stats/PlayerStatsTable.vue';
import TeamCharts from '~/components/stats/TeamCharts.vue';
import PlayerCardDialog from '~/components/team/PlayerCardDialog.vue';
import { useSeasonStatsStore } from '~/stores/seasonStats';
import { cardPlayer } from '~/utils/stats';

definePageMeta({ layout: 'app' });
useHead({ title: 'Stats' });

type Tab = 'players' | 'teams';
const TABS: { key: Tab; label: string }[] = [
  { key: 'players', label: 'Players' },
  { key: 'teams', label: 'Teams' },
];
const store = useSeasonStatsStore();
const stats = computed(() => store.stats);
const tab = ref<Tab>('players');
const card = ref<TeamPlayerView | null>(null);

// The tab follows the address (#teams), also when a link changes only the hash. The server never sees the hash, so
// the first render is the Players tab and the hash is read once mounted (reading it earlier breaks hydration).
const route = useRoute();
const fromHash = (hash: string): Tab => (hash === '#teams' ? 'teams' : 'players');
watch(
  () => route.hash,
  (hash) => (tab.value = fromHash(hash)),
);
onMounted(() => {
  tab.value = fromHash(route.hash);
  void store.load();
});

async function select(next: Tab, focus = false) {
  tab.value = next;
  void navigateTo({ hash: next === 'teams' ? '#teams' : '' }, { replace: true });
  if (focus) {
    await nextTick();
    document.getElementById(`tab-${next}`)?.focus();
  }
}
function onTabKey(e: KeyboardEvent) {
  if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
  e.preventDefault();
  void select(tab.value === 'players' ? 'teams' : 'players', true);
}
function open(p: StatsPlayer) {
  card.value = cardPlayer(p, stats.value?.clubs.get(p.club));
}
const season = computed(() => {
  const code = stats.value?.data.season;
  return code ? `${code.slice(1)}–${String(Number(code.slice(1)) + 1).slice(2)}` : '';
});
</script>

<template>
  <div class="mx-auto max-w-[1400px] px-4 md:px-6 py-8">
    <div class="flex flex-wrap items-end justify-between gap-4 mb-5">
      <div>
        <h1 class="display font-bold text-4xl md:text-5xl leading-none">Stats</h1>
        <p class="text-(--muted) mt-2 min-h-6">
          <template v-if="stats?.lastRound">EuroLeague {{ season }}, after Round {{ stats.lastRound }}.</template>
          <template v-else-if="stats">EuroLeague {{ season }}. No games played yet.</template>
        </p>
      </div>
      <div role="tablist" aria-label="Stats views" class="flex gap-1" @keydown="onTabKey">
        <button
          v-for="t in TABS"
          :id="`tab-${t.key}`"
          :key="t.key"
          type="button"
          role="tab"
          aria-controls="stats-panel"
          :aria-selected="tab === t.key"
          :tabindex="tab === t.key ? 0 : -1"
          class="chip tag px-5 !min-h-11 display text-lg"
          @click="select(t.key)"
        >
          {{ t.label }}
        </button>
      </div>
    </div>

    <div id="stats-panel" role="tabpanel" :aria-labelledby="`tab-${tab}`">
      <p v-if="store.error && !stats" role="alert" class="slab p-6 text-(--bad) font-semibold">{{ store.error }}</p>
      <p v-else-if="!stats" role="status" class="slab p-6 text-(--muted)">Loading the stats…</p>
      <template v-else>
        <PlayerStatsTable v-if="tab === 'players'" :stats="stats" @open="open" />
        <TeamCharts v-else :stats="stats" />
      </template>
    </div>
    <PlayerCardDialog :player="card" @close="card = null" />
  </div>
</template>
