<!-- How many places a rank moved since the last Round, under the rank: green arrow up, red arrow down, two grey sideways arrows and 0. Nothing without a rank before (Round 1). -->
<script setup lang="ts">
import { computed } from 'vue';
import { formatRank } from '~/utils/game';

const props = defineProps<{ rank: number | null; before?: number }>();

const change = computed(() => {
  if (props.rank === null || props.before === undefined) return null;
  const places = props.before - props.rank;
  const count = formatRank(Math.abs(places));
  const words = `${count} ${Math.abs(places) === 1 ? 'place' : 'places'} since the last Round`;
  if (places === 0) return { text: '0', spoken: 'same as the last Round', tone: 'text-(--muted)', icon: 'M10 4v16L1 12zM14 4v16l9-8z' };
  return places > 0
    ? { text: count, spoken: `up ${words}`, tone: 'text-(--good)', icon: 'M12 5l9 14H3z' }
    : { text: count, spoken: `down ${words}`, tone: 'text-(--bad)', icon: 'M12 19L3 5h18z' };
});
</script>

<template>
  <span v-if="change" class="flex items-center gap-1 num text-sm leading-tight normal-case" :class="change.tone" data-testid="rank-change">
    <svg width="10" height="10" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path :d="change.icon" /></svg>
    <span aria-hidden="true">{{ change.text }}</span><span class="sr-only">, {{ change.spoken }}</span>
  </span>
</template>
