<!--
  "T1 ⌂ PAN" / "T2 ✈ OLY": the Turn, a house (home) or plane (away) icon and the opponent; the words stay for screen
  readers. `stacked`: the Turn on top, the icon and opponent below (the court token's right column; its two lines are as high as the price and CR beside it, see PlayerToken).
  `bigTurn`: on one line, with the Turn larger and darker than the opponent (the court token without a price).
-->
<script setup lang="ts">
import type { MarketFixture } from '@shared/userteams';

withDefaults(defineProps<{ fixtures: MarketFixture[] | undefined; size?: number; stacked?: boolean; bigTurn?: boolean }>(), { size: 12, stacked: false, bigTurn: false });
// Bootstrap Icons "house-door-fill" and "airplane-fill" (MIT), like the flame of HotBadge.
const HOME = 'M6.5 14.5v-3.505c0-.245.25-.495.5-.495h2c.25 0 .5.25.5.5v3.5a.5.5 0 0 0 .5.5h4a.5.5 0 0 0 .5-.5v-7a.5.5 0 0 0-.146-.354L13 5.793V2.5a.5.5 0 0 0-.5-.5h-1a.5.5 0 0 0-.5.5v1.293L8.354 1.146a.5.5 0 0 0-.708 0l-6 6A.5.5 0 0 0 1.5 7.5v7a.5.5 0 0 0 .5.5h4a.5.5 0 0 0 .5-.5';
const AWAY = 'M6.428 1.151C6.708.591 7.213 0 8 0s1.292.592 1.572 1.151C9.861 1.73 10 2.431 10 3v3.691l5.17 2.585a1.5 1.5 0 0 1 .83 1.342V12a.5.5 0 0 1-.582.493l-5.507-.918-.375 2.253 1.318 1.318A.5.5 0 0 1 10.5 16h-5a.5.5 0 0 1-.354-.854l1.319-1.318-.376-2.253-5.507.918A.5.5 0 0 1 0 12v-1.382a1.5 1.5 0 0 1 .83-1.342L6 6.691V3c0-.568.14-1.271.428-1.849';
</script>

<template>
  <span v-if="!fixtures?.length">No game</span>
  <span v-else-if="stacked" class="inline-flex gap-x-2">
    <span v-for="g in fixtures" :key="`${g.turn}-${g.opponentTag}`" class="flex flex-col items-center leading-tight">
      <span class="num !font-medium !not-italic text-[15px] !leading-4 sm:text-base sm:!leading-[17px] text-(--text)">T{{ g.turn }}</span>
      <span class="venue !leading-3">
        <svg :width="size" :height="size" viewBox="0 0 16 16" class="overflow-visible" fill="currentColor" aria-hidden="true">
          <path :d="g.home ? HOME : AWAY" :transform="g.home ? undefined : 'rotate(45 8 8)'" />
        </svg>
        <span class="sr-only">{{ g.home ? 'home against' : 'away at' }}</span>
        <span>{{ g.opponentTag }}</span>
      </span>
    </span>
  </span>
  <span v-else class="inline-flex flex-wrap gap-x-2">
    <span v-for="g in fixtures" :key="`${g.turn}-${g.opponentTag}`" class="venue">
      <span :class="{ 'num !font-normal !not-italic text-lg leading-none text-(--text) mr-0.5': bigTurn }">T{{ g.turn }}</span>
      <svg :width="size" :height="size" viewBox="0 0 16 16" class="overflow-visible" fill="currentColor" aria-hidden="true">
        <path :d="g.home ? HOME : AWAY" :transform="g.home ? undefined : 'rotate(45 8 8)'" />
      </svg>
      <span class="sr-only">{{ g.home ? 'home against' : 'away at' }}</span>
      <span>{{ g.opponentTag }}</span>
    </span>
  </span>
</template>
