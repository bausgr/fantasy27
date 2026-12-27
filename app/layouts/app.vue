<script setup lang="ts">
// The player app shell: sidebar (lg+), header with the status strip, phone bottom bar and More drawer.
// Pages opt in with definePageMeta({ layout: 'app' }). The frame renders on the server; the session part loads in the browser.
import { computed, onMounted, ref, watch } from 'vue';
import AppLogo from '~/components/AppLogo.vue';
import AppHeader from '~/components/shell/AppHeader.vue';
import MainNav from '~/components/shell/MainNav.vue';
import MoreDrawer from '~/components/shell/MoreDrawer.vue';
import PhoneNav from '~/components/shell/PhoneNav.vue';
import UserBlock from '~/components/shell/UserBlock.vue';
import JerseyDefs from '~/components/team/JerseyDefs.vue';
import { useGameMoved } from '~/composables/useGameState';
import { useSessionStore } from '~/stores/session';
import { useUserteamsStore } from '~/stores/userteams';

const session = useSessionStore();
const route = useRoute();
const menuOpen = ref(false);
const userteams = useUserteamsStore();
onMounted(() => void session.load());
// The server renders the frame without a session. Pages with the signed-in middleware load the session before
// hydration, so the session parts appear only after mount: the first client render matches the server's.
const mounted = ref(false);
onMounted(() => (mounted.value = true));
const user = computed(() => (mounted.value ? session.user : null));
const checked = computed(() => mounted.value && session.checked);
// Several pages show the player's teams: load them once signed in, forget them on sign-out.
watch(
  () => session.user?.id,
  (id) => (id ? void userteams.load() : userteams.clear()),
  { immediate: true },
);
// Points, ranks and team values change when the game moves on: read them again (Home, Rankings).
useGameMoved(() => {
  if (session.user) void userteams.load(true);
});
watch(
  () => route.fullPath,
  () => (menuOpen.value = false),
);

async function signOut() {
  await session.logout().catch(() => {});
  menuOpen.value = false;
  await navigateTo('/');
}
</script>

<template>
  <JerseyDefs />
  <aside class="sidebar hidden lg:flex flex-col fixed inset-y-0 left-0 z-30 border-r border-(--line)" aria-label="Sidebar">
    <div class="h-16 flex items-center px-4 border-b border-(--line)"><AppLogo /></div>
    <nav aria-label="Main" class="flex-1 overflow-y-auto py-3">
      <MainNav :current="route.path" />
    </nav>
    <UserBlock :user="user" :checked="checked" @sign-out="signOut" />
  </aside>
  <div class="lg:pl-64 min-h-dvh flex flex-col">
    <AppHeader />
    <main id="main" tabindex="-1" class="flex-1 pb-20 lg:pb-0 focus:outline-none">
      <slot />
    </main>
  </div>
  <PhoneNav :current="route.path" :more-open="menuOpen" @more="menuOpen = true" />
  <MoreDrawer v-model:open="menuOpen" :current="route.path" :user="user" :checked="checked" @sign-out="signOut" />
</template>
