<!-- Placeholder for the pages built in later phases (team: Phase 5; stats, lineups, schedule, standings: Phase 7), so every nav link works. -->
<script setup lang="ts">
defineProps<{ title: string; text: string }>();
</script>

<template>
  <section class="court border-b border-(--line)" aria-labelledby="soon-title">
    <CourtLines />
    <div class="relative mx-auto max-w-[1100px] px-4 md:px-6 py-14 md:py-20">
      <p class="tag inline-block bg-(--panel-2) px-3 py-1 text-xs font-bold uppercase tracking-wider">Coming soon</p>
      <h1 id="soon-title" class="display font-extrabold text-5xl md:text-7xl leading-[0.95] mt-3">{{ title }}</h1>
      <p class="mt-4 text-lg max-w-[56ch]">{{ text }}</p>
      <div class="mt-6 flex flex-wrap gap-3">
        <NuxtLink to="/" class="btn btn-orange tag">Back to home</NuxtLink>
        <NuxtLink to="/rules" class="btn btn-ghost bg-(--ink)/70">Read the rules</NuxtLink>
      </div>
    </div>
  </section>
</template>
