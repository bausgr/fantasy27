<script setup lang="ts">
// Landing page after verification or a password reset; Continue goes to the home page.
import { computed } from 'vue';
import { useSessionStore } from '~/stores/session';

definePageMeta({ middleware: 'signed-in' });
useHead({ title: 'Welcome' });

const route = useRoute();
const session = useSessionStore();
const firstName = computed(() => session.user?.name.split(' ')[0] || 'player');
const fromReset = route.query.from === 'reset';
</script>

<template>
  <section class="court border-b border-(--line)" aria-labelledby="welcome-title">
    <CourtLines />
    <div class="relative mx-auto max-w-[900px] px-4 md:px-6 py-14 md:py-20">
      <StatusNote v-if="fromReset" tone="good" class="mb-6 max-w-[480px] !bg-(--panel)">Your new password is saved.</StatusNote>
      <h1 id="welcome-title" class="display font-extrabold text-6xl md:text-8xl leading-[0.9] break-words">
        You're in,<br /><span class="text-(--orange)">{{ firstName }}.</span>
      </h1>
      <p class="mt-5 text-lg max-w-[48ch]">Your account is ready. Go to <NuxtLink to="/team" class="underline underline-offset-4">My team</NuxtLink> to create your team and pick your players while trades are open.</p>
      <div class="mt-6 flex flex-wrap gap-3">
        <NuxtLink to="/" class="btn btn-orange tag">Continue</NuxtLink>
        <NuxtLink to="/account" class="btn btn-ghost bg-(--ink)/70">My account</NuxtLink>
      </div>
    </div>
  </section>
</template>
