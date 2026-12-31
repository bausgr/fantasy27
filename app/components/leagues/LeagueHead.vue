<!-- The league pages' heading: the way back, the title, a line below it (slot) and the page's buttons (slot "actions"). -->
<script setup lang="ts">
import LeagueIcon from './LeagueIcon.vue';

/** `back`: null for no way back, undefined while it loads (keeps its space, so the title doesn't jump). */
defineProps<{ title: string; back?: { to: string; text: string } | null }>();
</script>

<template>
  <div class="flex items-end justify-between gap-3 mb-5">
    <div class="min-w-0">
      <div v-if="back !== null" class="min-h-11">
        <NuxtLink v-if="back" :to="back.to" class="inline-flex items-center gap-1 text-sm uppercase text-(--muted) hover:text-(--text) min-h-11"><LeagueIcon name="back" :size="16" />{{ back.text }}</NuxtLink>
      </div>
      <h1 class="display font-bold text-4xl md:text-5xl leading-none break-words">{{ title }}</h1>
      <p class="text-(--muted) mt-2 min-h-6"><slot /></p>
    </div>
    <div class="flex gap-2 shrink-0"><slot name="actions" /></div>
  </div>
</template>
