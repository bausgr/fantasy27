<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { api } from '@/api/client';
import type { Job } from '@/api/types';
import { JOB_STATUS_LABEL, JOB_STATUS_TONE } from '@/lib/game';
import ToneBadge from './ToneBadge.vue';

/** Polls GET /api/jobs/:id every 2 s until the job ends, then emits `finished`. */
const props = defineProps<{ jobId: number | null; label: string; intervalMs?: number }>();
const emit = defineEmits<{ finished: [job: Job] }>();

const job = ref<Job | null>(null);
const pollError = ref<string | null>(null);
let timer: ReturnType<typeof setTimeout> | undefined;
let stopped = false;

const done = computed(() => job.value?.status === 'SUCCEEDED' || job.value?.status === 'FAILED');

async function poll(id: number) {
  try {
    job.value = await api<Job>(`/api/jobs/${id}`);
    pollError.value = null;
  } catch (err) {
    pollError.value = err instanceof Error ? err.message : 'Could not read the job.';
  }
  if (stopped || props.jobId !== id) return;
  if (done.value) emit('finished', job.value!);
  else timer = setTimeout(() => void poll(id), props.intervalMs ?? 2000);
}

watch(
  () => props.jobId,
  (id) => {
    clearTimeout(timer);
    job.value = null;
    if (id !== null) void poll(id);
  },
  { immediate: true },
);
onBeforeUnmount(() => {
  stopped = true;
  clearTimeout(timer);
});
</script>

<template>
  <div v-if="jobId !== null" class="rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <p class="font-medium text-slate-900">{{ label }}</p>
      <ToneBadge v-if="job" :tone="JOB_STATUS_TONE[job.status]" :label="JOB_STATUS_LABEL[job.status]" />
    </div>
    <div
      class="mt-2 h-2 rounded-full bg-slate-200"
      role="progressbar"
      :aria-valuenow="job?.progress ?? 0"
      aria-valuemin="0"
      aria-valuemax="100"
      :aria-label="`${label} progress`"
    >
      <div class="h-2 rounded-full transition-[width] motion-reduce:transition-none" :class="job?.status === 'FAILED' ? 'bg-rose-700' : 'bg-brand-600'" :style="{ width: `${job?.progress ?? 0}%` }"></div>
    </div>
    <p class="mt-2 text-xs text-slate-700" aria-live="polite">
      <template v-if="job?.status === 'FAILED'"><span class="font-medium text-rose-800">{{ job.error }}</span></template>
      <template v-else>{{ job?.message ?? 'Starting…' }}</template>
    </p>
    <p v-if="pollError" class="mt-1 text-xs text-rose-800" role="alert">{{ pollError }}</p>
  </div>
</template>
