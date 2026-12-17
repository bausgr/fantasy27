<!-- The last few FPT as a small line, the latest game marked. The values are in the accessible name. -->
<script setup lang="ts">
import { computed } from 'vue';

const props = defineProps<{ values: number[] }>();
const W = 64;
const H = 20;

const points = computed(() => {
  const v = props.values;
  const max = Math.max(...v, 1);
  const min = Math.min(...v, 0);
  return v.map((n, i) => [(i / Math.max(1, v.length - 1)) * (W - 6) + 3, H - 3 - ((n - min) / (max - min || 1)) * (H - 6)] as const);
});
const last = computed(() => points.value.at(-1));
</script>

<template>
  <span v-if="!values.length" class="text-xs text-(--muted)">No games</span>
  <svg v-else :width="W" :height="H" :viewBox="`0 0 ${W} ${H}`" role="img" :aria-label="`Last ${values.length} FPT: ${values.join(', ')}`">
    <polyline :points="points.map((p) => p.join(',')).join(' ')" fill="none" class="stroke-(--muted)" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round" />
    <circle v-if="last" :cx="last[0]" :cy="last[1]" r="3" class="fill-(--orange)" />
  </svg>
</template>
