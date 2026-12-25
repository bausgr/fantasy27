<script setup lang="ts">
import { ref } from 'vue';
import type { PlayerListItem } from '@/api/types';
import FetchButton from '@/components/FetchButton.vue';
import LoadState from '@/components/LoadState.vue';
import LockBadge from '@/components/LockBadge.vue';
import PaginationBar from '@/components/PaginationBar.vue';
import SimulationNote from '@/components/SimulationNote.vue';
import { useDebounced } from '@/composables/useDebounced';
import { useList } from '@/composables/useList';
import { useClubTag, useTeams } from '@/composables/useTeams';
import { useSeasonStore } from '@/stores/season';

const season = useSeasonStore();
const teams = useTeams();
const clubTag = useClubTag();

const search = ref('');
const team = ref('');
const position = ref('');
const role = ref('');
const locked = ref('');
const debouncedSearch = useDebounced(search);
const { data, loading, error, page, reload } = useList<PlayerListItem>('/api/players', () => ({
  season: season.current,
  search: debouncedSearch.value,
  team: team.value,
  position: position.value,
  role: role.value,
  locked: locked.value,
}));
</script>

<template>
  <h1 class="sr-only">Raw players</h1>
  <SimulationNote :simulation="data?.simulation">Clubs, numbers and positions are those of that Round; players who joined later are not listed yet.</SimulationNote>
  <section class="card min-w-0">
    <div class="grid gap-3 border-b border-slate-200 p-4 sm:grid-cols-2 lg:grid-cols-6 lg:items-end">
      <div class="sm:col-span-2">
        <label for="player-search" class="mb-1.5 block text-sm font-medium text-slate-700">Search</label>
        <input id="player-search" v-model="search" type="search" class="field" placeholder="Name or code" />
      </div>
      <div>
        <label for="player-team" class="mb-1.5 block text-sm font-medium text-slate-700">Team</label>
        <select id="player-team" v-model="team" class="field">
          <option value="">All teams</option>
          <option v-for="t in teams" :key="t.code" :value="t.code">{{ t.name }}</option>
        </select>
      </div>
      <div>
        <label for="player-position" class="mb-1.5 block text-sm font-medium text-slate-700">Position</label>
        <select id="player-position" v-model="position" class="field">
          <option value="">All</option>
          <option>Guard</option>
          <option>Forward</option>
          <option>Center</option>
        </select>
      </div>
      <div>
        <label for="player-role" class="mb-1.5 block text-sm font-medium text-slate-700">Role</label>
        <select id="player-role" v-model="role" class="field">
          <option value="">Players and coaches</option>
          <option value="J">Players</option>
          <option value="E">Head coaches</option>
        </select>
      </div>
      <div>
        <label for="player-locked" class="mb-1.5 block text-sm font-medium text-slate-700">Status</label>
        <select id="player-locked" v-model="locked" class="field">
          <option value="">All</option>
          <option value="true">Locked</option>
          <option value="false">Synced</option>
        </select>
      </div>
      <FetchButton
        class="sm:col-span-2 lg:col-span-6"
        part="rosters"
        label="Players and coaches"
        hint="Every club's players, head coaches and roster stints of the game's season. Edited (locked) rows are kept."
        :disabled="Boolean(data?.simulation)"
        @fetched="reload"
      />
    </div>
    <div class="relative overflow-x-auto">
      <table class="w-full text-sm">
        <thead class="bg-slate-50">
          <tr>
            <th scope="col" class="th">Player</th>
            <th scope="col" class="th hidden sm:table-cell">Code</th>
            <th scope="col" class="th">Team</th>
            <th scope="col" class="th hidden md:table-cell">#</th>
            <th scope="col" class="th hidden md:table-cell">Position</th>
            <th scope="col" class="th hidden lg:table-cell">Country</th>
            <th scope="col" class="th">Status</th>
          </tr>
        </thead>
        <tbody class="divide-y divide-slate-100">
          <tr v-for="player in data?.items" :key="player.code" class="hover:bg-slate-50">
            <td class="td">
              <RouterLink :to="`/players/${encodeURIComponent(player.code)}`" class="font-medium text-slate-900 hover:text-brand-700">{{ player.name }}</RouterLink>
              <span v-if="player.rosters[0]?.type === 'E'" class="ml-2 text-xs text-slate-600">Coach</span>
            </td>
            <td class="td hidden font-mono text-xs sm:table-cell">{{ player.code }}</td>
            <td class="td">{{ player.rosters[0] ? clubTag(player.rosters[0].teamCode) : '—' }}</td>
            <td class="td num hidden md:table-cell">{{ player.rosters[0]?.dorsal ?? '—' }}</td>
            <td class="td hidden md:table-cell">{{ player.rosters[0]?.positionName ?? '—' }}</td>
            <td class="td hidden lg:table-cell">{{ player.countryName ?? '—' }}</td>
            <td class="td"><LockBadge :locked="player.locked" /></td>
          </tr>
        </tbody>
      </table>
      <LoadState :loading="loading" :error="error" :empty="!data?.items.length" empty-text="No players match these filters." />
    </div>
    <PaginationBar v-if="data" v-model="page" :pages="data.pages" :total="data.total" label="people" />
  </section>
</template>
