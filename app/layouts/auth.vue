<script setup lang="ts">
// Signed-out account pages: the court panel (desktop) next to the form, as in the Courtside mockups.
import { computed } from 'vue';

const route = useRoute();
const panel = computed(() => route.meta.authPanel ?? 'recover');
const width = computed(() => ({ signin: 'max-w-[420px]', signup: 'max-w-[560px]', recover: 'max-w-[440px]' })[panel.value]);
</script>

<template>
  <div class="min-h-dvh grid" :class="panel === 'signin' ? 'lg:grid-cols-[1.1fr_1fr]' : 'lg:grid-cols-[1fr_1.25fr]'">
    <aside class="court relative hidden lg:flex flex-col justify-between p-10 xl:p-14 border-r border-(--line)" aria-label="About Fantasy Land">
      <CourtLines />
      <AppLogo size="lg" class="relative" />
      <div v-if="panel === 'signup'" class="relative">
        <p class="display font-extrabold text-6xl xl:text-7xl leading-[0.9]">Your team.<br />Every game<br /><span class="text-(--orange)">counts.</span></p>
        <ul class="mt-6 grid gap-2 text-lg max-w-[40ch]">
          <li>Two Classic teams of 10 players and a coach.</li>
          <li>100 credits each, 4 trades per Round.</li>
          <li>Live scores during every EuroLeague game.</li>
        </ul>
      </div>
      <div v-else-if="panel === 'signin'" class="relative">
        <p class="display font-extrabold text-6xl xl:text-7xl leading-[0.9]">Set your<br />lineup. Every<br />game <span class="text-(--orange)">counts.</span></p>
        <p class="mt-5 text-lg max-w-[42ch]">
          Pick five EuroLeague players, a 6th man, a bench and a coach. Every point they score in a real game counts for your team.
        </p>
      </div>
      <p v-else class="relative display font-extrabold text-6xl xl:text-7xl leading-[0.9]">Back in<br />the <span class="text-(--orange)">game.</span></p>
      <p class="relative text-sm text-(--muted)">
        <template v-if="panel === 'signin'">New here? <NuxtLink to="/signup" class="underline underline-offset-4 text-(--text)">Create an account</NuxtLink></template>
        <template v-else-if="panel === 'signup'">Already playing? <NuxtLink to="/login" class="underline underline-offset-4 text-(--text)">Sign in</NuxtLink></template>
        <template v-else>Remembered it? <NuxtLink to="/login" class="underline underline-offset-4 text-(--text)">Sign in</NuxtLink></template>
      </p>
    </aside>
    <main id="main" tabindex="-1" class="px-4 py-8 sm:px-10 lg:px-14 flex flex-col" :class="panel === 'signup' ? '' : 'lg:justify-center'">
      <AppLogo class="lg:hidden mb-8" />
      <div class="w-full mx-auto lg:mx-0" :class="width">
        <slot />
      </div>
    </main>
  </div>
</template>
