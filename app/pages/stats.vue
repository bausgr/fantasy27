<script setup lang="ts">
// Stats centre: Players (the official stats columns plus ours), Teams (club ratings as charts), Difficulty (what each
// club's next opponents allow to guards, forwards and centers) and Suggestions (who to pick for the next Round, and why),
// from the season stats payload, loaded in the browser and aggregated there. In the address: #teams, #difficulty, #suggestions.
import { computed, nextTick, onMounted, ref, watch } from 'vue';
import type { StatsPlayer } from '@shared/stats';
import type { TeamPlayerView } from '@shared/userteams';
import DifficultyGrid from '~/components/stats/DifficultyGrid.vue';
import PlayerStatsTable from '~/components/stats/PlayerStatsTable.vue';
import SuggestionLists from '~/components/stats/SuggestionLists.vue';
import TeamCharts from '~/components/stats/TeamCharts.vue';
import PlayerCardDialog from '~/components/team/PlayerCardDialog.vue';
import { useGameMoved } from '~/composables/useGameState';
import { useSeasonStatsStore } from '~/stores/seasonStats';
import { cardPlayer } from '~/utils/stats';

definePageMeta({ layout: 'app' });
useHead({ title: 'Stats centre' });

type Tab = 'players' | 'teams' | 'difficulty' | 'suggestions';
const TABS: { key: Tab; label: string }[] = [
  { key: 'players', label: 'Players' },
  { key: 'teams', label: 'Teams' },
  { key: 'difficulty', label: 'Difficulty' },
  { key: 'suggestions', label: 'Suggestions' },
];
const store = useSeasonStatsStore();
const stats = computed(() => store.stats);
const tab = ref<Tab>('players');
const card = ref<TeamPlayerView | null>(null);
// When the game moves on, the played games, the next Rounds and what each club allows change.
useGameMoved(() => void store.load(true));

// The tab follows the address (#teams), also when a link changes only the hash. The server never sees the hash, so
// the first render is the Players tab and the hash is read once mounted (reading it earlier breaks hydration).
const route = useRoute();
const fromHash = (hash: string): Tab => TABS.find((t) => t.key !== 'players' && hash === `#${t.key}`)?.key ?? 'players';
watch(
  () => route.hash,
  (hash) => (tab.value = fromHash(hash)),
);
onMounted(() => {
  tab.value = fromHash(route.hash);
  void store.load();
});

// On a narrow phone the four tabs scroll: the open one stays in sight, also when a link opens it. (jsdom has no scrollIntoView.)
watch(tab, async (key) => {
  await nextTick();
  document.getElementById(`tab-${key}`)?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
});

async function select(next: Tab, focus = false) {
  tab.value = next;
  void navigateTo({ hash: next === 'players' ? '' : `#${next}` }, { replace: true });
  if (focus) {
    await nextTick();
    document.getElementById(`tab-${next}`)?.focus();
  }
}
function onTabKey(e: KeyboardEvent) {
  if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
  e.preventDefault();
  const step = e.key === 'ArrowRight' ? 1 : TABS.length - 1;
  void select(TABS[(TABS.findIndex((t) => t.key === tab.value) + step) % TABS.length]!.key, true);
}
function open(p: StatsPlayer) {
  card.value = cardPlayer(p, stats.value?.clubs.get(p.club));
}
</script>

<template>
  <div class="mx-auto max-w-[1400px] px-4 md:px-6 py-8">
    <!-- For screen readers only: the menu already shows where you are. -->
    <h1 class="sr-only">Stats centre</h1>
    <div role="tablist" aria-label="Stats centre views" class="flex gap-1 p-1 -mx-1 -mt-1 mb-4 overflow-x-auto pc-scroll" @keydown="onTabKey">
      <button
        v-for="t in TABS"
        :id="`tab-${t.key}`"
        :key="t.key"
        type="button"
        role="tab"
        aria-controls="stats-panel"
        :aria-selected="tab === t.key"
        :tabindex="tab === t.key ? 0 : -1"
        class="chip tag shrink-0 scroll-mx-1 px-2.5 sm:px-5 !min-h-11 display text-base sm:text-lg"
        @click="select(t.key)"
      >
        {{ t.label }}
      </button>
    </div>

    <div id="stats-panel" role="tabpanel" :aria-labelledby="`tab-${tab}`">
      <p v-if="store.error && !stats" role="alert" class="slab p-6 text-(--bad) font-semibold">{{ store.error }}</p>
      <p v-else-if="!stats" role="status" class="slab p-6 text-(--muted)">Loading the stats…</p>
      <template v-else>
        <PlayerStatsTable v-if="tab === 'players'" :stats="stats" @open="open" />
        <TeamCharts v-else-if="tab === 'teams'" :stats="stats" />
        <DifficultyGrid v-else-if="tab === 'difficulty'" :stats="stats" />
        <SuggestionLists v-else :stats="stats" @open="card = $event" />
      </template>
    </div>
    <PlayerCardDialog :player="card" @close="card = null" />
  </div>
</template>
