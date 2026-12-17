<!-- Ranked dot plot: one row per club, best first, on an axis fitted to the data (levels such as 78–92 points look
     the same on bars from zero), the average as a dashed line, values in a fixed column. Hand-written SVG (CSP-safe:
     colours come from classes). A table view sits next to each chart (TeamCharts.vue). -->
<script setup lang="ts">
import { computed } from 'vue';
import type { StatsClub } from '@shared/stats';
import { useMediaQuery } from '~/composables/useMediaQuery';
import { fixed, niceTicks } from '~/utils/stats';

const props = defineProps<{
  rows: { club: string; value: number }[];
  clubs: Map<string, StatsClub>;
  /** What is measured, for the screen-reader summary ("Points per game"). */
  label: string;
  unit?: string;
  digits?: number;
  lowerBetter?: boolean;
  highlight?: string;
}>();

// Phones: a narrower drawing, so the text keeps its size, and TV codes instead of names.
const narrow = useMediaQuery('(max-width: 639px)');
const ROW = 22;
const TOP = 26;

const chart = computed(() => {
  const digits = props.digits ?? 1;
  const sorted = [...props.rows].sort((a, b) => (props.lowerBetter ? a.value - b.value : b.value - a.value) || a.club.localeCompare(b.club));
  const values = sorted.map((r) => r.value);
  const avg = values.length ? values.reduce((s, v) => s + v, 0) / values.length : 0;
  const W = narrow.value ? 340 : 560;
  const left = narrow.value ? 64 : 150;
  const right = narrow.value ? 44 : 58;
  const H = TOP + sorted.length * ROW + 28;
  const lo = values.length ? Math.min(...values) : 0;
  const hi = values.length ? Math.max(...values) : 1;
  const { step } = niceTicks(lo, hi, 4);
  const a0 = Math.floor(lo / step) * step;
  const a1 = Math.max(Math.ceil(hi / step) * step, a0 + step);
  const ticks: number[] = [];
  for (let v = a0; v <= a1 + step * 1e-6; v += step) ticks.push(Number(v.toFixed(6)));
  const x = (v: number) => left + ((v - a0) / (a1 - a0)) * (W - left - right);
  return {
    W,
    H,
    left,
    avg,
    avgX: x(avg),
    ticks: ticks.map((t) => ({ t, x: x(t) })),
    rows: sorted.map((r, i) => {
      const club = props.clubs.get(r.club);
      return {
        ...r,
        rank: i + 1,
        y: TOP + i * ROW + ROW / 2,
        x: x(r.value),
        name: (narrow.value ? club?.tvCode : club?.shortName) ?? r.club,
        fullName: club?.name ?? r.club,
        text: `${fixed(r.value, digits)}${props.unit ?? ''}`,
        on: r.club === props.highlight,
        dim: !!props.highlight && r.club !== props.highlight,
      };
    }),
    digits,
  };
});
</script>

<template>
  <svg
    :viewBox="`0 0 ${chart.W} ${chart.H}`"
    class="w-full h-auto"
    role="img"
    :aria-label="`${label} by club, ${lowerBetter ? 'lowest' : 'highest'} first; average ${fixed(chart.avg, chart.digits)}. Table view below.`"
  >
    <g v-for="t in chart.ticks" :key="t.t">
      <line :x1="t.x" :x2="t.x" :y1="TOP - 4" :y2="chart.H - 24" class="stroke-(--line)" />
      <text :x="t.x" :y="chart.H - 8" class="fill-(--muted)" font-size="12" text-anchor="middle">{{ t.t }}</text>
    </g>
    <line :x1="chart.avgX" :x2="chart.avgX" :y1="TOP - 6" :y2="chart.H - 24" class="stroke-(--muted)" stroke-width="1.5" stroke-dasharray="6 4" />
    <text :x="chart.avgX" :y="TOP - 11" class="fill-(--muted)" font-size="12" text-anchor="middle">avg {{ fixed(chart.avg, chart.digits) }}</text>
    <g v-for="r in chart.rows" :key="r.club" class="group" :opacity="r.dim ? 0.4 : undefined">
      <title>{{ r.fullName }}: {{ r.text }} ({{ r.rank }} of {{ chart.rows.length }})</title>
      <rect x="0" :y="r.y - ROW / 2" :width="chart.W" :height="ROW" :class="r.on ? 'fill-(--panel-2)' : 'fill-transparent group-hover:fill-(--panel-2)'" />
      <text x="18" :y="r.y + 4.5" class="fill-(--muted)" font-size="12" text-anchor="end">{{ r.rank }}</text>
      <text x="26" :y="r.y + 4.5" class="fill-(--text)" font-size="13" :font-weight="r.on ? 700 : undefined">{{ r.name }}</text>
      <line :x1="chart.left" :x2="r.x" :y1="r.y" :y2="r.y" class="stroke-(--line)" stroke-width="2" />
      <circle :cx="r.x" :cy="r.y" :r="r.on ? 6.5 : 5" :class="r.on ? 'fill-(--text)' : 'fill-(--orange)'" class="stroke-(--panel)" stroke-width="2" />
      <text :x="chart.W - 4" :y="r.y + 4.5" class="fill-(--text)" font-size="13" text-anchor="end" :font-weight="r.on ? 700 : undefined">{{ fixed(r.value, chart.digits) }}</text>
    </g>
  </svg>
</template>
