<script setup lang="ts">
import { computed } from 'vue';
import type { AvailabilityStatus } from '@/api/types';
import { AVAILABILITY } from '@/lib/game';

const props = defineProps<{ status: AvailabilityStatus }>();
const entry = computed(() => AVAILABILITY.find((a) => a.value === props.status) ?? AVAILABILITY[0]!);
// Green → amber → red; no number or % is shown: the label names the status (also for screen readers).
const color = computed(() => (entry.value.bar >= 85 ? 'bg-emerald-600' : entry.value.bar >= 50 ? 'bg-amber-500' : entry.value.bar > 0 ? 'bg-orange-600' : 'bg-rose-700'));
</script>

<template>
  <span class="inline-flex min-w-32 flex-col gap-1">
    <span class="text-xs font-medium text-slate-700">{{ entry.label }}</span>
    <span class="h-1.5 w-full rounded-full bg-slate-200" aria-hidden="true">
      <span class="block h-1.5 rounded-full" :class="color" :style="{ width: `${Math.max(entry.bar, 4)}%` }"></span>
    </span>
  </span>
</template>
