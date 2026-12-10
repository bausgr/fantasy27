<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import type { Job, JobsPage } from '@/api/types';
import LoadState from '@/components/LoadState.vue';
import PaginationBar from '@/components/PaginationBar.vue';
import ToneBadge from '@/components/ToneBadge.vue';
import { useList } from '@/composables/useList';
import { formatDateTime } from '@/lib/format';
import { JOB_STATUS_LABEL, JOB_STATUS_TONE } from '@/lib/game';

const type = ref('');
const status = ref('');
const { data, loading, error, page, reload } = useList<Job>('/api/jobs', () => ({ type: type.value, status: status.value }));
const labels = computed(() => (data.value as JobsPage | null)?.labels ?? {});

// While a job runs, refresh the list every 2 s.
let timer: ReturnType<typeof setInterval> | undefined;
watch(
  () => data.value?.items.some((job) => job.status === 'RUNNING' || job.status === 'QUEUED') ?? false,
  (running) => {
    clearInterval(timer);
    if (running) timer = setInterval(() => void reload(), 2000);
  },
);
onBeforeUnmount(() => clearInterval(timer));

function duration(job: Job): string {
  if (!job.startedAt) return '—';
  const end = job.finishedAt ? new Date(job.finishedAt).getTime() : Date.now();
  const seconds = Math.max(0, Math.round((end - new Date(job.startedAt).getTime()) / 1000));
  return seconds < 60 ? `${seconds} s` : `${Math.floor(seconds / 60)} min ${seconds % 60} s`;
}

/** Short summary of a finished job's result counts. */
function summary(job: Job): string {
  if (!job.result) return '';
  return Object.entries(job.result)
    .filter(([, value]) => typeof value === 'number')
    .map(([key, value]) => `${key.replace(/([A-Z])/g, ' $1').toLowerCase()}: ${value}`)
    .join(' · ');
}
</script>

<template>
  <h1 class="sr-only">Jobs</h1>
  <section class="card min-w-0">
    <div class="flex flex-wrap items-end gap-3 border-b border-slate-200 p-4">
      <div>
        <label for="job-type" class="mb-1.5 block text-sm font-medium text-slate-700">Type</label>
        <select id="job-type" v-model="type" class="field">
          <option value="">All</option>
          <option v-for="(label, key) in labels" :key="key" :value="key">{{ label }}</option>
        </select>
      </div>
      <div>
        <label for="job-status" class="mb-1.5 block text-sm font-medium text-slate-700">Status</label>
        <select id="job-status" v-model="status" class="field">
          <option value="">All</option>
          <option v-for="(label, key) in JOB_STATUS_LABEL" :key="key" :value="key">{{ label }}</option>
        </select>
      </div>
      <p class="ml-auto text-sm text-slate-600">Jobs start from the Rounds and Game players pages.</p>
    </div>
    <div class="relative overflow-x-auto">
      <table class="num w-full text-sm">
        <thead class="bg-slate-50">
          <tr>
            <th scope="col" class="th">Job</th>
            <th scope="col" class="th">Status</th>
            <th scope="col" class="th hidden md:table-cell">Started</th>
            <th scope="col" class="th hidden md:table-cell">Took</th>
            <th scope="col" class="th">Details</th>
          </tr>
        </thead>
        <tbody class="divide-y divide-slate-100">
          <tr v-for="job in data?.items" :key="job.id" class="align-top hover:bg-slate-50">
            <td class="td">
              <p class="font-medium text-slate-900">{{ labels[job.type] ?? job.type }}</p>
              <p class="text-xs text-slate-500">#{{ job.id }}<template v-if="job.creator"> · {{ job.creator.name }}</template></p>
            </td>
            <td class="td whitespace-nowrap">
              <ToneBadge :tone="JOB_STATUS_TONE[job.status]" :label="JOB_STATUS_LABEL[job.status]" />
              <span v-if="job.status === 'RUNNING'" class="ml-2 text-xs text-slate-600">{{ job.progress }}%</span>
            </td>
            <td class="td hidden whitespace-nowrap md:table-cell">{{ formatDateTime(job.startedAt) }}</td>
            <td class="td hidden md:table-cell">{{ duration(job) }}</td>
            <td class="td max-w-md text-xs">
              <p v-if="job.error" class="text-rose-800">{{ job.error }}</p>
              <p v-else-if="job.status === 'SUCCEEDED'" class="text-slate-700">{{ summary(job) }}</p>
              <p v-else class="text-slate-700">{{ job.message }}</p>
            </td>
          </tr>
        </tbody>
      </table>
      <LoadState :loading="loading" :error="error" :empty="!data?.items.length" empty-text="No jobs yet." />
    </div>
    <PaginationBar v-if="data" v-model="page" :pages="data.pages" :total="data.total" label="jobs" />
  </section>
</template>
