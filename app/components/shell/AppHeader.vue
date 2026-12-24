<!-- Top bar: the logo (below lg), the competition label, the status strip and the sponsor slot (xl+). -->
<script setup lang="ts">
import { computed } from 'vue';
import AppLogo from '../AppLogo.vue';
import StatusStrip from './StatusStrip.vue';
import { useGameState } from '~/composables/useGameState';
import { isHttpUrl } from '~/utils/game';

const { state, refresh } = useGameState();
const route = useRoute();
/** The overview and the roster show the game status themselves. */
const onTeamPage = computed(() => /^\/team\/[^/]+(\/roster)?\/?$/.test(route.path));
</script>

<template>
  <header class="border-b border-(--line) bg-(--ink)/95 sticky top-0 z-20 backdrop-blur">
    <div class="mx-auto max-w-[1360px] px-4 md:px-6 h-16 flex items-center gap-4">
      <AppLogo class="lg:hidden shrink-0" compact />
      <span class="hidden md:inline display font-bold text-lg border border-(--line) px-3 py-1.5">EuroLeague</span>
      <StatusStrip v-if="state" :state="state" :hide-status="onTeamPage" @expired="refresh" />
      <p v-if="state?.sponsor" class="ml-auto hidden xl:flex items-center gap-2 text-xs text-(--muted)">
        Presented by
        <a
          v-if="isHttpUrl(state.sponsor.url)"
          :href="state.sponsor.url"
          target="_blank"
          rel="noopener noreferrer sponsored"
          class="border border-(--line) px-3 py-1.5 text-(--text) hover:border-(--orange)"
        >{{ state.sponsor.text }}<span class="sr-only"> (opens in a new tab)</span></a>
        <span v-else class="border border-(--line) px-3 py-1.5 text-(--text)">{{ state.sponsor.text }}</span>
      </p>
    </div>
  </header>
</template>
