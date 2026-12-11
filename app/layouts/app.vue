<script setup lang="ts">
// The player app shell: sidebar (lg+), header with the status strip, phone bottom bar and More drawer.
// Pages opt in with definePageMeta({ layout: 'app' }). The frame renders on the server; the session part loads in the browser.
import { onMounted, ref, watch } from 'vue';
import AppLogo from '~/components/AppLogo.vue';
import AppHeader from '~/components/shell/AppHeader.vue';
import MainNav from '~/components/shell/MainNav.vue';
import MoreDrawer from '~/components/shell/MoreDrawer.vue';
import PhoneNav from '~/components/shell/PhoneNav.vue';
import UserBlock from '~/components/shell/UserBlock.vue';
import { useSessionStore } from '~/stores/session';

const session = useSessionStore();
const route = useRoute();
const menuOpen = ref(false);
onMounted(() => void session.load());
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
  <aside class="sidebar hidden lg:flex flex-col fixed inset-y-0 left-0 z-30 bg-(--ink) border-r border-(--line)" aria-label="Sidebar">
    <div class="h-16 flex items-center px-4 border-b border-(--line)"><AppLogo /></div>
    <nav aria-label="Main" class="flex-1 overflow-y-auto py-3">
      <MainNav :current="route.path" :signed-in="!!session.user" />
    </nav>
    <UserBlock :user="session.user" :checked="session.checked" @sign-out="signOut" />
  </aside>
  <div class="lg:pl-64 min-h-dvh flex flex-col">
    <AppHeader />
    <main id="main" tabindex="-1" class="flex-1 pb-20 lg:pb-0 focus:outline-none">
      <slot />
    </main>
  </div>
  <PhoneNav :current="route.path" :more-open="menuOpen" @more="menuOpen = true" />
  <MoreDrawer v-model:open="menuOpen" :current="route.path" :user="session.user" :checked="session.checked" @sign-out="signOut" />
</template>
