<!-- A medical cross on a square, only for a player who isn't Ready: red when out, amber when doubtful. The status is in the tooltip and for screen readers. -->
<script setup lang="ts">
import { computed } from 'vue';

const props = defineProps<{ status: string; label: string }>();
const COLOR: Record<string, string> = {
  EXPECTED: 'bg-[#c2e57f]',
  GAME_TIME: 'bg-[#f2d16b]',
  QUESTIONABLE: 'bg-[#ffb347]',
  UNCERTAIN: 'bg-[#ffb347]',
  DOUBTFUL: 'bg-[#ff9466]',
  OUT: 'bg-[#e5484d]',
};
const color = computed(() => COLOR[props.status] ?? COLOR.OUT);
</script>

<template>
  <span class="w-4 h-4 rounded-sm grid place-items-center text-[#140f0c]" :class="color" :title="`Availability: ${label}`" data-testid="injury-badge">
    <svg width="10" height="10" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M9 3h6v6h6v6h-6v6H9v-6H3V9h6z" /></svg>
    <span class="sr-only">Availability: {{ label }}</span>
  </span>
</template>
