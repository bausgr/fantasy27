<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { api } from '@/api/client';
import type { Job, SyncPart, SyncRuns } from '@/api/types';
import JobProgress from '@/components/JobProgress.vue';
import SimulationNote from '@/components/SimulationNote.vue';
import ToneBadge from '@/components/ToneBadge.vue';
import { formatDateTime } from '@/lib/format';
import { JOB_STATUS_LABEL, JOB_STATUS_TONE } from '@/lib/game';
import { useToastStore } from '@/stores/toast';

// Each part of `npm run sync` as a background job, for the game's season. Live scores have their own buttons on
// Turn control; the live switch and interval are in Game settings.
const toast = useToastStore();

const PARTS: { part: SyncPart; title: string; text: string }[] = [
  { part: 'teams', title: 'Teams', text: 'The clubs of the season.' },
  { part: 'rosters', title: 'Players, coaches and rosters', text: 'Every player and head coach, and who plays for which club this season, with headshots and joining dates. Run “Build game players” afterwards for new players.' },
  { part: 'games', title: 'Schedule and games', text: 'The season schedule, then tip-off times, scores and overtimes of every game.' },
  { part: 'stats', title: 'Stats of played games', text: 'Player stat lines of played games that have none yet. A whole season takes long: use npm run sync for that.' },
];
const RUN_TYPE: Record<SyncPart, string> = { teams: 'sync-teams', rosters: 'sync-rosters', games: 'sync-games', stats: 'sync-stats' };

const runs = ref<SyncRuns | null>(null);
const loadError = ref<string | null>(null);
async function load() {
  try {
    runs.value = await api<SyncRuns>('/api/euroleague-sync/runs');
    loadError.value = null;
  } catch (err) {
    loadError.value = err instanceof Error ? err.message : 'Could not load the last runs.';
  }
}
onMounted(load);

const cards = computed(() => PARTS.map((item) => ({ ...item, last: runs.value?.runs[RUN_TYPE[item.part]] ?? null })));

const jobs = ref<Partial<Record<SyncPart, number>>>({});
const starting = ref<SyncPart | null>(null);
async function run(part: SyncPart) {
  starting.value = part;
  try {
    const job = await api<Job>(`/api/euroleague-sync/${part}`, { method: 'POST' });
    jobs.value = { ...jobs.value, [part]: job.id };
  } catch (err) {
    toast.show(err instanceof Error ? err.message : 'Could not start the job.', 'error');
  } finally {
    starting.value = null;
  }
}
function finished(title: string, job: Job) {
  if (job.status === 'SUCCEEDED') toast.show(`${title}: done.`);
  else toast.show(`${title} failed. See the job for details.`, 'error');
  void load();
}

const resultText = (job: Job) =>
  job.result
    ? Object.entries(job.result)
        .filter(([key]) => key !== 'season')
        .map(([key, value]) => `${key} ${Array.isArray(value) ? value.length : String(value)}`)
        .join(' · ')
    : '';
</script>

<template>
  <h1 class="sr-only">EuroLeague API</h1>
  <section class="card p-5" aria-labelledby="el-title">
    <h2 id="el-title" class="font-semibold text-slate-900">EuroLeague API</h2>
    <p class="mt-1 max-w-3xl text-sm text-slate-600">
      Fetch one part of the EuroLeague data for the game's season, as a background job. Rows you edited in the panel are kept. Live scores of the current
      Turn are on <RouterLink to="/turn-control" class="font-medium text-brand-700 hover:underline">Turn control</RouterLink>.
    </p>
  </section>
  <SimulationNote :simulation="runs?.simulation">
    <template #lead>nothing can be fetched until it has ended: a fetch would write today's data over the simulation's.</template>
  </SimulationNote>
  <p v-if="loadError" class="card p-4 text-sm text-rose-800" role="alert">{{ loadError }}</p>
  <div class="grid gap-4 md:grid-cols-2">
    <section v-for="item in cards" :key="item.part" class="card space-y-3 p-5" :aria-labelledby="`el-${item.part}`">
      <!-- Title and Run on one row in every card, the text below at full width (the same layout whatever its length). -->
      <div class="flex items-center justify-between gap-3">
        <h2 :id="`el-${item.part}`" class="min-w-0 font-semibold text-slate-900">{{ item.title }}</h2>
        <button type="button" class="btn-primary shrink-0" :aria-label="`Run ${item.title}`" :disabled="starting === item.part || Boolean(runs?.simulation)" @click="run(item.part)">
          <i class="fa-solid fa-cloud-arrow-down" aria-hidden="true"></i>Run
        </button>
      </div>
      <p class="text-sm text-slate-600">{{ item.text }}</p>
      <JobProgress :job-id="jobs[item.part] ?? null" :label="item.title" @finished="finished(item.title, $event)" />
      <div class="text-sm text-slate-700">
        <template v-if="item.last">
          <p class="flex flex-wrap items-center gap-2">
            Last run:
            <ToneBadge :tone="JOB_STATUS_TONE[item.last.status]" :label="JOB_STATUS_LABEL[item.last.status]" />
            <span class="text-slate-600">{{ formatDateTime(item.last.finishedAt ?? item.last.createdAt) }}</span>
          </p>
          <p v-if="item.last.error" class="mt-1 text-rose-800">{{ item.last.error }}</p>
          <p v-else class="num mt-1 text-xs text-slate-600">{{ resultText(item.last) }}</p>
        </template>
        <p v-else class="text-slate-600">Never run from the panel.</p>
      </div>
    </section>
  </div>
</template>
