<!--
  Fantasy points per Round as bars, oldest to newest (scrolls to the newest), with the last 5 and last 10 averages.
  Green, red or yellow: his PIR (a coach's points) above, below or equal to his credits in that Round, or to today's
  price until the Round has one. The value stands over each bar, points below zero hang under the line, a missed game says DNP.
-->
<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import type { CardGame, PlayerCard } from '@shared/userteams';
import { fixed } from '~/utils/stats';
import { pointsText } from '~/utils/team';

const props = defineProps<{ games: CardGame[]; averages: PlayerCard['averages']; price: number | null }>();

const TONES = {
  above: { fill: 'pc-above', text: 'above his credits' },
  below: { fill: 'pc-below', text: 'below his credits' },
  even: { fill: 'pc-even', text: 'equal to his credits' },
} as const;
function toneOf(g: CardGame): keyof typeof TONES {
  const credits = g.price ?? props.price;
  const value = g.pir ?? g.score;
  if (credits === null || value === credits) return 'even';
  return value > credits ? 'above' : 'below';
}

const PLOT = 112; // px, from the highest to the lowest value
const LABEL = 20; // px, room for a value over or under its bar
const scroller = ref<HTMLElement | null>(null);

const bars = computed(() => {
  const scores = props.games.map((g) => g.score);
  const top = Math.max(0, ...scores);
  const bottom = Math.min(0, ...scores);
  const scale = PLOT / Math.max(1, top - bottom);
  const zero = LABEL + top * scale;
  const height = zero - bottom * scale + (bottom < 0 ? LABEL : 0);
  return [...props.games].reverse().map((g) => {
    const size = Math.max(3, Math.round(Math.abs(g.score) * scale));
    const tone = TONES[toneOf(g)];
    return {
      game: g,
      fill: tone.fill,
      negative: g.score < 0,
      label: `Round ${g.round} ${g.home ? 'v' : '@'} ${g.opponent.tag}: ${g.dnp ? 'did not play' : `${pointsText(g.score)} fantasy points, ${tone.text}`}`,
      plot: { height: `${height}px` },
      bar: { height: `${size}px`, top: `${g.score < 0 ? zero : zero - size}px` },
      value: { top: `${g.score < 0 ? zero + size : zero - (g.dnp ? 0 : size) - LABEL}px` },
      base: { top: `${zero}px` },
    };
  });
});

onMounted(() => {
  if (scroller.value) scroller.value.scrollLeft = scroller.value.scrollWidth;
});
</script>

<template>
  <div class="slab p-3">
    <dl class="grid grid-cols-2 gap-3 mb-3">
      <div v-for="a in [{ label: 'Last 5 avg', value: averages.last5 }, { label: 'Last 10 avg', value: averages.last10 }]" :key="a.label" class="bg-(--panel-2) px-3 py-2 flex items-baseline justify-between gap-2">
        <dt class="text-xs text-(--muted)">{{ a.label }}</dt>
        <dd class="num text-2xl">{{ fixed(a.value) }}</dd>
      </div>
    </dl>
    <div ref="scroller" class="pc-scroll pc-scroll-both overflow-x-auto" tabindex="0" role="region" aria-label="Fantasy points per Round">
      <ol class="pc-bars">
        <li v-for="b in bars" :key="b.game.gameCode" class="pc-bar text-center" :title="b.label">
          <span class="sr-only">{{ b.label }}</span>
          <div class="relative" :style="b.plot" aria-hidden="true">
            <span class="absolute inset-x-0 text-xs font-semibold leading-5" :class="{ 'text-(--muted)': b.game.dnp }" :style="b.value">{{ b.game.dnp ? 'DNP' : pointsText(b.game.score) }}</span>
            <span v-if="b.game.dnp" class="pc-bar-none" :style="b.base" />
            <span v-else class="pc-bar-fill" :class="[b.fill, { negative: b.negative }]" :style="b.bar" />
          </div>
          <span class="block text-xs text-(--muted) mt-1" aria-hidden="true">R{{ b.game.round }}</span>
        </li>
      </ol>
    </div>
    <ul class="flex flex-wrap gap-x-4 gap-y-1 mt-3 text-xs text-(--muted)" aria-label="Bar colours">
      <li v-for="t in TONES" :key="t.fill" class="flex items-center gap-1.5"><span class="w-2.5 h-2.5 rounded-sm" :class="t.fill" aria-hidden="true" />{{ games.some((g) => g.pir !== null) ? 'PIR' : 'Points' }} {{ t.text }}</li>
    </ul>
  </div>
</template>
