<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { api } from '@/api/client';
import { initials, seasonLabel } from '@/lib/format';
import { useMessagesStore } from '@/stores/messages';
import { useSeasonStore } from '@/stores/season';
import { useSessionStore } from '@/stores/session';

const NAV = [
  { id: 'main', label: null, items: [{ to: '/', label: 'Dashboard', icon: 'fa-gauge-high' }] },
  {
    id: 'data',
    label: 'EuroLeague data',
    items: [
      { to: '/teams', label: 'Raw teams', icon: 'fa-shield-halved' },
      { to: '/players', label: 'Raw players', icon: 'fa-user' },
      { to: '/rosters', label: 'Raw rosters', icon: 'fa-people-group' },
      { to: '/games', label: 'Raw games', icon: 'fa-calendar-days' },
      { to: '/stats', label: 'Raw player stats', icon: 'fa-table-list' },
      { to: '/euroleague-api', label: 'EuroLeague API', icon: 'fa-cloud-arrow-down' },
    ],
  },
  {
    id: 'game',
    label: 'Game',
    items: [
      { to: '/turn-control', label: 'Turn control', icon: 'fa-stopwatch' },
      { to: '/settings', label: 'Settings', icon: 'fa-sliders' },
      { to: '/rounds', label: 'Rounds and turns', icon: 'fa-layer-group' },
      { to: '/game-players', label: 'Game players', icon: 'fa-user-tag' },
      { to: '/missing-prices', label: 'Missing prices', icon: 'fa-tag' },
      { to: '/injuries', label: 'Injuries', icon: 'fa-kit-medical' },
      { to: '/news', label: 'News', icon: 'fa-newspaper' },
      { to: '/prizes', label: 'Prizes', icon: 'fa-trophy' },
      { to: '/jobs', label: 'Jobs', icon: 'fa-list-check' },
    ],
  },
  {
    id: 'player-app',
    label: 'Player app',
    items: [
      { to: '/userteams', label: 'Userteams', icon: 'fa-people-group' },
      { to: '/leagues', label: 'Leagues', icon: 'fa-ranking-star' },
      { to: '/messages', label: 'Messages', icon: 'fa-envelope' },
      { to: '/rules', label: 'Rules text', icon: 'fa-book' },
    ],
  },
  { id: 'accounts', label: 'Accounts', items: [{ to: '/users', label: 'Users', icon: 'fa-user-gear' }] },
] as const;

/** Each link only where the API allows it: both need ALLOW_GAME_RESET, the simulation a local database too. */
const SIMULATION = { to: '/simulation', label: 'Season simulation', icon: 'fa-flask' } as const;
const RESET = { to: '/reset', label: 'Reset to Round 1', icon: 'fa-rotate-left' } as const;
const testing = ref({ simulation: false, reset: false });
const nav = computed(() => {
  const items = [...(testing.value.simulation ? [SIMULATION] : []), ...(testing.value.reset ? [RESET] : [])];
  return items.length ? [...NAV, { id: 'testing', label: 'Testing', items }] : NAV;
});
async function loadTesting() {
  try {
    const allowed = await api<{ allowed: boolean; reset: boolean }>('/api/simulation/allowed');
    testing.value = { simulation: allowed.allowed === true, reset: allowed.reset === true };
  } catch {
    testing.value = { simulation: false, reset: false };
  }
}

const route = useRoute();
const router = useRouter();
const session = useSessionStore();
const season = useSeasonStore();
const messages = useMessagesStore();
void season.load();

const navOpen = ref(false);
const menuOpen = ref(false);
const menuButton = ref<HTMLButtonElement | null>(null);
const menuPanel = ref<HTMLElement | null>(null);
const sidebar = ref<HTMLElement | null>(null);
const navButton = ref<HTMLButtonElement | null>(null);

// Below lg the sidebar is an off-canvas drawer: while closed it is inert (no Tab stops, hidden from screen readers).
const desktopQuery = typeof window.matchMedia === 'function' ? window.matchMedia('(min-width: 64rem)') : null;
const isDesktop = ref(desktopQuery?.matches ?? true);
const onMediaChange = (event: MediaQueryListEvent) => (isDesktop.value = event.matches);
const sidebarInert = computed(() => !isDesktop.value && !navOpen.value);

watch(navOpen, async (open) => {
  if (isDesktop.value) return;
  if (open) {
    await nextTick();
    sidebar.value?.querySelector<HTMLElement>('nav a')?.focus();
  } else if (sidebar.value?.contains(document.activeElement)) {
    navButton.value?.focus();
  }
});

const isActive = (to: string) => (to === '/' ? route.path === '/' : route.path === to || route.path.startsWith(`${to}/`));
const userName = computed(() => session.user?.name ?? '');

watch(
  () => route.fullPath,
  () => {
    navOpen.value = false;
    menuOpen.value = false;
    void messages.refresh();
  },
  { immediate: true },
);

function onKeydown(event: KeyboardEvent) {
  if (event.key !== 'Escape') return;
  if (menuOpen.value) {
    menuOpen.value = false;
    menuButton.value?.focus();
  }
  navOpen.value = false;
}
function onDocumentClick(event: MouseEvent) {
  const target = event.target as Node;
  if (menuOpen.value && !menuPanel.value?.contains(target) && !menuButton.value?.contains(target)) menuOpen.value = false;
}
onMounted(() => {
  void loadTesting();
  document.addEventListener('keydown', onKeydown);
  document.addEventListener('click', onDocumentClick);
  desktopQuery?.addEventListener('change', onMediaChange);
});
onBeforeUnmount(() => {
  document.removeEventListener('keydown', onKeydown);
  document.removeEventListener('click', onDocumentClick);
  desktopQuery?.removeEventListener('change', onMediaChange);
});

async function signOut() {
  try {
    await session.logout();
  } catch {
    // The local session is already cleared; the server-side token expires on its own.
  } finally {
    await router.push({ name: 'login' });
  }
}
</script>

<template>
  <a href="#main" class="sr-only z-50 rounded-lg bg-white px-4 py-2 font-medium text-brand-700 focus:not-sr-only focus:fixed focus:top-2 focus:left-2">Skip to content</a>
  <div class="flex min-h-screen">
    <div v-if="navOpen" class="fixed inset-0 z-30 bg-slate-900/50 lg:hidden" aria-hidden="true" @click="navOpen = false"></div>
    <aside
      id="sidebar"
      ref="sidebar"
      :inert="sidebarInert"
      class="fixed inset-y-0 left-0 z-40 flex w-64 flex-col bg-slate-900 text-slate-300 transition-transform motion-reduce:transition-none lg:sticky lg:top-0 lg:h-screen lg:translate-x-0"
      :class="navOpen ? 'translate-x-0' : '-translate-x-full'"
      aria-label="Main navigation"
    >
      <div class="flex h-16 items-center gap-3 px-6">
        <img src="../assets/logo-mark.svg" alt="" width="36" height="36" class="h-9 w-9" />
        <span class="text-base font-semibold text-white">Fantasy Land Admin</span>
      </div>
      <nav class="flex-1 overflow-y-auto px-3 py-4">
        <div v-for="group in nav" :key="group.id" class="mb-4 last:mb-0">
          <p v-if="group.label" :id="`nav-${group.id}`" class="px-3 pb-1 text-xs font-semibold tracking-wide text-slate-400 uppercase">{{ group.label }}</p>
          <ul class="space-y-1" :aria-labelledby="group.label ? `nav-${group.id}` : undefined">
            <li v-for="item in group.items" :key="item.to">
              <RouterLink
                :to="item.to"
                class="nav-link flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium hover:bg-slate-800 hover:text-white focus-visible:outline-brand-400"
                :aria-current="isActive(item.to) ? 'page' : undefined"
              >
                <i class="fa-solid w-5 text-center" :class="item.icon" aria-hidden="true"></i>{{ item.label }}
                <span
                  v-if="item.to === '/messages' && messages.newCount > 0"
                  class="num ml-auto rounded-full bg-brand-400 px-2 py-0.5 text-xs font-semibold text-slate-900"
                >{{ messages.newCount }}<span class="sr-only"> new</span></span>
              </RouterLink>
            </li>
          </ul>
        </div>
      </nav>
      <div class="border-t border-slate-800 p-4 text-xs text-slate-400">
        <p class="font-medium text-slate-300">Season {{ seasonLabel(season.current) }}</p>
        <p>Edited rows are locked; the sync skips them.</p>
      </div>
    </aside>

    <div class="flex min-w-0 flex-1 flex-col">
      <header class="sticky top-0 z-20 flex h-16 items-center gap-3 border-b border-slate-200 bg-white px-4 sm:px-6">
        <button
          ref="navButton"
          type="button"
          class="-ml-1 flex h-11 w-11 items-center justify-center rounded-lg text-slate-600 hover:bg-slate-100 lg:hidden"
          aria-label="Open navigation"
          aria-controls="sidebar"
          :aria-expanded="navOpen"
          @click.stop="navOpen = true"
        >
          <i class="fa-solid fa-bars" aria-hidden="true"></i>
        </button>
        <p class="truncate text-lg font-semibold text-slate-900">{{ route.meta.title }}</p>
        <div class="ml-auto flex items-center gap-3">
          <label class="sr-only" for="season">Season</label>
          <select id="season" v-model="season.current" class="field w-auto pr-8 font-medium text-slate-700">
            <option v-for="code in season.seasons" :key="code" :value="code">{{ seasonLabel(code) }}</option>
          </select>
          <div class="relative">
            <button
              ref="menuButton"
              type="button"
              class="flex items-center gap-2 rounded-full p-1 hover:bg-slate-100"
              :aria-label="`${userName}, account menu`"
              aria-controls="account-menu"
              :aria-expanded="menuOpen"
              @click="menuOpen = !menuOpen"
            >
              <!-- Initials drawn by CSS, not text: the button's name ("<name>, account menu") must contain all its visible text. -->
              <span class="flex h-9 w-9 items-center justify-center rounded-full bg-brand-100 text-sm font-semibold text-brand-800 before:content-[attr(data-initials)]" :data-initials="initials(userName)" aria-hidden="true"></span>
              <span class="hidden text-sm font-medium text-slate-700 sm:block">{{ userName }}</span>
              <i class="fa-solid fa-chevron-down hidden text-xs text-slate-500 sm:block" aria-hidden="true"></i>
            </button>
            <div v-if="menuOpen" id="account-menu" ref="menuPanel" class="absolute right-0 mt-2 w-60 rounded-xl border border-slate-200 bg-white p-2 shadow-lg">
              <p class="truncate px-3 pt-1 text-sm font-medium text-slate-900">{{ userName }}</p>
              <p class="truncate px-3 pb-2 text-xs text-slate-600">{{ session.user?.email }}</p>
              <button type="button" class="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm text-slate-700 hover:bg-slate-100" @click="signOut">
                <i class="fa-solid fa-right-from-bracket w-4 text-slate-500" aria-hidden="true"></i>Sign out
              </button>
            </div>
          </div>
        </div>
      </header>
      <main id="main" class="flex-1 space-y-6 p-4 sm:p-6" tabindex="-1">
        <RouterView :key="season.current" />
      </main>
    </div>
  </div>
</template>
