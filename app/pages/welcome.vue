<script setup lang="ts">
// Landing page after verification or a password reset. /team opens the first team, or Create team without one.
import { computed } from 'vue';
import { useGameState } from '~/composables/useGameState';
import { useSessionStore } from '~/stores/session';

definePageMeta({ middleware: 'signed-in' });
useHead({ title: 'Welcome' });

const route = useRoute();
const session = useSessionStore();
const firstName = computed(() => session.user?.name.split(' ')[0] || 'player');
const fromReset = route.query.from === 'reset';
// Teams can be created only while trades are open; until then a new player can look around.
const { state: game } = useGameState();
const nextStep = computed(() => {
  if (!game.value) return '';
  if (game.value.status === 'TRADES_OPEN') return 'Build your team before the next lock.';
  const after = game.value.round ? `, after Round ${game.value.round.number} is completed` : '';
  return `New teams can be created when trades open${after}. Until then, have a look around the app.`;
});
</script>

<template>
  <section class="court border-b border-(--line)" aria-labelledby="welcome-title">
    <CourtLines />
    <div class="relative mx-auto max-w-[900px] px-4 md:px-6 py-14 md:py-20">
      <StatusNote v-if="fromReset" tone="good" class="mb-6 max-w-[480px] !bg-(--panel)">Your new password is saved.</StatusNote>
      <h1 id="welcome-title" class="display font-extrabold text-6xl md:text-8xl leading-[0.9] break-words">
        You're in,<br /><span class="text-(--orange)">{{ firstName }}.</span>
      </h1>
      <p class="mt-5 text-lg max-w-[48ch]">Your account is ready. {{ nextStep }}</p>
      <!-- Also after a reset link: shows whose account this is, in case the link was somebody else's. -->
      <p v-if="session.user" class="mt-2 break-words">Signed in as {{ session.user.email }}</p>
      <div class="mt-6 flex flex-wrap gap-3">
        <NuxtLink to="/team" class="btn btn-orange tag">My team</NuxtLink>
        <NuxtLink to="/" class="btn btn-ghost bg-(--ink)/70">Home</NuxtLink>
        <NuxtLink to="/account" class="btn btn-ghost bg-(--ink)/70">My account</NuxtLink>
      </div>
    </div>
  </section>
</template>
