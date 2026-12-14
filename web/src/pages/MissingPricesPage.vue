<script setup lang="ts">
import { ref } from 'vue';
import type { GamePlayer } from '@/api/types';
import LoadState from '@/components/LoadState.vue';
import PaginationBar from '@/components/PaginationBar.vue';
import PriceEntry from '@/components/PriceEntry.vue';
import { useDebounced } from '@/composables/useDebounced';
import { useList } from '@/composables/useList';
import { useTeams } from '@/composables/useTeams';
import { seasonLabel } from '@/lib/format';
import { POSITIONS } from '@/lib/game';
import { useSeasonStore } from '@/stores/season';

// Every game player of the season without a price: they stay out of the market until they have one. A saved price
// also becomes the initial value and locks the row (the build leaves locked rows alone); the row then leaves this list.
const season = useSeasonStore();
const teams = useTeams();

const search = ref('');
const team = ref('');
const position = ref('');
const activeOnly = ref(true);
const debouncedSearch = useDebounced(search);
const { data, loading, error, page, reload } = useList<GamePlayer>('/api/game-players', () => ({
  season: season.current,
  noPrice: 'true',
  search: debouncedSearch.value,
  team: team.value,
  position: position.value,
  active: activeOnly.value ? 'true' : '',
  sort: 'team',
}));

const positionLabel = (code: string) => POSITIONS.find((p) => p.value === code)?.label ?? code;
</script>

<template>
  <h1 class="sr-only">Missing prices</h1>
  <section class="card min-w-0" aria-labelledby="mp-title">
    <div class="border-b border-slate-200 px-4 pt-4">
      <h2 id="mp-title" class="font-semibold text-slate-900">
        Missing prices · {{ seasonLabel(season.current) }}<template v-if="data"> · {{ data.total }}</template>
      </h2>
      <p class="mt-1 max-w-3xl pb-4 text-sm text-slate-600">
        Game players with no price. They show in the market as soon as they have one. The price you enter is also their initial value, and the row
        is locked, so the build leaves it alone.
      </p>
    </div>
    <div class="grid gap-3 border-b border-slate-200 p-4 sm:grid-cols-2 lg:grid-cols-5 lg:items-end">
      <div class="sm:col-span-2">
        <label for="mp-search" class="mb-1.5 block text-sm font-medium text-slate-700">Search</label>
        <input id="mp-search" v-model="search" type="search" class="field" placeholder="Name or code" />
      </div>
      <div>
        <label for="mp-team" class="mb-1.5 block text-sm font-medium text-slate-700">Team</label>
        <select id="mp-team" v-model="team" class="field">
          <option value="">All teams</option>
          <option v-for="t in teams" :key="t.code" :value="t.code">{{ t.name }}</option>
        </select>
      </div>
      <div>
        <label for="mp-position" class="mb-1.5 block text-sm font-medium text-slate-700">Position</label>
        <select id="mp-position" v-model="position" class="field">
          <option value="">All</option>
          <option v-for="p in POSITIONS" :key="p.value" :value="p.value">{{ p.label }}</option>
        </select>
      </div>
      <label class="flex h-10 items-center gap-2 text-sm text-slate-700">
        <input v-model="activeOnly" type="checkbox" class="h-4 w-4 rounded border-slate-400 accent-brand-700" /> Active players only
      </label>
    </div>
    <div class="relative overflow-x-auto">
      <table class="w-full text-sm">
        <thead class="bg-slate-50">
          <tr>
            <th scope="col" class="th">Player</th>
            <th scope="col" class="th hidden sm:table-cell">Club</th>
            <th scope="col" class="th hidden sm:table-cell">Position</th>
            <th scope="col" class="th">Price</th>
          </tr>
        </thead>
        <tbody class="divide-y divide-slate-100">
          <tr v-for="p in data?.items" :key="p.id">
            <td class="td">
              <RouterLink :to="`/players/${p.playerCode}`" class="font-medium text-slate-900 hover:text-brand-700">{{ p.name }}</RouterLink>
              <p class="text-xs text-slate-600">{{ p.playerCode }}<template v-if="!p.active"> · inactive</template></p>
              <p class="text-xs text-slate-600 sm:hidden">{{ p.teamName }} · {{ positionLabel(p.position) }}</p>
            </td>
            <td class="td hidden sm:table-cell">{{ p.teamName }}</td>
            <td class="td hidden sm:table-cell">{{ positionLabel(p.position) }}</td>
            <td class="td"><PriceEntry :player="p" id-prefix="mp" @saved="reload()" /></td>
          </tr>
        </tbody>
      </table>
      <LoadState :loading="loading" :error="error" :empty="!data?.items.length" empty-text="Every game player has a price." />
    </div>
    <PaginationBar v-if="data" v-model="page" :pages="data.pages" :total="data.total" label="players without a price" />
  </section>
</template>
