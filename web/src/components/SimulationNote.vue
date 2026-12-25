<script setup lang="ts">
// The note on every page that follows a season simulation (src/game/sim-view.ts); nothing without one.
// The {{ ' ' }} keep the words apart: Vue drops a line break next to a slot.
// `lead` replaces the first sentence, the default slot adds what holds for the page.
import type { SimPoint } from '@/api/types';

defineProps<{ simulation: SimPoint | null | undefined }>();
</script>

<template>
  <p v-if="simulation" class="card border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
    <strong class="font-semibold">Simulation:</strong>{{ ' ' }}
    <slot name="lead">showing the season up to {{ simulation.round && simulation.turn ? `${simulation.round}, Turn ${simulation.turn}` : 'the simulated Turn' }}.</slot>{{ ' ' }}
    <slot />
  </p>
</template>
