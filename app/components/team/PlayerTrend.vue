<!--
  Fantasy points per Round as bars, oldest to newest (scrolls to the newest), with the last 5 and last 10 averages.
  When they don't all fit, a mouse drags the bars left and right (no scrollbar); the arrow keys and a finger work too.
  Green, red or yellow: his PIR (a coach's points) above, below or equal to his credits in that Round, or to today's
  price until the Round has one; the averages the same, against today's price. The value stands over each bar, points
  below zero hang under the line, a missed game says 0.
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
function against(value: number, credits: number | null): keyof typeof TONES {
  if (credits === null || value === credits) return 'even';
  return value > credits ? 'above' : 'below';
}
const toneOf = (g: CardGame) => against(g.pir ?? g.score, g.price ?? props.price);

/** The averages, coloured by today's price; plain without an average or a price. */
const averageBoxes = computed(() =>
  [
    { label: 'Last 5 avg', value: props.averages.last5 },
    { label: 'Last 10 avg', value: props.averages.last10 },
  ].map((a) => {
    const tone = a.value === null || props.price === null ? null : against(Number(a.value.toFixed(1)), props.price);
    return { ...a, box: tone ? `pc-avg-${tone}` : 'bg-(--panel-2)', text: tone ? TONES[tone].text : '' };
  }),
);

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

/** The mouse drag: where it started (null: none). Touch and pen scroll by themselves. */
const grabbed = ref<{ x: number; left: number } | null>(null);
/** Whether there is anything to drag to, for the hand cursor. */
const wide = ref(false);
function measure() {
  wide.value = !!scroller.value && scroller.value.scrollWidth > scroller.value.clientWidth;
}
function grab(e: PointerEvent) {
  measure();
  if (!scroller.value || !wide.value || e.pointerType !== 'mouse' || e.button !== 0) return;
  // Captured: the drag goes on outside the chart, and letting go over the backdrop isn't a click that closes the card.
  (e.currentTarget as Element).setPointerCapture(e.pointerId);
  grabbed.value = { x: e.clientX, left: scroller.value.scrollLeft };
}
function pull(e: PointerEvent) {
  if (scroller.value && grabbed.value) scroller.value.scrollLeft = grabbed.value.left - (e.clientX - grabbed.value.x);
}

onMounted(() => {
  if (scroller.value) scroller.value.scrollLeft = scroller.value.scrollWidth;
});
</script>

<template>
  <div class="slab p-3">
    <dl class="grid grid-cols-[repeat(2,7.5rem)] justify-center gap-4 mb-4 text-center">
      <div v-for="a in averageBoxes" :key="a.label" :title="a.text || undefined">
        <dt class="text-xs font-semibold uppercase tracking-wide text-(--muted) mb-1.5">{{ a.label }}</dt>
        <dd class="rounded-[10px] py-0.5 text-lg font-semibold" :class="a.box">{{ fixed(a.value) }}<span v-if="a.text" class="sr-only">, {{ a.text }}</span></dd>
      </div>
    </dl>
    <div ref="scroller" class="pc-scroll pc-scroll-both overflow-x-auto" tabindex="0" role="region" aria-label="Fantasy points per Round">
      <ol
        class="pc-bars"
        :class="{ 'pc-wide': wide, 'pc-grabbed': grabbed }"
        @pointerenter="measure"
        @pointerdown="grab"
        @pointermove="pull"
        @lostpointercapture="grabbed = null"
      >
        <li v-for="b in bars" :key="b.game.gameCode" class="pc-bar text-center" :title="b.label">
          <span class="sr-only">{{ b.label }}</span>
          <div class="relative" :style="b.plot" aria-hidden="true">
            <span class="absolute inset-x-0 text-xs font-semibold leading-5" :class="{ 'text-(--muted)': b.game.dnp }" :style="b.value">{{ b.game.dnp ? '0' : pointsText(b.game.score) }}</span>
            <span v-if="b.game.dnp" class="pc-bar-none" :style="b.base" />
            <span v-else class="pc-bar-fill" :class="[b.fill, { negative: b.negative }]" :style="b.bar" />
          </div>
          <span class="block text-xs text-(--muted) mt-1" aria-hidden="true">R{{ b.game.round }}</span>
        </li>
      </ol>
    </div>
  </div>
</template>
