<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { api, ApiError } from '@/api/client';
import type { AvailabilityStatus, GamePlayer, InjuriesResponse, InjuryPlayer, InjuryRow, Job, Page, SimPoint } from '@/api/types';
import AvailabilityBar from '@/components/AvailabilityBar.vue';
import JobProgress from '@/components/JobProgress.vue';
import LoadState from '@/components/LoadState.vue';
import SimulationNote from '@/components/SimulationNote.vue';
import { useClubTag } from '@/composables/useTeams';
import { formatDateTime } from '@/lib/format';
import { AVAILABILITY } from '@/lib/game';
import { useToastStore } from '@/stores/toast';

// The basketnews injury report: each run replaces the report below and sets the availability of every player the
// scraper looks after (listed → the report's status, not listed → Ready). A status set by hand on Game players sticks
// until it is handed back here. Rows the name matching missed can be matched once; the match is remembered.
const toast = useToastStore();
const clubTag = useClubTag();

const data = ref<InjuriesResponse | null>(null);
const loading = ref(true);
const loadError = ref<string | null>(null);
async function load() {
  loading.value = true;
  try {
    data.value = await api<InjuriesResponse>('/api/injuries');
    loadError.value = null;
    // The chosen team and status stay chosen unless the new report doesn't have them.
    if (!data.value.rows.some((r) => r.teamName === team.value)) team.value = '';
    if (!data.value.rows.some((r) => r.status === status.value)) status.value = '';
    if (data.value.settings) {
      form.enabled = data.value.settings.injuryScraperEnabled;
      form.minutes = data.value.settings.injuryScraperMinutes;
    }
  } catch (err) {
    loadError.value = err instanceof Error ? err.message : 'Could not load the injury report.';
  } finally {
    loading.value = false;
  }
}
onMounted(load);

// The report isn't simulated (older ones aren't stored): the page only says so. Without an answer the note is left out.
const simulation = ref<SimPoint | null>(null);
onMounted(async () => {
  try {
    const { round } = await api<{ round: number | null }>('/api/game-players/simulated-round');
    simulation.value = round === null ? null : { round: `Round ${round}`, turn: null };
  } catch {
    simulation.value = null;
  }
});

// ---- The switch and the interval (game settings) ----
// v-model on a number input gives a number (or '' when emptied; the server answers "Enter a number.").
const form = reactive<{ enabled: boolean; minutes: number | '' }>({ enabled: false, minutes: 60 });
const savingSettings = ref(false);
const minutesError = ref<string | null>(null);
async function saveSettings() {
  savingSettings.value = true;
  minutesError.value = null;
  try {
    await api('/api/game-settings', { method: 'PATCH', body: { injuryScraperEnabled: form.enabled, injuryScraperMinutes: form.minutes } });
    toast.show('Injury report settings saved.');
    await load();
  } catch (err) {
    if (err instanceof ApiError && err.fields['injuryScraperMinutes']) minutesError.value = err.fields['injuryScraperMinutes'][0] ?? 'Check the interval.';
    else toast.show(err instanceof Error ? err.message : 'Could not save the settings.', 'error');
  } finally {
    savingSettings.value = false;
  }
}

// ---- Run now ----
const jobId = ref<number | null>(null);
const starting = ref(false);
async function runNow() {
  starting.value = true;
  try {
    jobId.value = (await api<Job>('/api/injuries/run', { method: 'POST' })).id;
  } catch (err) {
    toast.show(err instanceof Error ? err.message : 'Could not start the run.', 'error');
  } finally {
    starting.value = false;
  }
}
function finished(job: Job) {
  if (job.status === 'SUCCEEDED') {
    const r = job.result ?? {};
    toast.show(`Injury report updated: ${String(r['rows'] ?? 0)} rows, ${String(r['unmatched'] ?? 0)} unmatched, ${String(r['changed'] ?? 0)} players changed.`);
  } else toast.show('The injury run failed. Nothing was changed.', 'error');
  void load();
}

// ---- The report ----
// The team filter goes by the report's own heading, so a heading we don't know can be chosen too.
const unmatchedOnly = ref(false);
const team = ref('');
const status = ref<AvailabilityStatus | ''>('');
const inTeam = (r: InjuryRow) => team.value === '' || r.teamName === team.value;
const inStatus = (r: InjuryRow) => status.value === '' || r.status === status.value;
const candidates = computed(() => (data.value?.rows ?? []).filter((r) => !unmatchedOnly.value || r.player === null));
const rows = computed(() => candidates.value.filter((r) => inTeam(r) && inStatus(r)));
// Each list holds every team or status of the report, with the rows choosing it would show: its numbers follow the
// other filters (so 0 is possible), not its own.
const teamOptions = computed(() => {
  const fits = candidates.value.filter(inStatus);
  const names = [...new Set((data.value?.rows ?? []).map((r) => r.teamName))];
  return { all: fits.length, items: names.map((name) => ({ name, count: fits.filter((r) => r.teamName === name).length })) };
});
/** Worst status first. */
const statusOptions = computed(() => {
  const fits = candidates.value.filter(inTeam);
  const listed = [...AVAILABILITY].reverse().filter((a) => data.value?.rows.some((r) => r.status === a.value));
  return { all: fits.length, items: listed.map(({ value, label }) => ({ value, label, count: fits.filter((r) => r.status === value).length })) };
});
const emptyText = computed(() => {
  if (!data.value?.rows.length) return 'No report yet. Run it once with “Run now”.';
  if (status.value) return 'No player fits these filters.';
  return team.value ? 'Every row of this team is matched.' : 'Every row is matched.';
});
const unmatchedCount = computed(() => (data.value?.rows ?? []).filter((r) => r.player === null).length);

// Matching a row by hand: the club's game players, loaded once per club.
const clubPlayers = ref<Record<string, GamePlayer[]>>({});
const choice = ref<Record<number, string | undefined>>({});
const matching = ref<number | null>(null);
async function loadClub(teamCode: string) {
  if (clubPlayers.value[teamCode] || !data.value?.settings) return;
  try {
    const list = await api<Page<GamePlayer>>('/api/game-players', {
      query: { season: data.value.settings.seasonCode, team: teamCode, pageSize: 100, sort: 'name' },
    });
    clubPlayers.value = { ...clubPlayers.value, [teamCode]: list.items };
  } catch (err) {
    toast.show(err instanceof Error ? err.message : 'Could not load the club’s players.', 'error');
  }
}
async function match(row: InjuryRow) {
  const playerId = Number(choice.value[row.id]);
  if (!playerId) return;
  matching.value = row.id;
  try {
    const updated = await api<InjuryRow>(`/api/injuries/rows/${row.id}/match`, { method: 'POST', body: { playerId } });
    toast.show(`${row.playerName} matched to ${updated.player?.name ?? 'the player'}. Later runs remember it.`);
    await load();
  } catch (err) {
    toast.show(err instanceof Error ? err.message : 'Could not match the row.', 'error');
  } finally {
    matching.value = null;
  }
}

// ---- Players set by hand ----
const handingBack = ref<number | null>(null);
async function handBack(player: InjuryPlayer) {
  handingBack.value = player.id;
  try {
    const updated = await api<InjuryPlayer>(`/api/injuries/players/${player.id}/hand-back`, { method: 'POST' });
    toast.show(`${player.name} is back with the injury report (${updated.availability}).`);
    await load();
  } catch (err) {
    toast.show(err instanceof Error ? err.message : 'Could not hand the player back.', 'error');
  } finally {
    handingBack.value = null;
  }
}
</script>

<template>
  <h1 class="sr-only">Injuries</h1>
  <SimulationNote :simulation="simulation">
    <template #lead>this is today's real report, not that of {{ simulation?.round }}: older ones aren't stored. The game shows these statuses during the simulation too.</template>
  </SimulationNote>
  <section class="card space-y-4 p-5" aria-labelledby="inj-title">
    <div>
      <h2 id="inj-title" class="font-semibold text-slate-900">Injury report</h2>
      <p class="mt-1 max-w-3xl text-sm text-slate-600">
        From the basketnews EuroLeague injury report. Each run replaces the report below and sets the availability of every player it looks after:
        listed players get the report's status, everyone else is Ready. A status you set on
        <RouterLink to="/game-players" class="font-medium text-brand-700 hover:underline">Game players</RouterLink> stays until you hand the player back
        below. A page that looks broken (fewer than 15 clubs) changes nothing.
      </p>
    </div>
    <LoadState :loading="loading" :error="loadError" :empty="!data" />
    <template v-if="data">
      <p v-if="!data.settings" class="text-sm text-slate-700">Save the game settings first.</p>
      <template v-else>
        <form class="flex flex-wrap items-end gap-4" novalidate @submit.prevent="saveSettings">
          <label class="flex h-10 items-center gap-2 text-sm text-slate-700">
            <input v-model="form.enabled" type="checkbox" class="h-4 w-4 rounded border-slate-400 accent-brand-700" />
            Run automatically (only while trades or substitutions are open)
          </label>
          <div>
            <label for="inj-minutes" class="mb-1.5 block text-sm font-medium text-slate-700">Every (minutes)</label>
            <input
              id="inj-minutes"
              v-model="form.minutes"
              type="number"
              min="5"
              max="1440"
              class="field w-28"
              :aria-invalid="minutesError ? true : undefined"
              :aria-describedby="minutesError ? 'inj-minutes-error' : undefined"
            />
            <p v-if="minutesError" id="inj-minutes-error" class="mt-1 text-xs text-rose-800">{{ minutesError }}</p>
          </div>
          <button type="submit" class="btn-secondary" :disabled="savingSettings">Save</button>
          <button type="button" class="btn-primary ml-auto" :disabled="starting" @click="runNow">
            <i class="fa-solid fa-rotate" aria-hidden="true"></i>Run now
          </button>
        </form>
        <dl class="grid gap-3 text-sm sm:grid-cols-3">
          <div>
            <dt class="text-slate-600">Last run</dt>
            <dd class="font-medium text-slate-900">{{ formatDateTime(data.settings.injuryLastRunAt) }}</dd>
          </div>
          <div>
            <dt class="text-slate-600">Report updated by the source</dt>
            <dd class="font-medium text-slate-900">{{ formatDateTime(data.settings.injurySourceUpdatedAt) }}</dd>
          </div>
          <div>
            <dt class="text-slate-600">Rows · unmatched</dt>
            <dd class="num font-medium text-slate-900">{{ data.rows.length }} · {{ unmatchedCount }}</dd>
          </div>
        </dl>
        <p v-if="data.settings.injuryError" class="rounded-lg bg-rose-50 p-3 text-sm text-rose-800" role="alert">
          Last run failed: {{ data.settings.injuryError }}
        </p>
        <JobProgress :job-id="jobId" label="Update injuries" @finished="finished" />
      </template>
    </template>
  </section>

  <section v-if="data?.settings" class="card min-w-0" aria-labelledby="inj-report">
    <div class="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 p-4">
      <h2 id="inj-report" class="font-semibold text-slate-900">Latest report</h2>
      <div class="flex flex-wrap items-center gap-x-6 gap-y-3">
        <div class="flex items-center gap-2">
          <label for="inj-team" class="text-sm font-medium text-slate-700">Team</label>
          <select id="inj-team" v-model="team" class="field w-64">
            <option value="">All teams ({{ teamOptions.all }})</option>
            <option v-for="t in teamOptions.items" :key="t.name" :value="t.name">{{ t.name }} ({{ t.count }})</option>
          </select>
        </div>
        <div class="flex items-center gap-2">
          <label for="inj-status" class="text-sm font-medium text-slate-700">Status</label>
          <select id="inj-status" v-model="status" class="field w-52">
            <option value="">All statuses ({{ statusOptions.all }})</option>
            <option v-for="s in statusOptions.items" :key="s.value" :value="s.value">{{ s.label }} ({{ s.count }})</option>
          </select>
        </div>
        <label class="flex items-center gap-2 text-sm text-slate-700">
          <input v-model="unmatchedOnly" type="checkbox" class="h-4 w-4 rounded border-slate-400 accent-brand-700" /> Unmatched only
        </label>
      </div>
    </div>
    <!-- relative: the sr-only labels in the table are positioned against this box, so they scroll with it instead of
         widening the page on phones. -->
    <div class="relative overflow-x-auto">
      <table class="w-full text-sm">
        <thead class="bg-slate-50">
          <tr>
            <th scope="col" class="th">Club</th>
            <th scope="col" class="th">On the report</th>
            <th scope="col" class="th">Status</th>
            <th scope="col" class="th hidden lg:table-cell">Comment</th>
            <th scope="col" class="th">Our player</th>
          </tr>
        </thead>
        <tbody class="divide-y divide-slate-100">
          <tr v-for="row in rows" :key="row.id" :class="{ 'bg-amber-50': row.player === null }">
            <td class="td">
              <span class="font-medium text-slate-900">{{ row.teamCode ? clubTag(row.teamCode) : '?' }}</span>
              <p class="text-xs text-slate-600">{{ row.teamName }}</p>
            </td>
            <td class="td">
              <span class="font-medium text-slate-900">{{ row.playerName }}</span>
              <p class="text-xs text-slate-600">{{ [row.positionText, row.roundText].filter(Boolean).join(' · ') }}</p>
            </td>
            <td class="td"><AvailabilityBar :status="row.status" /></td>
            <td class="td hidden max-w-md lg:table-cell"><span class="text-slate-700">{{ row.comments ?? '—' }}</span></td>
            <td class="td">
              <template v-if="row.player">
                <RouterLink :to="`/players/${row.player.code}`" class="font-medium text-slate-900 hover:text-brand-700">{{ row.player.name }}</RouterLink>
                <p v-if="row.player.source === 'ADMIN'" class="text-xs text-slate-600">
                  Set by hand: {{ row.player.availability }}
                </p>
              </template>
              <p v-else-if="!row.teamCode" class="text-slate-700">Unknown club heading</p>
              <form v-else class="flex flex-wrap items-center gap-2" @submit.prevent="match(row)">
                <label :for="`inj-match-${row.id}`" class="sr-only">Match {{ row.playerName }} to</label>
                <select
                  :id="`inj-match-${row.id}`"
                  v-model="choice[row.id]"
                  class="field w-56"
                  @focus="loadClub(row.teamCode ?? '')"
                  @pointerdown="loadClub(row.teamCode ?? '')"
                >
                  <!-- undefined, not '': a row has no choice yet, and the select shows the option equal to it. -->
                  <option :value="undefined">Choose a {{ clubTag(row.teamCode) }} player…</option>
                  <option v-for="p in clubPlayers[row.teamCode ?? ''] ?? []" :key="p.id" :value="String(p.id)">{{ p.name }}</option>
                </select>
                <button type="submit" class="btn-secondary" :disabled="!choice[row.id] || matching === row.id">Match</button>
              </form>
            </td>
          </tr>
        </tbody>
      </table>
      <LoadState
        :loading="false"
        :error="null"
        :empty="rows.length === 0"
        :empty-text="emptyText"
      />
    </div>
  </section>

  <section v-if="data?.settings" class="card min-w-0" aria-labelledby="inj-manual">
    <div class="border-b border-slate-200 p-4">
      <h2 id="inj-manual" class="font-semibold text-slate-900">Set by hand</h2>
      <p class="mt-1 text-sm text-slate-600">The injury report leaves these players alone. Hand one back to let the report set his status again.</p>
    </div>
    <ul v-if="data.manual.length" class="divide-y divide-slate-100">
      <li v-for="p in data.manual" :key="p.id" class="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
        <div class="min-w-0">
          <RouterLink :to="`/players/${p.code}`" class="font-medium text-slate-900 hover:text-brand-700">{{ p.name }}</RouterLink>
          <p class="text-xs text-slate-600">{{ clubTag(p.teamCode) }}</p>
        </div>
        <AvailabilityBar :status="p.availabilityStatus" />
        <button type="button" class="btn-secondary" :aria-label="`Hand ${p.name} back to the injury report`" :disabled="handingBack === p.id" @click="handBack(p)">
          Hand back
        </button>
      </li>
    </ul>
    <p v-else class="px-4 py-6 text-sm text-slate-600">No player is set by hand.</p>
  </section>
</template>
