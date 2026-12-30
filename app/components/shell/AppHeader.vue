<!-- Top bar: the logo (below lg), the status strip and the sponsor slot (xl+). -->
<script setup lang="ts">
import { computed } from 'vue';
import AppLogo from '../AppLogo.vue';
import StatusStrip from './StatusStrip.vue';
import { useGameState } from '~/composables/useGameState';
import { isHttpUrl } from '~/utils/game';

const { state, refresh } = useGameState();
const route = useRoute();
/** The team overview shows the game status itself. */
const onOverview = computed(() => /^\/team\/[^/]+\/?$/.test(route.path));
/** The roster page has boxes of its own that scroll right under the bar (see the header's class). */
const onRoster = computed(() => /^\/team\/[^/]+\/roster\/?$/.test(route.path));
</script>

<template>
  <!-- Solid, so nothing shows through. On the roster the page also fades out in the 8px under its line: the edge of a box scrolled right there would look like part of the line. -->
  <header
    class="border-b border-(--line) bg-(--ink) sticky top-0 z-20"
    :class="{ 'after:absolute after:inset-x-0 after:top-[calc(100%+1px)] after:h-2 after:bg-linear-to-b after:from-(--ink) after:from-50% after:to-transparent after:pointer-events-none': onRoster }"
  >
    <div class="mx-auto max-w-[1360px] px-4 md:px-6 h-16 flex items-center gap-4 max-[359px]:gap-2">
      <AppLogo class="lg:hidden shrink-0" compact />
      <StatusStrip v-if="state" :state="state" :hide-status="onOverview" @expired="refresh" />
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
