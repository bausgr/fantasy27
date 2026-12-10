<script setup lang="ts">
// Placeholder start page until the Phase 4 app shell.
import { useSessionStore } from '~/stores/session';

useHead({ title: 'EuroLeague fantasy basketball' });
const session = useSessionStore();
</script>

<template>
  <section class="court border-b border-(--line)" aria-labelledby="home-title">
    <CourtLines />
    <div class="relative mx-auto max-w-[900px] px-4 md:px-6 py-14 md:py-20">
      <h1 id="home-title" class="display font-extrabold text-6xl md:text-8xl leading-[0.9]">Your team.<br />Every game <span class="text-(--orange)">counts.</span></h1>
      <p class="mt-5 text-lg max-w-[48ch]">
        Pick five EuroLeague players, a 6th man, a bench and a coach. Every point they score in a real game counts for your team.
      </p>
      <div class="mt-6 flex flex-wrap gap-3">
        <template v-if="session.user">
          <NuxtLink to="/welcome" class="btn btn-orange tag">Continue</NuxtLink>
        </template>
        <template v-else>
          <NuxtLink to="/signup" class="btn btn-orange tag">Create account</NuxtLink>
          <NuxtLink to="/login" class="btn btn-ghost bg-(--ink)/70">Sign in</NuxtLink>
        </template>
      </div>
    </div>
  </section>
</template>
