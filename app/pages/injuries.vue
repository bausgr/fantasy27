<script setup lang="ts">
// Injuries: every active player who isn't Ready (never the head coaches), the most serious status first, with the
// injury report's comment. Filters: club and status. From the market payload; a row opens the player pop-up.
import { computed, reactive, ref } from 'vue';
import type { Market, MarketPlayer, TeamPlayerView } from '@shared/userteams';
import AvailabilityBar from '~/components/AvailabilityBar.vue';
import TeamCrest from '~/components/home/TeamCrest.vue';
import PlayerCardDialog from '~/components/team/PlayerCardDialog.vue';
import { useGameMoved } from '~/composables/useGameState';
import { usePublicContent } from '~/composables/usePublicContent';
import { displayName, POSITION_NAME } from '~/utils/team';

definePageMeta({ layout: 'app' });
useHead({ title: 'Injuries' });

/** The most serious first: the order of the list and of the menu. */
const STATUSES = [
  ['OUT', 'Out'],
  ['DOUBTFUL', 'Doubtful'],
  ['UNCERTAIN', 'Uncertain'],
  ['QUESTIONABLE', 'Questionable'],
  ['GAME_TIME', 'Game-time decision'],
  ['EXPECTED', 'Expected'],
] as const;
const ORDER = new Map<string, number>(STATUSES.map(([status], i) => [status, i]));
const order = (p: MarketPlayer) => ORDER.get(p.availabilityStatus) ?? STATUSES.length;

const { data, loading, error, reload } = usePublicContent<Market>(() => '/api/public/market');
useGameMoved(() => void reload());

const filters = reactive({ club: '', status: '' });
const card = ref<TeamPlayerView | null>(null);

const players = computed(() =>
  (data.value?.players ?? [])
    .filter((p) => p.position !== 'HC' && p.availabilityStatus !== 'READY')
    .sort((a, b) => order(a) - order(b) || a.teamName.localeCompare(b.teamName) || a.surname.localeCompare(b.surname)),
);
/** Every club, also one with nobody on the list. */
const clubs = computed(() => [...new Map((data.value?.players ?? []).map((p) => [p.teamCode, p.teamName]))].sort((a, b) => a[1].localeCompare(b[1])));
const ofClub = computed(() => players.value.filter((p) => !filters.club || p.teamCode === filters.club));
const list = computed(() => ofClub.value.filter((p) => !filters.status || p.availabilityStatus === filters.status));
/** Players per status in the chosen club, shown in the menu. */
const count = (status: string) => ofClub.value.filter((p) => p.availabilityStatus === status).length;

function reset() {
  filters.club = '';
  filters.status = '';
}
</script>

<template>
  <div class="mx-auto max-w-[1200px] px-4 md:px-6 py-8">
    <h1 class="sr-only">Injuries</h1>
    <p v-if="error && !data" role="alert" class="bg-(--panel) rounded-[10px] p-6 text-(--bad) font-semibold">{{ error }}</p>
    <p v-else-if="!data" role="status" class="bg-(--panel) rounded-[10px] p-6 text-(--muted)">{{ loading ? 'Loading the players…' : 'No players yet.' }}</p>
    <template v-else>
      <div class="bg-(--panel) rounded-[10px] p-4 sm:p-5 mb-4 flex flex-wrap gap-x-4 gap-y-3 items-end">
        <div class="grid gap-1 w-full sm:w-auto">
          <label for="in-club" class="text-xs font-bold uppercase tracking-wider text-(--muted)">Team</label>
          <select id="in-club" v-model="filters.club" class="field sm:!w-auto">
            <option value="">All teams</option>
            <option v-for="[code, name] in clubs" :key="code" :value="code">{{ name }}</option>
          </select>
        </div>
        <div class="grid gap-1 w-full sm:w-auto">
          <label for="in-status" class="text-xs font-bold uppercase tracking-wider text-(--muted)">Status</label>
          <select id="in-status" v-model="filters.status" class="field sm:!w-auto">
            <option value="">All statuses ({{ ofClub.length }})</option>
            <option v-for="[status, label] in STATUSES" :key="status" :value="status">{{ label }} ({{ count(status) }})</option>
          </select>
        </div>
        <button type="button" class="text-sm text-(--orange) underline underline-offset-4 min-h-11 cursor-pointer" @click="reset">Reset filters</button>
        <span class="ml-auto min-h-11 flex items-center text-sm text-(--muted)" aria-live="polite">{{ list.length }} {{ list.length === 1 ? 'player' : 'players' }}</span>
      </div>

      <p v-if="!list.length" class="bg-(--panel) rounded-[10px] p-6 text-(--muted)">No injured or doubtful players here.</p>
      <ul v-else aria-label="Players" class="bg-(--panel) rounded-[10px] p-2 sm:p-3 divide-y divide-(--line)">
        <li v-for="p in list" :key="p.id">
          <button
            type="button"
            class="w-full text-left cursor-pointer rounded-[10px] hover:bg-(--panel-2) px-2 sm:px-3 py-2.5 grid grid-cols-[auto_minmax(0,1fr)] md:grid-cols-[auto_minmax(0,15rem)_13rem_minmax(0,1fr)] gap-x-3 md:gap-x-4 gap-y-1.5 items-center"
            @click="card = p"
          >
            <TeamCrest :code="p.teamTag" :url="p.crestUrl" size="w-9 h-9" />
            <span class="min-w-0">
              <span class="block display text-lg leading-tight uppercase truncate"><span class="font-bold">{{ displayName(p.surname) }}</span> {{ displayName(p.firstName) }}</span>
              <span class="block text-xs text-(--muted)"><span class="capitalize">{{ POSITION_NAME[p.position] }}</span> · {{ p.teamName }}</span>
            </span>
            <AvailabilityBar class="col-start-2 md:col-start-auto" :status="p.availabilityStatus" :label="p.availability" />
            <span v-if="p.availabilityNote" class="col-start-2 md:col-start-auto text-sm text-(--muted) break-words">{{ p.availabilityNote }}</span>
          </button>
        </li>
      </ul>
      <p class="mt-4 px-2 text-sm text-(--muted)">
        Source: <a href="https://basketnews.com/news-212393-euroleague-injury-report-updated.html" target="_blank" rel="noopener noreferrer" class="text-(--orange) underline underline-offset-4">Basketnews.com<span class="sr-only"> (opens in a new tab)</span></a>
      </p>
    </template>
    <PlayerCardDialog :player="card" @close="card = null" />
  </div>
</template>
