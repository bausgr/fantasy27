<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { api } from '@/api/client';
import type { Dashboard } from '@/api/types';
import ToneBadge from '@/components/ToneBadge.vue';
import { useClubTag } from '@/composables/useTeams';
import { formatDate, formatDateTime, formatShortDate, timeAgo } from '@/lib/format';
import { browserTimeZone, formatTipOff, GAME_STATUS_LABEL, GAME_STATUS_TONE } from '@/lib/game';
import { useSeasonStore } from '@/stores/season';

const season = useSeasonStore();
const clubTag = useClubTag();
const timeZone = browserTimeZone();
const data = ref<Dashboard | null>(null);
const error = ref<string | null>(null);

onMounted(async () => {
  try {
    data.value = await api<Dashboard>('/api/dashboard', { query: { season: season.current } });
  } catch (err) {
    error.value = err instanceof Error ? err.message : 'Could not load the dashboard.';
  }
});

const progress = computed(() => {
  const games = data.value?.games;
  return games && games.total ? Math.round((games.played / games.total) * 100) : 0;
});
</script>

<template>
  <h1 class="sr-only">Dashboard</h1>
  <p v-if="error" class="card p-4 text-sm text-rose-800" role="alert">{{ error }}</p>
  <template v-else-if="data">
    <p v-if="data.simulation" class="card mb-6 border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
      <strong class="font-semibold">Simulation:</strong>
      showing the season up to {{ data.simulation.round && data.simulation.turn ? `${data.simulation.round}, Turn ${data.simulation.turn}` : 'the simulated Turn' }}.
      The last stats sync, the locked rows and the panel's EuroLeague data pages show the real season.
    </p>
    <section v-if="data.game.status === 'CHECK_LIVE_SCORES'" class="card mb-6 flex flex-wrap items-center justify-between gap-3 border-amber-300 bg-amber-50 p-4" aria-labelledby="checkTitle">
      <div>
        <h2 id="checkTitle" class="font-semibold text-amber-900">Check results</h2>
        <p class="mt-1 text-sm text-amber-900">Every game of the current Turn is final. Check the final stats, then complete the Turn so scores, ranks and the next status are set.</p>
      </div>
      <RouterLink to="/turn-control" class="btn-primary">Open Turn control</RouterLink>
    </section>
    <section aria-labelledby="gameStateTitle" class="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
      <div class="card p-5">
        <div class="flex items-start justify-between gap-3">
          <h2 id="gameStateTitle" class="text-sm font-medium text-slate-600">Game status</h2>
          <RouterLink to="/settings" class="text-sm font-medium text-brand-700 hover:underline">Settings</RouterLink>
        </div>
        <template v-if="data.game.status">
          <p class="mt-2"><ToneBadge :tone="GAME_STATUS_TONE[data.game.status]" :label="GAME_STATUS_LABEL[data.game.status]" /></p>
          <p class="mt-2 text-xs text-slate-600">
            Season {{ data.game.seasonCode }}<template v-if="data.game.statusChangedAt"> · since {{ formatDateTime(data.game.statusChangedAt) }}</template> · changes by itself (Turn control)
          </p>
        </template>
        <p v-else class="mt-2 text-sm text-slate-700">Not set up yet: save the game settings first.</p>
        <p class="mt-3 text-sm text-slate-700">
          Next lock:
          <template v-if="data.game.nextLock">
            <span class="num font-medium">{{ formatTipOff(data.game.nextLock.lockAt) }}</span>
            <span class="text-slate-600"> · {{ data.game.nextLock.round.name }}, T{{ data.game.nextLock.number }} · your time ({{ timeZone }})</span>
          </template>
          <span v-else class="text-slate-600">none scheduled (build Rounds and Turns)</span>
        </p>
      </div>
      <div class="card p-5">
        <div class="flex items-start justify-between gap-3">
          <h2 class="text-sm font-medium text-slate-600">Score check</h2>
          <span class="text-xs text-slate-600">Stored score vs players' points</span>
        </div>
        <p class="num mt-2 text-3xl font-bold" :class="data.scoreCheck.count ? 'text-rose-800' : 'text-slate-900'">{{ data.scoreCheck.count }}</p>
        <ul v-if="data.scoreCheck.games.length" class="num mt-2 space-y-1 text-sm">
          <li v-for="g in data.scoreCheck.games" :key="g.gameCode">
            <RouterLink :to="`/games/${g.gameCode}`" class="font-medium text-brand-700 hover:underline">{{ g.gameCode }}</RouterLink>
            <span class="text-slate-700"> stored {{ g.homeScore }}–{{ g.awayScore }}, points {{ g.summedHome }}–{{ g.summedAway }}</span>
          </li>
        </ul>
        <p v-else class="mt-2 text-xs text-slate-600">Every played game with stats matches its stored score.</p>
      </div>
      <div class="card p-5">
        <div class="flex items-start justify-between gap-3">
          <h2 class="text-sm font-medium text-slate-600">New messages</h2>
          <RouterLink to="/messages" class="text-sm font-medium text-brand-700 hover:underline">Messages</RouterLink>
        </div>
        <p class="num mt-2 text-3xl font-bold text-slate-900">{{ data.newMessages }}</p>
        <p class="mt-2 text-xs text-slate-600">From the player app's Contact page, not yet handled.</p>
      </div>
      <div class="card p-5">
        <div class="flex items-start justify-between gap-3">
          <h2 class="text-sm font-medium text-slate-600">Userteams</h2>
          <RouterLink to="/userteams" class="text-sm font-medium text-brand-700 hover:underline">View userteams</RouterLink>
        </div>
        <p class="num mt-2 text-3xl font-bold text-slate-900">{{ data.userteams.complete }}<span class="text-lg font-semibold text-slate-600"> / {{ data.userteams.total }}</span></p>
        <p class="mt-2 text-xs text-slate-600">Saved (complete) teams out of all teams created this season.</p>
      </div>
    </section>

    <section aria-label="Season summary" class="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
      <div class="card p-5">
        <p class="text-sm font-medium text-slate-600">Games played</p>
        <p class="num mt-2 text-3xl font-bold text-slate-900">{{ data.games.played }} <span class="text-base font-medium text-slate-500">/ {{ data.games.total }}</span></p>
        <div class="mt-3 h-2 rounded-full bg-slate-100" role="progressbar" :aria-valuenow="progress" aria-valuemin="0" aria-valuemax="100" aria-label="Season progress">
          <div class="h-2 rounded-full bg-brand-600" :style="{ width: `${progress}%` }"></div>
        </div>
        <p class="mt-2 text-xs text-slate-600">{{ progress }}% of the schedule</p>
      </div>
      <div class="card p-5">
        <p class="text-sm font-medium text-slate-600">Games remaining</p>
        <p class="num mt-2 text-3xl font-bold text-slate-900">{{ data.games.remaining }}</p>
        <p class="mt-3 text-xs text-slate-600">
          <template v-if="data.games.next">Next: round {{ data.games.next.gameday }} · {{ formatDate(data.games.next.date) }}</template>
          <template v-else>Season complete</template>
        </p>
      </div>
      <div class="card p-5">
        <p class="text-sm font-medium text-slate-600">Last stats sync</p>
        <p class="mt-2 text-3xl font-bold text-slate-900">{{ timeAgo(data.lastSyncAt) }}</p>
        <p class="mt-3 text-xs text-slate-600">{{ data.lastSyncAt ? formatDateTime(data.lastSyncAt) : 'Run npm run sync to load stats.' }}</p>
      </div>
      <div class="card p-5">
        <p class="text-sm font-medium text-slate-600">Locked rows</p>
        <p class="num mt-2 text-3xl font-bold text-slate-900">{{ data.locked.total }}</p>
        <p class="mt-3 text-xs text-slate-600">
          Edited in the panel; the sync skips them.
          <span class="num">{{ data.locked.players }} players · {{ data.locked.games }} games · {{ data.locked.statLines }} stat lines</span>
        </p>
      </div>
    </section>

    <div class="grid gap-6 xl:grid-cols-5">
      <section class="card min-w-0 xl:col-span-3" aria-labelledby="topTitle">
        <div class="flex items-center justify-between border-b border-slate-200 px-5 py-4">
          <h2 id="topTitle" class="font-semibold text-slate-900">Top 5 by average PIR</h2>
          <span class="text-xs text-slate-600">Min. {{ data.topMinGames }} games</span>
        </div>
        <div class="relative overflow-x-auto">
          <table class="w-full text-sm">
            <thead class="bg-slate-50">
              <tr>
                <th scope="col" class="th">#</th>
                <th scope="col" class="th">Player</th>
                <th scope="col" class="th">Team</th>
                <th scope="col" class="th hidden text-right sm:table-cell">GP</th>
                <th scope="col" class="th hidden text-right sm:table-cell">PTS</th>
                <th scope="col" class="th text-right">PIR</th>
              </tr>
            </thead>
            <tbody class="num divide-y divide-slate-100">
              <tr v-for="(player, index) in data.topPlayers" :key="player.code + player.team">
                <td class="td text-slate-500">{{ index + 1 }}</td>
                <td class="td"><RouterLink :to="`/players/${player.code}`" class="font-medium text-slate-900 hover:text-brand-700">{{ player.name }}</RouterLink></td>
                <td class="td">{{ clubTag(player.team) }}</td>
                <td class="td hidden text-right sm:table-cell">{{ player.games }}</td>
                <td class="td hidden text-right sm:table-cell">{{ player.points.toFixed(1) }}</td>
                <td class="td text-right font-semibold text-slate-900">{{ player.valuation.toFixed(1) }}</td>
              </tr>
            </tbody>
          </table>
          <p v-if="!data.topPlayers.length" class="px-5 py-8 text-center text-sm text-slate-600">No player has {{ data.topMinGames }} games yet.</p>
        </div>
      </section>

      <section class="card min-w-0 xl:col-span-2" aria-labelledby="recentTitle">
        <div class="flex items-center justify-between border-b border-slate-200 px-5 py-4">
          <h2 id="recentTitle" class="font-semibold text-slate-900">Recent games</h2>
          <RouterLink to="/games" class="text-sm font-medium text-brand-700 hover:underline">All games</RouterLink>
        </div>
        <ul class="num divide-y divide-slate-100 text-sm">
          <li v-for="game in data.recentGames" :key="game.gameCode">
            <RouterLink :to="`/games/${game.gameCode}`" class="flex items-center gap-3 px-5 py-3 hover:bg-slate-50">
              <span class="w-16 text-xs text-slate-600">{{ formatShortDate(game.date) }}<br />R{{ game.gameday }}</span>
              <span class="flex-1">
                <span class="flex justify-between" :class="(game.homeScore ?? 0) > (game.awayScore ?? 0) ? 'font-semibold text-slate-900' : 'text-slate-600'">
                  <span>{{ clubTag(game.homeCode) }}</span><span>{{ game.homeScore ?? '–' }}</span>
                </span>
                <span class="flex justify-between" :class="(game.awayScore ?? 0) > (game.homeScore ?? 0) ? 'font-semibold text-slate-900' : 'text-slate-600'">
                  <span>{{ clubTag(game.awayCode) }}</span><span>{{ game.awayScore ?? '–' }}</span>
                </span>
              </span>
            </RouterLink>
          </li>
          <li v-if="!data.recentGames.length" class="px-5 py-8 text-center text-slate-600">No games played yet.</li>
        </ul>
      </section>
    </div>
  </template>
  <p v-else class="text-sm text-slate-600">Loading…</p>
</template>
