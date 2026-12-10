<script setup lang="ts">
// Header for every other page: the logo, then Account and Sign out (or Sign in and Create account).
import { onMounted } from 'vue';
import { useSessionStore } from '~/stores/session';

const session = useSessionStore();
const route = useRoute();
onMounted(() => void session.load());

async function signOut() {
  await session.logout().catch(() => {});
  await navigateTo('/login');
}
</script>

<template>
  <header class="border-b border-(--line) bg-(--ink)">
    <div class="mx-auto max-w-[900px] px-4 md:px-6 h-16 flex items-center gap-1">
      <AppLogo :to="session.user ? '/welcome' : '/'" class="mr-auto" />
      <nav v-if="session.checked" aria-label="Main" class="flex">
        <template v-if="session.user">
          <NuxtLink
            to="/account"
            class="min-h-11 flex items-center px-3 font-semibold"
            :class="route.path === '/account' ? 'text-(--orange)' : 'text-(--muted) hover:text-(--text)'"
            :aria-current="route.path === '/account' ? 'page' : undefined"
          >Account</NuxtLink>
          <button type="button" class="min-h-11 px-3 font-semibold text-(--muted) hover:text-(--text) cursor-pointer" @click="signOut">Sign out</button>
        </template>
        <template v-else>
          <NuxtLink to="/login" class="min-h-11 flex items-center px-3 font-semibold text-(--muted) hover:text-(--text)">Sign in</NuxtLink>
          <NuxtLink to="/signup" class="min-h-11 flex items-center px-3 font-semibold text-(--muted) hover:text-(--text)">Create account</NuxtLink>
        </template>
      </nav>
    </div>
  </header>
  <main id="main" tabindex="-1">
    <slot />
  </main>
</template>
