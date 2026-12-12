<!-- A thin coloured line under a player's name (green when Ready); the status is in the tooltip and for screen readers. -->
<script setup lang="ts">
import { computed } from 'vue';

const props = defineProps<{ status: string; label: string }>();
const COLOR: Record<string, string> = {
  READY: 'bg-[#7fd88f]',
  EXPECTED: 'bg-[#c2e57f]',
  GAME_TIME: 'bg-[#f2d16b]',
  QUESTIONABLE: 'bg-[#ffb347]',
  UNCERTAIN: 'bg-[#ffb347]',
  DOUBTFUL: 'bg-[#ff9466]',
  OUT: 'bg-[#ff7b7b]',
};
const color = computed(() => COLOR[props.status] ?? COLOR.READY);
</script>

<template>
  <span class="block h-0.5 rounded-full" :class="color" :title="`Availability: ${label}`"><span class="sr-only">Availability: {{ label }}</span></span>
</template>
