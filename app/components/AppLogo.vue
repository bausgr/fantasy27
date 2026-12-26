<script setup lang="ts">
// The files in public/ come from design/mockups/logo/final. `compact`: below sm only the ball shows.
withDefaults(defineProps<{ to?: string; size?: 'md' | 'lg'; compact?: boolean }>(), { to: '/', size: 'md', compact: false });

// Bound, not written in the template: a fixed srcset there would be imported as a module, which the tests can't do.
const LOGO = '/logo.svg';
const BALL = '/logo-mark.svg';
</script>

<template>
  <NuxtLink :to="to" class="flex items-center">
    <picture>
      <source v-if="compact" media="(max-width: 639.98px)" :srcset="BALL" width="240" height="240" />
      <img :src="LOGO" alt="Fantasy Land" width="1155" height="240" class="w-auto max-w-none" :class="size === 'lg' ? 'h-14' : 'h-10'" />
    </picture>
  </NuxtLink>
</template>
