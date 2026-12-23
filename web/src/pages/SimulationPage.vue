<script setup lang="ts">
// Testing › Season simulation: runs `npm run sim` as a job from the panel (only where the API allows it).
import { computed, onMounted, ref } from 'vue';
import { api } from '@/api/client';
import type { Job, SimReport, SimulationState } from '@/api/types';
import ConfirmDialog from '@/components/ConfirmDialog.vue';
import JobProgress from '@/components/JobProgress.vue';
import { useSubmit } from '@/composables/useSubmit';
import { formatDateTime } from '@/lib/format';
import { GAME_STATUS_LABEL, JOB_STATUS_LABEL } from '@/lib/game';

const data = ref<SimulationState | null>(null);
const loadError = ref<string | null>(null);
const runningJobId = ref<number | null>(null);
const confirmOpen = ref(false);
/** Own teams the simulation leaves alone: all of them until the admin unticks one. */
const manualIds = ref<number[]>([]);
const start = useSubmit();

async function load() {
  try {
    const first = data.value === null;
    data.value = await api<SimulationState>('/api/simulation');
    if (first) manualIds.value = data.value.myTeams.map((t) => t.id);
    loadError.value = null;
    const last = data.value.lastJob;
    runningJobId.value = last?.status === 'RUNNING' ? last.id : null;
  } catch (err) {
    loadError.value = err instanceof Error ? err.message : 'Could not load the season simulation.';
  }
}
onMounted(load);

const stateLine = computed(() => {
  const s = data.value?.state;
  if (!s) return '';
  const where = s.round === null ? 'No current Round' : `Round ${s.round} · Turn ${s.turn ?? '—'}`;
  const status = s.status ? GAME_STATUS_LABEL[s.status] : '—';
  return `${where} · ${status} · ${s.teams} teams`;
});

const lastJob = computed(() => data.value?.lastJob ?? null);
const lastRunLine = computed(() => {
  const job = lastJob.value;
  if (!job) return 'Never run.';
  const started = job.startedAt ?? job.createdAt;
  const minutes = job.finishedAt ? Math.max(1, Math.round((Date.parse(job.finishedAt) - Date.parse(started)) / 60_000)) : null;
  return `Last run: ${formatDateTime(started)}${minutes === null ? '' : `, ${minutes} min`}, ${JOB_STATUS_LABEL[job.status].toLowerCase()}`;
});
const report = computed<SimReport | null>(() => (lastJob.value?.status === 'SUCCEEDED' && lastJob.value.result ? (lastJob.value.result as unknown as SimReport) : null));
const simUsers = computed(() => report.value?.users.filter((email) => email.startsWith('sim')) ?? []);
const running = computed(() => runningJobId.value !== null);

const manualNames = computed(() => (data.value?.myTeams ?? []).filter((t) => manualIds.value.includes(t.id)).map((t) => t.name));

const confirmText = computed(
  () =>
    `This resets the season to Round 1, empties every team (${data.value?.state.teams ?? 0} now), and plays every Turn up to where the real game stands. ` +
    (manualNames.value.length ? `You play ${manualNames.value.join(' and ')} yourself: emptied too, then left alone. ` : '') +
    "It takes a few minutes and takes no backup: to keep today's data, back it up first.",
);

function askRun() {
  start.reset();
  confirmOpen.value = true;
}
async function confirmRun() {
  const result = await start.run(() => api<Job>('/api/simulation/run', { method: 'POST', body: { manualTeamIds: manualIds.value } }));
  if (!result.ok) return;
  confirmOpen.value = false;
  runningJobId.value = result.value.id;
}
async function finished() {
  runningJobId.value = null;
  await load();
}
</script>

<template>
  <h1 class="sr-only">Season simulation</h1>
  <p v-if="loadError" class="card p-4 text-sm text-rose-800" role="alert">{{ loadError }}</p>
  <template v-else-if="data">
    <section class="card border-2 border-dashed border-rose-300 p-5" aria-labelledby="sim-title">
      <h2 id="sim-title" class="text-lg font-semibold text-slate-900"><i class="fa-solid fa-flask mr-2" aria-hidden="true"></i>Season simulation</h2>
      <p class="mt-2 max-w-prose text-sm text-slate-700">
        Plays the season from Round 1 to where the real game stands, with 10 simulated users and every account that can sign in, 2 teams each. Every run starts again from Round 1: all
        teams are emptied.
      </p>
      <p class="mt-3 text-sm font-medium text-slate-900">Now: {{ stateLine }}</p>
      <p class="mt-1 text-sm text-slate-600">{{ lastRunLine }}</p>
      <p v-if="lastJob?.status === 'FAILED' && lastJob.error" class="mt-2 rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-800" role="alert">{{ lastJob.error }}</p>
      <fieldset v-if="data.myTeams.length" class="mt-4" :disabled="running" aria-describedby="sim-mine-hint">
        <legend class="text-sm font-medium text-slate-900">Teams I play myself</legend>
        <p id="sim-mine-hint" class="mt-1 text-sm text-slate-600">The reset empties them too; after that the simulation never touches them.</p>
        <label v-for="t in data.myTeams" :key="t.id" class="mt-2 flex items-center gap-2 text-sm text-slate-900">
          <input v-model="manualIds" type="checkbox" :value="t.id" class="h-4 w-4 rounded border-slate-400 accent-brand-700" /> {{ t.name }}
        </label>
      </fieldset>
      <div class="mt-4 flex justify-end">
        <button type="button" class="btn-danger" :disabled="running || start.saving.value" @click="askRun">
          <i class="fa-solid fa-play" aria-hidden="true"></i>Run simulation
        </button>
      </div>
      <div class="mt-4">
        <JobProgress :job-id="runningJobId" label="Season simulation" @finished="finished" />
      </div>
    </section>

    <section v-if="report" class="card min-w-0" aria-labelledby="sim-last">
      <div class="border-b border-slate-200 px-4 py-4">
        <h2 id="sim-last" class="font-semibold text-slate-900">Last run</h2>
        <p class="mt-1 text-sm text-slate-600">
          Ended at Round {{ report.endedAt.round }} Turn {{ report.endedAt.turn }}, {{ GAME_STATUS_LABEL[report.endedAt.status as keyof typeof GAME_STATUS_LABEL] ?? report.endedAt.status }}. Seed
          {{ report.seed }}.
        </p>
      </div>
      <div class="overflow-x-auto">
        <table class="w-full text-sm">
          <caption class="sr-only">Last run, per Round. Refused: moves the rules refused / saves the server refused (should be 0).</caption>
          <thead class="bg-slate-50">
            <tr>
              <th scope="col" class="th">Round</th>
              <th scope="col" class="th">Turns</th>
              <th scope="col" class="th">Trades</th>
              <th scope="col" class="th">Swaps</th>
              <th scope="col" class="th">Refused</th>
              <th scope="col" class="th">Checks</th>
              <th scope="col" class="th">Leader</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-slate-100">
            <tr v-for="r in report.rounds" :key="r.round">
              <td class="td">{{ r.round }}</td>
              <td class="td">{{ r.turns }}</td>
              <td class="td">{{ r.round === 1 ? '—' : r.trades }}</td>
              <td class="td">{{ r.swaps }}</td>
              <td class="td" :class="{ 'font-semibold text-rose-800': r.refusedSaves > 0 }">{{ r.refusedMoves }} / {{ r.refusedSaves }}</td>
              <td class="td" :class="r.checks === 'OK' ? 'text-emerald-800' : 'font-semibold text-rose-800'">{{ r.checks }}</td>
              <td class="td">{{ r.leader ?? '—' }}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <div class="space-y-2 border-t border-slate-200 px-4 py-4 text-sm text-slate-700">
        <p v-if="simUsers.length">
          Sign in as {{ simUsers[0] }} … {{ simUsers[simUsers.length - 1] }}; the password is in <code class="break-all">{{ report.passwordFile }}</code> on this computer.
        </p>
        <p v-if="report.manual?.length">Left to their owner: {{ report.manual.join(', ') }}</p>
        <p v-if="report.unpriced.length">Still without a price (enter them on the Missing prices page): {{ report.unpriced.join('; ') }}</p>
        <ul v-if="report.warnings.length" class="space-y-1 rounded-lg bg-amber-50 px-3 py-2 text-amber-900" role="alert">
          <li v-for="(w, i) in report.warnings" :key="i"><i class="fa-solid fa-triangle-exclamation mr-1.5" aria-hidden="true"></i>{{ w }}</li>
        </ul>
      </div>
    </section>

    <ConfirmDialog
      v-model:open="confirmOpen"
      title="Run the season simulation?"
      :message="confirmText"
      confirm-label="Run simulation"
      :busy="start.saving.value"
      :error="start.message.value"
      @confirm="confirmRun"
    />
  </template>
  <p v-else class="text-sm text-slate-600">Loading…</p>
</template>
