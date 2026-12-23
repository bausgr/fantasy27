<!-- Availability as a bar and its label (never a number). Width and colour come from fixed classes, not inline styles. -->
<script setup lang="ts">
import { computed } from 'vue';

/** compact: a short bar (none on phones), the label always shows. line: only a thin bar; the label is in the tooltip and for screen readers. */
const props = defineProps<{ status: string; label: string; compact?: boolean; line?: boolean }>();
const LOOK: Record<string, { width: string; color: string; text: string }> = {
  READY: { width: 'w-full', color: 'bg-[#7fd88f]', text: 'text-[#7fd88f]' },
  EXPECTED: { width: 'w-[85%]', color: 'bg-[#c2e57f]', text: 'text-[#c2e57f]' },
  GAME_TIME: { width: 'w-[65%]', color: 'bg-[#f2d16b]', text: 'text-[#f2d16b]' },
  QUESTIONABLE: { width: 'w-1/2', color: 'bg-[#ffb347]', text: 'text-[#ffb347]' },
  UNCERTAIN: { width: 'w-1/2', color: 'bg-[#ffb347]', text: 'text-[#ffb347]' },
  DOUBTFUL: { width: 'w-1/4', color: 'bg-[#ff9466]', text: 'text-[#ff9466]' },
  OUT: { width: 'w-0', color: 'bg-[#ff7b7b]', text: 'text-[#ff7b7b]' },
};
const look = computed(() => LOOK[props.status] ?? LOOK.READY!);
</script>

<template>
  <span class="avail" :class="{ 'avail-compact': compact, 'avail-line': line }" :title="line ? `Availability: ${label}` : undefined">
    <span class="avail-track" aria-hidden="true"><span class="avail-fill" :class="[look.width, look.color]"></span></span>
    <span :class="line ? 'sr-only' : ['avail-label', look.text]"><span class="sr-only">Availability: </span>{{ label }}</span>
  </span>
</template>
