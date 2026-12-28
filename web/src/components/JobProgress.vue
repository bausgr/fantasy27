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

/** A finished job whose last text still says what it was doing ("Fetching…") shows none: the label says Done. A closing text stays. */
const message = computed(() => {
  const text = job.value?.message;
  return job.value?.status === 'SUCCEEDED' && (!text || text.endsWith('…')) ? null : (text ?? 'Starting…');
});

// The running time counts on by itself every second, also while the server is too busy to answer.
const now = ref(Date.now());
const clock = setInterval(() => (now.value = Date.now()), 1000);
const runningTime = computed(() => {
  if (!job.value?.startedAt) return null;
  const end = job.value.finishedAt ? Date.parse(job.value.finishedAt) : now.value;
  const total = Math.max(0, Math.floor((end - Date.parse(job.value.startedAt)) / 1000));
  const two = (n: number) => String(n).padStart(2, '0');
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor(total / 60) % 60;
  return hours > 0 ? `${hours}:${two(minutes)}:${two(total % 60)}` : `${minutes}:${two(total % 60)}`;
});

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
  clearInterval(clock);
});
</script>

<template>
  <div v-if="jobId !== null" class="rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <p class="font-medium text-slate-900">{{ label }}</p>
      <div v-if="job" class="flex items-center gap-3">
        <p class="text-slate-700 tabular-nums">
          <span class="font-semibold text-slate-900">{{ job.progress }}%</span><template v-if="runningTime"> · {{ runningTime }}{{ done ? '' : ' so far' }}</template>
        </p>
        <ToneBadge :tone="JOB_STATUS_TONE[job.status]" :label="JOB_STATUS_LABEL[job.status]" />
      </div>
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
    <p v-if="job?.status === 'FAILED' || message" class="mt-2 text-xs text-slate-700" aria-live="polite">
      <template v-if="job?.status === 'FAILED'"><span class="font-medium text-rose-800">{{ job.error }}</span></template>
      <template v-else>{{ message }}</template>
    </p>
    <p v-if="pollError" class="mt-1 text-xs text-rose-800" role="alert">{{ pollError }}</p>
  </div>
</template>
