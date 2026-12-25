<script setup lang="ts">
import { ref } from 'vue';
import type { Game } from '@/api/types';
import FetchButton from '@/components/FetchButton.vue';
import LoadState from '@/components/LoadState.vue';
import LockBadge from '@/components/LockBadge.vue';
import PaginationBar from '@/components/PaginationBar.vue';
import SimulationNote from '@/components/SimulationNote.vue';
import { useDebounced } from '@/composables/useDebounced';
import { useList } from '@/composables/useList';
import { useClubTag, useTeams } from '@/composables/useTeams';
import { formatDate } from '@/lib/format';
import { formatTipOff } from '@/lib/game';
import { useSeasonStore } from '@/stores/season';

const season = useSeasonStore();
const teams = useTeams();
const clubTag = useClubTag();

const search = ref('');
const team = ref('');
const played = ref('');
const locked = ref('');
const debouncedSearch = useDebounced(search);
const { data, loading, error, page, reload } = useList<Game>('/api/games', () => ({
  season: season.current,
  search: debouncedSearch.value,
  team: team.value,
  played: played.value,
  locked: locked.value,
}));

/** Stored score (v2 games list) first, else the sum of the players' points. */
function scoreOf(game: Game): { home: number; away: number } | null {
  if (game.homeScore != null && game.awayScore != null) return { home: game.homeScore, away: game.awayScore };
  if (game.score && game.score.home != null && game.score.away != null) return { home: game.score.home, away: game.score.away };
  return null;
}
const winner = (game: Game, home: boolean) => {
  const s = scoreOf(game);
  return s !== null && (home ? s.home > s.away : s.away > s.home);
};
</script>

<template>
  <h1 class="sr-only">Raw games</h1>
  <SimulationNote :simulation="data?.simulation">Tip-offs are the real ones. Games can be changed again once the simulation has ended.</SimulationNote>
  <section class="card min-w-0">
    <div class="grid gap-3 border-b border-slate-200 p-4 sm:grid-cols-2 lg:grid-cols-5 lg:items-end">
      <div class="sm:col-span-2">
        <label for="game-search" class="mb-1.5 block text-sm font-medium text-slate-700">Search</label>
        <input id="game-search" v-model="search" type="search" class="field" placeholder="Game code or team name" />
      </div>
      <div>
        <label for="game-team" class="mb-1.5 block text-sm font-medium text-slate-700">Team</label>
        <select id="game-team" v-model="team" class="field">
          <option value="">All teams</option>
          <option v-for="t in teams" :key="t.code" :value="t.code">{{ t.name }}</option>
        </select>
      </div>
      <div>
        <label for="game-played" class="mb-1.5 block text-sm font-medium text-slate-700">Played</label>
        <select id="game-played" v-model="played" class="field">
          <option value="">All</option>
          <option value="true">Played</option>
          <option value="false">Upcoming</option>
        </select>
      </div>
      <div>
        <label for="game-locked" class="mb-1.5 block text-sm font-medium text-slate-700">Status</label>
        <select id="game-locked" v-model="locked" class="field">
          <option value="">All</option>
          <option value="true">Locked</option>
          <option value="false">Synced</option>
        </select>
      </div>
      <FetchButton
        class="sm:col-span-2 lg:col-span-5"
        part="games"
        label="Games"
        hint="The schedule, tip-offs, scores and overtimes of the game's season. Edited (locked) rows are kept."
        :disabled="Boolean(data?.simulation)"
        @fetched="reload"
      />
    </div>
    <div class="relative overflow-x-auto">
      <table class="num w-full text-sm">
        <thead class="bg-slate-50">
          <tr>
            <th scope="col" class="th">Date</th>
            <th scope="col" class="th hidden lg:table-cell">Tip-off <span class="font-normal normal-case">(your time)</span></th>
            <th scope="col" class="th hidden sm:table-cell">Round</th>
            <th scope="col" class="th">Game</th>
            <th scope="col" class="th hidden md:table-cell">Code</th>
            <th scope="col" class="th">Status</th>
          </tr>
        </thead>
        <tbody class="divide-y divide-slate-100">
          <tr v-for="game in data?.items" :key="game.gameCode" class="hover:bg-slate-50">
            <td class="td whitespace-nowrap">{{ formatDate(game.date) }}</td>
            <td class="td hidden whitespace-nowrap lg:table-cell">{{ formatTipOff(game.tipOffAt) }}<template v-if="game.tipOffAt && !game.confirmedTime"> (TBC)</template></td>
            <td class="td hidden sm:table-cell">{{ game.round }} {{ game.gameday }}</td>
            <td class="td">
              <RouterLink :to="`/games/${game.gameCode}`" class="inline-flex items-center gap-2 whitespace-nowrap text-slate-900 hover:text-brand-700">
                <span :class="{ 'font-semibold': winner(game, true) }">{{ clubTag(game.homeCode) }}</span>
                <span v-if="game.homeScore != null && game.awayScore != null" class="font-medium">{{ game.homeScore }} – {{ game.awayScore }}<template v-if="game.overtimes"> <abbr :title="`${game.overtimes} overtime${game.overtimes > 1 ? 's' : ''}`">{{ game.overtimes > 1 ? `${game.overtimes}OT` : 'OT' }}</abbr></template></span>
                <span v-else-if="game.score" class="font-medium">{{ game.score.home ?? '–' }} – {{ game.score.away ?? '–' }}</span>
                <span v-else class="text-slate-500">vs</span>
                <span :class="{ 'font-semibold': winner(game, false) }">{{ clubTag(game.awayCode) }}</span>
              </RouterLink>
            </td>
            <td class="td hidden font-mono text-xs md:table-cell">{{ game.gameCode }}</td>
            <td class="td whitespace-nowrap">
              <span v-if="!game.played" class="mr-2 rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700 ring-1 ring-slate-300 ring-inset">Upcoming</span>
              <LockBadge :locked="game.locked" />
            </td>
          </tr>
        </tbody>
      </table>
      <LoadState :loading="loading" :error="error" :empty="!data?.items.length" empty-text="No games match these filters." />
    </div>
    <PaginationBar v-if="data" v-model="page" :pages="data.pages" :total="data.total" label="games" />
  </section>
</template>
