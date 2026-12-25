<!--
  "T1 ⌂ PAN" / "T2 ✈ OLY": the Turn, a house (home) or plane (away) icon and the opponent; the words stay for screen
  readers. `stacked`: the Turn on top, the icon and opponent below (the court token's right column; its two lines are as high as the price and CR beside it, see PlayerToken).
-->
<script setup lang="ts">
import type { MarketFixture } from '@shared/userteams';

withDefaults(defineProps<{ fixtures: MarketFixture[] | undefined; size?: number; stacked?: boolean }>(), { size: 12, stacked: false });
const HOME = 'M3 11.5 12 4l9 7.5M5.5 9.8V20h13V9.8';
const AWAY = 'M2.5 13.5 21 7.5l-1.5-2.4-6 2L7 3.5 5.2 4.6l4.4 4.4-4.4 1.5-2-1.6-1.4.6 1.8 3.2zM3 20h18';
</script>

<template>
  <span v-if="!fixtures?.length">No game</span>
  <span v-else-if="stacked" class="inline-flex gap-x-2">
    <span v-for="g in fixtures" :key="`${g.turn}-${g.opponentTag}`" class="flex flex-col items-center leading-tight">
      <span class="num !font-medium !not-italic text-base !leading-[18px] sm:text-lg sm:!leading-5 text-(--text)">T{{ g.turn }}</span>
      <span class="venue !leading-[14px]">
        <svg :width="size" :height="size" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path :d="g.home ? HOME : AWAY" />
        </svg>
        <span class="sr-only">{{ g.home ? 'home against' : 'away at' }}</span>
        <span>{{ g.opponentTag }}</span>
      </span>
    </span>
  </span>
  <span v-else class="inline-flex flex-wrap gap-x-2">
    <span v-for="g in fixtures" :key="`${g.turn}-${g.opponentTag}`" class="venue">
      <span>T{{ g.turn }}</span>
      <svg :width="size" :height="size" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path :d="g.home ? HOME : AWAY" />
      </svg>
      <span class="sr-only">{{ g.home ? 'home against' : 'away at' }}</span>
      <span>{{ g.opponentTag }}</span>
    </span>
  </span>
</template>
