<script setup lang="ts">
import { computed, ref } from 'vue';
import type { StatLine } from '@/api/types';
import FetchButton from '@/components/FetchButton.vue';
import LoadState from '@/components/LoadState.vue';
import LockBadge from '@/components/LockBadge.vue';
import PaginationBar from '@/components/PaginationBar.vue';
import SimulationNote from '@/components/SimulationNote.vue';
import StatLineDialog from '@/components/StatLineDialog.vue';
import { useDebounced } from '@/composables/useDebounced';
import { useList } from '@/composables/useList';
import { useClubTag, useTeams } from '@/composables/useTeams';
import { formatShortDate, minutes } from '@/lib/format';
import { useSeasonStore } from '@/stores/season';
import { useToastStore } from '@/stores/toast';

const season = useSeasonStore();
const toast = useToastStore();
const teams = useTeams();
const clubTag = useClubTag();

const search = ref('');
const game = ref('');
const team = ref('');
const locked = ref('');
const debouncedSearch = useDebounced(search);
const debouncedGame = useDebounced(game);
const { data, loading, error, page, reload } = useList<StatLine>(
  '/api/stat-lines',
  () => ({ season: season.current, search: debouncedSearch.value, game: debouncedGame.value.trim().toUpperCase(), team: team.value, locked: locked.value }),
  25,
);

/** During a season simulation the page only shows: the server refuses changes too. */
const viewOnly = computed(() => Boolean(data.value?.simulation));

const lineOpen = ref(false);
const editingLine = ref<StatLine | null>(null);
function editLine(line: StatLine) {
  editingLine.value = line;
  lineOpen.value = true;
}
function changed(message: string) {
  toast.show(message);
  void reload();
}
</script>

<template>
  <h1 class="sr-only">Raw player stats</h1>
  <SimulationNote :simulation="data?.simulation">Stat lines can be changed again once the simulation has ended.</SimulationNote>
  <section class="card min-w-0">
    <div class="grid gap-3 border-b border-slate-200 p-4 sm:grid-cols-2 lg:grid-cols-5 lg:items-end">
      <div class="sm:col-span-2">
        <label for="line-search" class="mb-1.5 block text-sm font-medium text-slate-700">Player</label>
        <input id="line-search" v-model="search" type="search" class="field" placeholder="Name or code" />
      </div>
      <div>
        <label for="line-game" class="mb-1.5 block text-sm font-medium text-slate-700">Game code</label>
        <input id="line-game" v-model="game" type="search" class="field" placeholder="e.g. E2026_150" />
      </div>
      <div>
        <label for="line-team" class="mb-1.5 block text-sm font-medium text-slate-700">Team</label>
        <select id="line-team" v-model="team" class="field">
          <option value="">All teams</option>
          <option v-for="t in teams" :key="t.code" :value="t.code">{{ t.name }}</option>
        </select>
      </div>
      <div>
        <label for="line-locked" class="mb-1.5 block text-sm font-medium text-slate-700">Status</label>
        <select id="line-locked" v-model="locked" class="field">
          <option value="">All</option>
          <option value="true">Locked</option>
          <option value="false">Synced</option>
        </select>
      </div>
      <FetchButton
        class="sm:col-span-2 lg:col-span-5"
        part="stats"
        label="Player stats"
        hint="The stat lines of played games of the game's season that have none yet. A whole season takes long: use npm run sync for that."
        :disabled="Boolean(data?.simulation)"
        @fetched="reload"
      />
    </div>
    <div class="relative overflow-x-auto">
      <table class="num w-full min-w-[48rem] text-sm">
        <thead class="bg-slate-50">
          <tr>
            <th scope="col" class="th">Date</th>
            <th scope="col" class="th">Game</th>
            <th scope="col" class="th">Player</th>
            <th scope="col" class="th">Team</th>
            <th scope="col" class="th text-right">MIN</th>
            <th scope="col" class="th text-right">PTS</th>
            <th scope="col" class="th text-right">REB</th>
            <th scope="col" class="th text-right">AST</th>
            <th scope="col" class="th text-right">PIR</th>
            <th scope="col" class="th">Status</th>
            <th scope="col" class="th"><span class="sr-only">Actions</span></th>
          </tr>
        </thead>
        <tbody class="divide-y divide-slate-100">
          <tr v-for="line in data?.items" :key="`${line.gameCode}/${line.playerCode}`" class="hover:bg-slate-50">
            <td class="td whitespace-nowrap">{{ formatShortDate(line.game?.date) }}</td>
            <td class="td whitespace-nowrap">
              <RouterLink :to="`/games/${line.gameCode}`" class="hover:text-brand-700"><template v-if="line.game">{{ clubTag(line.game.homeCode) }}–{{ clubTag(line.game.awayCode) }}</template></RouterLink>
            </td>
            <td class="td whitespace-nowrap"><RouterLink :to="`/players/${encodeURIComponent(line.playerCode)}`" class="font-medium text-slate-900 hover:text-brand-700">{{ line.player?.name ?? line.playerCode }}</RouterLink></td>
            <td class="td">{{ clubTag(line.teamCode) }}</td>
            <td class="td text-right">{{ line.timePlayed ? minutes(line.timePlayed) : 'DNP' }}</td>
            <td class="td text-right font-semibold">{{ line.points }}</td>
            <td class="td text-right">{{ line.totalRebounds }}</td>
            <td class="td text-right">{{ line.assistances }}</td>
            <td class="td text-right font-semibold">{{ line.valuation }}</td>
            <td class="td"><LockBadge :locked="line.locked" /></td>
            <td class="td text-right">
              <button v-if="!viewOnly" type="button" class="icon-btn" :aria-label="`Edit stats for ${line.player?.name ?? line.playerCode} in ${line.gameCode}`" @click="editLine(line)"><i class="fa-solid fa-pen" aria-hidden="true"></i></button>
            </td>
          </tr>
        </tbody>
      </table>
      <LoadState :loading="loading" :error="error" :empty="!data?.items.length" empty-text="No stat lines match these filters." />
    </div>
    <PaginationBar v-if="data" v-model="page" :pages="data.pages" :total="data.total" label="lines" />
  </section>

  <StatLineDialog
    v-model:open="lineOpen"
    :line="editingLine"
    @saved="changed('Stat line saved and locked.')"
    @deleted="changed('Stat line deleted.')"
  />
</template>
