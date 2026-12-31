<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { api } from '@/api/client';
import type { SquadChanges } from '@/api/types';
import LoadState from '@/components/LoadState.vue';
import PriceEntry from '@/components/PriceEntry.vue';
import { useClubTag } from '@/composables/useTeams';
import { formatDate } from '@/lib/format';
import { credits } from '@/lib/game';

// Who joined, left or changed club in each Round, from the stored roster dates: the Round's squads at its first lock
// compared with the Round before. Opens on the current Round (the simulated one during a simulation). The page is
// built anew when the season changes, so `season` never changes here.
const props = defineProps<{ season: string }>();
const emit = defineEmits<{ saved: [] }>();

const clubTag = useClubTag();

/** The Round picked in the menu; '' = the current one, which moves on with the game. */
const picked = ref('');
const data = ref<SquadChanges | null>(null);
/** Kept when a load fails, so the menu stays. */
const latest = ref<number | null>(null);
const loading = ref(false);
const error = ref<string | null>(null);
let request = 0;

async function reload() {
  const mine = ++request;
  loading.value = true;
  error.value = null;
  try {
    const result = await api<SquadChanges>('/api/game-players/squad-changes', { query: { season: props.season, round: picked.value } });
    if (mine !== request) return;
    data.value = result;
    latest.value = result.latest;
  } catch (err) {
    if (mine !== request) return;
    data.value = null;
    error.value = err instanceof Error ? err.message : 'Could not load the EuroLeague team changes.';
  } finally {
    if (mine === request) loading.value = false;
  }
}
watch(picked, () => void reload(), { immediate: true });
defineExpose({ reload });

function saved() {
  void reload();
  emit('saved');
}

/** Round 1 has nothing before it, so the menu starts at Round 2. The newest Round first. */
const earlier = computed(() => (latest.value === null ? [] : Array.from({ length: Math.max(0, latest.value - 2) }, (_, i) => latest.value! - 1 - i)));

const joined = computed(() => data.value?.changes?.added ?? []);
const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const others = computed(() => {
  const changes = data.value?.changes;
  if (!changes) return [];
  return [
    { key: 'left', title: `${count(changes.left.length, 'player', 'players')} left`, who: 'Player', date: 'Left', players: changes.left },
    { key: 'moved', title: `${count(changes.moved.length, 'player', 'players')} changed club`, who: 'Player', date: 'Joined', players: changes.moved },
    { key: 'coaches', title: count(changes.coaches.length, 'new head coach', 'new head coaches'), who: 'Coach', date: 'Joined', players: changes.coaches },
  ].filter((group) => group.players.length > 0);
});

const emptyText = computed(() => {
  const value = data.value;
  if (!value) return undefined;
  if (value.round === null) return "The season's first Round hasn't started yet.";
  if (value.round === 1) return 'Round 1 is the start of the season: there is no earlier Round to compare with.';
  if (!value.changes) return `Round ${value.round} or the Round before has no lock time yet, so their squads can't be compared.`;
  return `No changes: the squads are the same as in Round ${value.round - 1}.`;
});
</script>

<template>
  <section class="card min-w-0" aria-labelledby="rsc-title">
    <div class="flex flex-wrap items-end justify-between gap-3 border-b border-slate-200 p-4">
      <div>
        <h2 id="rsc-title" class="font-semibold text-slate-900">EuroLeague team changes<template v-if="data?.round"> · Round {{ data.round }}</template></h2>
        <p class="mt-1 max-w-3xl text-sm text-slate-600">Who joined, left or changed club since the Round before, from the stored roster dates.</p>
      </div>
      <div v-if="earlier.length">
        <label for="rsc-round" class="mb-1.5 block text-sm font-medium text-slate-700">Round</label>
        <select id="rsc-round" v-model="picked" class="field">
          <option value="">Round {{ latest }} (latest)</option>
          <option v-for="n in earlier" :key="n" :value="String(n)">Round {{ n }}</option>
        </select>
      </div>
    </div>
    <div v-if="joined.length" class="relative overflow-x-auto">
      <table class="w-full text-sm">
        <caption class="px-4 pt-3 pb-2 text-left font-medium text-slate-900">{{ count(joined.length, 'new player', 'new players') }}</caption>
        <thead class="bg-slate-50">
          <tr>
            <th scope="col" class="th">Player</th>
            <th scope="col" class="th hidden sm:table-cell">Club</th>
            <th scope="col" class="th hidden sm:table-cell">Joined</th>
            <th scope="col" class="th hidden sm:table-cell">Initial value</th>
            <th scope="col" class="th">Price</th>
          </tr>
        </thead>
        <tbody class="divide-y divide-slate-100">
          <tr v-for="p in joined" :key="p.playerCode">
            <td class="td">
              <RouterLink :to="`/players/${p.playerCode}`" class="font-medium text-slate-900 hover:text-brand-700">{{ p.name }}</RouterLink>
              <p class="text-xs text-slate-600 sm:hidden">{{ clubTag(p.teamCode) }} · {{ formatDate(p.since) }}<template v-if="p.initialValue != null"> · initial {{ credits(p.initialValue) }}</template></p>
            </td>
            <td class="td hidden sm:table-cell">{{ clubTag(p.teamCode) }}</td>
            <td class="td hidden sm:table-cell">{{ formatDate(p.since) }}</td>
            <td class="td num hidden sm:table-cell">{{ p.initialValue == null ? '–' : credits(p.initialValue) }}</td>
            <td class="td">
              <PriceEntry v-if="p.price == null && p.id" :player="{ id: p.id, name: p.name }" id-prefix="rsc" @saved="saved" />
              <span v-else class="num font-medium text-slate-900">{{ p.price == null ? '–' : credits(p.price) }}</span>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
    <div v-for="group in others" :key="group.key" class="relative overflow-x-auto border-t border-slate-200">
      <table class="w-full text-sm sm:table-fixed">
        <caption class="px-4 pt-3 pb-2 text-left font-medium text-slate-900">{{ group.title }}</caption>
        <thead class="bg-slate-50">
          <tr>
            <th scope="col" class="th sm:w-2/5">{{ group.who }}</th>
            <template v-if="group.key === 'moved'">
              <th scope="col" class="th hidden sm:table-cell">From</th>
              <th scope="col" class="th hidden sm:table-cell">To</th>
            </template>
            <th v-else scope="col" class="th hidden sm:table-cell">Club</th>
            <th scope="col" class="th hidden sm:table-cell">{{ group.date }}</th>
          </tr>
        </thead>
        <tbody class="divide-y divide-slate-100">
          <tr v-for="p in group.players" :key="p.playerCode">
            <td class="td">
              <RouterLink :to="`/players/${p.playerCode}`" class="font-medium text-slate-900 hover:text-brand-700">{{ p.name }}</RouterLink>
              <p class="text-xs text-slate-600 sm:hidden"><template v-if="p.fromTeamCode">{{ clubTag(p.fromTeamCode) }} → </template>{{ clubTag(p.teamCode) }}<template v-if="p.since"> · {{ formatDate(p.since) }}</template></p>
            </td>
            <td v-if="group.key === 'moved'" class="td hidden sm:table-cell">{{ p.fromTeamCode ? clubTag(p.fromTeamCode) : '–' }}</td>
            <td class="td hidden sm:table-cell">{{ clubTag(p.teamCode) }}</td>
            <td class="td hidden sm:table-cell">{{ p.since ? formatDate(p.since) : '–' }}</td>
          </tr>
        </tbody>
      </table>
    </div>
    <LoadState :loading="loading" :error="error" :empty="!joined.length && !others.length" :empty-text="emptyText" />
  </section>
</template>
