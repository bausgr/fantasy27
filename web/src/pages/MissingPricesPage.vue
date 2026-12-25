<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { api } from '@/api/client';
import type { ChangedPlayer, GamePlayer, Job, PlayerChanges, RoundsResponse } from '@/api/types';
import FormMessage from '@/components/FormMessage.vue';
import JobProgress from '@/components/JobProgress.vue';
import LoadState from '@/components/LoadState.vue';
import PaginationBar from '@/components/PaginationBar.vue';
import PriceEntry from '@/components/PriceEntry.vue';
import { useDebounced } from '@/composables/useDebounced';
import { useList } from '@/composables/useList';
import { useSubmit } from '@/composables/useSubmit';
import { useClubTag, useTeams } from '@/composables/useTeams';
import { seasonLabel } from '@/lib/format';
import { credits, POSITIONS } from '@/lib/game';
import { useSeasonStore } from '@/stores/season';

// Every game player of the season without a price: they stay out of the market until they have one. A saved price
// also becomes the initial value and locks the row (the build leaves locked rows alone); the row then leaves this list.
// "Added during the season" lists the players a build added while a Round was current instead, priced ones too.
const season = useSeasonStore();
const teams = useTeams();

const search = ref('');
const team = ref('');
const position = ref('');
const activeOnly = ref(true);
const addedOnly = ref(false);
const addedRound = ref('');
const rounds = ref<{ id: number; name: string }[]>([]);
watch([addedOnly, () => season.current], async ([on, code]) => {
  addedRound.value = '';
  rounds.value = [];
  if (!on) return;
  try {
    const list = await api<RoundsResponse>('/api/rounds', { query: { season: code } });
    if (addedOnly.value && season.current === code) rounds.value = list.items.map((r) => ({ id: r.id, name: r.name }));
  } catch {
    // The list still works on "All Rounds".
  }
});
const debouncedSearch = useDebounced(search);
const { data, loading, error, page, reload } = useList<GamePlayer>('/api/game-players', () => ({
  season: season.current,
  noPrice: addedOnly.value ? '' : 'true',
  added: addedOnly.value ? 'true' : '',
  addedRound: addedOnly.value ? addedRound.value : '',
  search: debouncedSearch.value,
  team: team.value,
  position: position.value,
  active: activeOnly.value ? 'true' : '',
  sort: 'team',
}));

const positionLabel = (code: string) => POSITIONS.find((p) => p.value === code)?.label ?? code;

// Check for new players: only on a click. The job fetches the rosters, adds the new players (no price, so they show
// in this list) and names every change.
const clubTag = useClubTag();
const check = useSubmit();
const jobId = ref<number | null>(null);
const checking = ref(false);
const changes = ref<PlayerChanges | null>(null);

// During a season simulation the list already shows the simulated Round's squads, and the check compares them with the
// Round before, from the stored rosters: it only reports.
const simulatedRound = ref<number | null>(null);
/** The simulated Round of the result on screen; null = a check with the EuroLeague. */
const resultRound = ref<number | null>(null);
/** False until we know which of the two checks the button runs. */
const modeKnown = ref(false);
const mode = useSubmit();
async function loadMode() {
  const result = await mode.run(() => api<{ round: number | null }>('/api/game-players/simulated-round'));
  if (!result.ok) return;
  simulatedRound.value = result.value.round;
  modeKnown.value = true;
}
onMounted(loadMode);

async function checkSimulatedRound() {
  const result = await check.run(() => api<{ round: number; changes: PlayerChanges }>('/api/game-players/simulated-round/changes'));
  if (!result.ok) return;
  simulatedRound.value = resultRound.value = result.value.round;
  changes.value = result.value.changes;
  void reload();
}

async function startCheck() {
  changes.value = null;
  jobId.value = null;
  resultRound.value = null;
  if (simulatedRound.value !== null) return checkSimulatedRound();
  const result = await check.run(() => api<Job>('/api/game-players/check-new', { method: 'POST' }));
  if (!result.ok) return;
  checking.value = true;
  jobId.value = result.value.id;
}
function checkFinished(job: Job) {
  checking.value = false;
  if (job.status === 'SUCCEEDED') {
    changes.value = (job.result?.['changes'] as PlayerChanges | undefined) ?? null;
    jobId.value = null;
  }
  void reload();
}

const withClub = (p: ChangedPlayer) => `${p.name} (${p.fromTeamCode ? `${clubTag(p.fromTeamCode)} → ` : ''}${clubTag(p.teamCode)}${p.price === undefined ? '' : p.price === null ? ', no price yet' : `, ${credits(p.price)}`})`;
const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const done = computed(() => {
  const c = changes.value;
  if (!c) return [];
  const simulated = resultRound.value !== null;
  return [
    { title: simulated ? `${count(c.added.length, 'player', 'players')} joined` : `${count(c.added.length, 'new player', 'new players')} added`, players: c.added },
    { title: `${count(c.moved.length, 'player', 'players')} changed club`, players: c.moved },
    { title: `${count(c.left.length, 'player', 'players')} left${simulated ? '' : ', now inactive'}`, players: c.left },
    { title: `${count(c.returned.length, 'player', 'players')} active again`, players: c.returned },
    { title: count(c.coaches.length, 'new head coach', 'new head coaches'), players: c.coaches },
    { title: `${count(c.positions.length, 'player', 'players')} changed position`, players: c.positions },
  ].filter((group) => group.players.length > 0);
});
const nothingText = computed(() => {
  if (attention.value.length) return 'No changes made.';
  if (resultRound.value === 1) return 'Round 1 is the start of the season: there is no earlier Round to compare with.';
  if (resultRound.value !== null) return `No changes: the squads are the same as in Round ${resultRound.value - 1}.`;
  return "No changes: the game players match the EuroLeague's rosters.";
});
const attention = computed(() => {
  const c = changes.value;
  if (!c) return [];
  return [
    { title: 'Not added: no position. Set it on the Raw rosters page, then check again', names: c.missingPosition.map(withClub) },
    { title: 'Changed club, but locked: not changed here. Edit the club on the Game players page', names: c.lockedMoved.map(withClub) },
    { title: 'No club any more, but locked: still active. Set inactive on the Game players page', names: c.lockedLeft.map(withClub) },
    { title: 'Rosters that could not be fetched. Check again: until then, a player who joined one of these clubs can show as left', names: c.failedClubs.map(clubTag) },
  ].filter((group) => group.names.length > 0);
});
</script>

<template>
  <h1 class="sr-only">Missing prices</h1>
  <section class="card min-w-0" aria-labelledby="mp-title">
    <div class="space-y-4 border-b border-slate-200 p-4">
      <div class="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="mp-title" class="font-semibold text-slate-900">
            {{ addedOnly ? 'Added during the season' : 'Missing prices' }} · {{ seasonLabel(season.current) }}<template v-if="data"> · {{ data.total }}</template>
          </h2>
          <p v-if="simulatedRound !== null" class="mt-1 max-w-3xl text-sm text-slate-600">
            <span class="font-medium text-slate-900">Simulation: Round {{ simulatedRound }}.</span>
            Players of this Round's squads with no price. The price you enter is also their initial value. It doesn't lock the player, so the next
            simulation can still use them. “Check for new players” compares this Round's squads with the Round before, from your own data, during Trades open only.
          </p>
          <p v-else class="mt-1 max-w-3xl text-sm text-slate-600">
            Game players with no price. They show in the market as soon as they have one. The price you enter is also their initial value, and the row
            is locked, so the build leaves it alone. “Check for new players” compares the clubs' rosters with the EuroLeague's, during Trades open only.
          </p>
        </div>
        <button type="button" class="btn-primary shrink-0" :disabled="!modeKnown || check.saving.value || checking" @click="startCheck">
          <i class="fa-solid fa-user-plus" aria-hidden="true"></i>Check for new players
        </button>
      </div>
      <FormMessage :message="check.message.value || mode.message.value" />
      <JobProgress :job-id="jobId" label="Check for new players" @finished="checkFinished" />
      <div aria-live="polite">
        <section v-if="changes" class="space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm text-slate-700" aria-label="Result of the check">
          <p v-if="resultRound !== null && resultRound > 1 && done.length">Round {{ resultRound }} compared with Round {{ resultRound - 1 }}. The simulation has already updated the squads.</p>
          <p v-if="!done.length" class="font-medium text-slate-900">{{ nothingText }}</p>
          <div v-for="group in done" :key="group.title">
            <h3 class="font-medium text-slate-900">{{ group.title }}</h3>
            <p>{{ group.players.map(withClub).join(', ') }}</p>
          </div>
          <div v-if="attention.length" class="space-y-2 rounded-lg bg-amber-50 p-3 text-amber-900 ring-1 ring-amber-200 ring-inset">
            <h3 class="font-medium">Needs your attention</h3>
            <p v-for="group in attention" :key="group.title"><span class="font-medium">{{ group.title }}:</span> {{ group.names.join(', ') }}</p>
          </div>
        </section>
      </div>
    </div>
    <div class="grid gap-3 border-b border-slate-200 p-4 sm:grid-cols-2 lg:grid-cols-4 lg:items-end">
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
      <label class="flex h-10 items-center gap-2 text-sm text-slate-700">
        <input v-model="addedOnly" type="checkbox" class="h-4 w-4 rounded border-slate-400 accent-brand-700" /> Added during the season
      </label>
      <div v-if="addedOnly">
        <label for="mp-round" class="mb-1.5 block text-sm font-medium text-slate-700">Added in</label>
        <select id="mp-round" v-model="addedRound" class="field">
          <option value="">All Rounds</option>
          <option v-for="r in rounds" :key="r.id" :value="String(r.id)">{{ r.name }}</option>
        </select>
      </div>
    </div>
    <div class="relative overflow-x-auto">
      <table class="w-full text-sm">
        <thead class="bg-slate-50">
          <tr>
            <th scope="col" class="th">Player</th>
            <th scope="col" class="th hidden sm:table-cell">Club</th>
            <th scope="col" class="th hidden sm:table-cell">Position</th>
            <th v-if="addedOnly" scope="col" class="th hidden sm:table-cell">Added</th>
            <th scope="col" class="th">Price</th>
          </tr>
        </thead>
        <tbody class="divide-y divide-slate-100">
          <tr v-for="p in data?.items" :key="p.id">
            <td class="td">
              <RouterLink :to="`/players/${p.playerCode}`" class="font-medium text-slate-900 hover:text-brand-700">{{ p.name }}</RouterLink>
              <p class="text-xs text-slate-600">{{ p.playerCode }}<template v-if="!p.active"> · inactive</template></p>
              <p class="text-xs text-slate-600 sm:hidden">{{ p.teamName }} · {{ positionLabel(p.position) }}<template v-if="addedOnly && p.addedRound"> · Round {{ p.addedRound.number }}</template></p>
            </td>
            <td class="td hidden sm:table-cell">{{ p.teamName }}</td>
            <td class="td hidden sm:table-cell">{{ positionLabel(p.position) }}</td>
            <td v-if="addedOnly" class="td hidden sm:table-cell">{{ p.addedRound ? `Round ${p.addedRound.number}` : '–' }}</td>
            <td class="td">
              <span v-if="p.price !== null" class="num font-medium text-slate-900">{{ credits(p.price) }}</span>
              <PriceEntry v-else :player="p" id-prefix="mp" @saved="reload()" />
            </td>
          </tr>
        </tbody>
      </table>
      <LoadState :loading="loading" :error="error" :empty="!data?.items.length" :empty-text="addedOnly ? 'No players match these filters.' : 'Every game player has a price.'" />
    </div>
    <PaginationBar v-if="data" v-model="page" :pages="data.pages" :total="data.total" :label="addedOnly ? 'players added' : 'players without a price'" />
  </section>
</template>
