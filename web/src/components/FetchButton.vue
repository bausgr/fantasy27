<script setup lang="ts">
import { ref } from 'vue';
import { api } from '@/api/client';
import type { Job, SyncPart } from '@/api/types';
import { useToastStore } from '@/stores/toast';
import JobProgress from './JobProgress.vue';

/** "Fetch from EuroLeague" on a raw data page: runs one part of the sync as a background job (for the game's season). */
const { part, label } = defineProps<{
  part: SyncPart;
  /** What is fetched, e.g. "Clubs". */
  label: string;
  hint: string;
  /** During a season simulation: the server refuses it too. */
  disabled?: boolean;
}>();
const emit = defineEmits<{ fetched: [] }>();

const toast = useToastStore();
const jobId = ref<number | null>(null);
const busy = ref(false);

async function run() {
  busy.value = true;
  try {
    jobId.value = (await api<Job>(`/api/euroleague-sync/${part}`, { method: 'POST' })).id;
  } catch (err) {
    busy.value = false;
    toast.show(err instanceof Error ? err.message : 'Could not start the job.', 'error');
  }
}

function finished(job: Job) {
  busy.value = false;
  // A club or game that failed doesn't fail the job: its result lists them.
  const failed: unknown = job.result?.['failed'];
  const count = Array.isArray(failed) ? failed.length : 0;
  if (job.status !== 'SUCCEEDED') toast.show(`${label}: the fetch failed. See the job for details.`, 'error');
  else if (count > 0) toast.show(`${label}: fetched, but ${count} could not be read. See the job for details.`, 'error');
  else toast.show(`${label}: fetched.`);
  emit('fetched');
}
</script>

<template>
  <div class="space-y-3">
    <div class="flex flex-wrap items-center justify-end gap-3">
      <p class="min-w-0 flex-1 basis-60 text-xs text-slate-600">{{ disabled ? 'Nothing can be fetched until the season simulation has ended.' : hint }}</p>
      <button type="button" class="btn-primary shrink-0" :disabled="disabled || busy" @click="run">
        <i class="fa-solid fa-cloud-arrow-down" aria-hidden="true"></i>Fetch from EuroLeague
      </button>
    </div>
    <JobProgress :job-id="jobId" :label="label" @finished="finished" />
  </div>
</template>
