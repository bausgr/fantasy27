<!-- Labelled scatter: every club as a dot with its TV code, dashed lines at both averages. `invertY` puts low
     values at the top (a defensive rating, where lower is better), so better is always top right. Hand-written SVG. -->
<script setup lang="ts">
import { computed } from 'vue';
import type { StatsClub } from '@shared/stats';
import { useMediaQuery } from '~/composables/useMediaQuery';
import { fixed, niceTicks, placeLabels } from '~/utils/stats';

const props = defineProps<{
  rows: { club: string; x: number; y: number }[];
  clubs: Map<string, StatsClub>;
  xLabel: string;
  yLabel: string;
  digits?: number;
  invertY?: boolean;
  highlight?: string;
}>();

const narrow = useMediaQuery('(max-width: 639px)');

const chart = computed(() => {
  const digits = props.digits ?? 1;
  const W = narrow.value ? 360 : 640;
  const H = narrow.value ? 460 : 440;
  const l = 54;
  const r = narrow.value ? 36 : 20;
  const t = 24;
  const b = 46;
  const xs = props.rows.map((d) => d.x);
  const ys = props.rows.map((d) => d.y);
  const range = (list: number[]) => {
    const lo = list.length ? Math.min(...list) : 0;
    const hi = list.length ? Math.max(...list) : 1;
    const pad = (hi - lo) * 0.08 || 1;
    const { ticks } = niceTicks(lo - pad, hi + pad, 5);
    return { ticks, min: Math.min(lo - pad, ticks[0]!), max: Math.max(hi + pad, ticks.at(-1)!) };
  };
  const X = range(xs);
  const Y = range(ys);
  const sx = (v: number) => l + ((v - X.min) / (X.max - X.min)) * (W - l - r);
  const sy = (v: number) => (props.invertY ? t + ((v - Y.min) / (Y.max - Y.min)) * (H - t - b) : H - b - ((v - Y.min) / (Y.max - Y.min)) * (H - t - b));
  const mean = (list: number[]) => (list.length ? list.reduce((s, v) => s + v, 0) / list.length : 0);
  const ax = mean(xs);
  const ay = mean(ys);
  const tags = props.rows.map((d) => props.clubs.get(d.club)?.tvCode ?? d.club);
  const labels = placeLabels(
    props.rows.map((d, i) => ({ cx: sx(d.x), cy: sy(d.y), chars: tags[i]!.length })),
    { left: l, right: W - 2, top: 0, bottom: H - b },
  );
  return {
    W,
    H,
    l,
    r,
    t,
    b,
    digits,
    ax,
    ay,
    axX: sx(ax),
    ayY: sy(ay),
    xTicks: X.ticks.filter((v) => v >= X.min && v <= X.max).map((v) => ({ v, x: sx(v) })),
    yTicks: Y.ticks.filter((v) => v >= Y.min && v <= Y.max).map((v) => ({ v, y: sy(v) })),
    dots: props.rows.map((d, i) => {
      const club = props.clubs.get(d.club);
      return {
        ...d,
        cx: sx(d.x),
        cy: sy(d.y),
        label: labels[i]!,
        tag: tags[i]!,
        name: club?.name ?? d.club,
        on: d.club === props.highlight,
        dim: !!props.highlight && d.club !== props.highlight,
      };
    }),
  };
});
const midY = computed(() => (chart.value.t + chart.value.H - chart.value.b) / 2);
</script>

<template>
  <svg :viewBox="`0 0 ${chart.W} ${chart.H}`" class="w-full h-auto" role="img" :aria-label="`${xLabel} against ${yLabel} for every club. Table view below.`">
    <g v-for="tk in chart.xTicks" :key="`x${tk.v}`">
      <line :x1="tk.x" :x2="tk.x" :y1="chart.t" :y2="chart.H - chart.b" class="stroke-(--line)" />
      <text :x="tk.x" :y="chart.H - chart.b + 16" class="fill-(--muted)" font-size="12" text-anchor="middle">{{ tk.v }}</text>
    </g>
    <g v-for="tk in chart.yTicks" :key="`y${tk.v}`">
      <line :x1="chart.l" :x2="chart.W - chart.r" :y1="tk.y" :y2="tk.y" class="stroke-(--line)" />
      <text :x="chart.l - 8" :y="tk.y + 4" class="fill-(--muted)" font-size="12" text-anchor="end">{{ tk.v }}</text>
    </g>
    <line :x1="chart.axX" :x2="chart.axX" :y1="chart.t" :y2="chart.H - chart.b" class="stroke-(--muted)" stroke-width="1.5" stroke-dasharray="6 4" />
    <line :x1="chart.l" :x2="chart.W - chart.r" :y1="chart.ayY" :y2="chart.ayY" class="stroke-(--muted)" stroke-width="1.5" stroke-dasharray="6 4" />
    <text :x="chart.axX + 4" :y="chart.t + 10" class="fill-(--muted)" font-size="12" font-style="italic">avg {{ fixed(chart.ax, chart.digits) }}</text>
    <text :x="chart.l + 4" :y="chart.ayY - 6" class="fill-(--muted)" font-size="12" font-style="italic">avg {{ fixed(chart.ay, chart.digits) }}</text>
    <text :x="(chart.l + chart.W - chart.r) / 2" :y="chart.H - 8" class="fill-(--text)" font-size="12" text-anchor="middle">{{ xLabel }} →</text>
    <text x="14" :y="midY" class="fill-(--text)" font-size="12" text-anchor="middle" :transform="`rotate(-90 14 ${midY})`">
      {{ yLabel }} {{ invertY ? '(lower is better) →' : '→' }}
    </text>
    <g v-for="d in chart.dots" :key="d.club" :opacity="d.dim ? 0.35 : undefined">
      <title>{{ d.name }}: {{ xLabel }} {{ fixed(d.x, chart.digits) }}, {{ yLabel }} {{ fixed(d.y, chart.digits) }}</title>
      <circle :cx="d.cx" :cy="d.cy" r="14" class="fill-transparent" />
      <circle :cx="d.cx" :cy="d.cy" :r="d.on ? 7 : 5.5" :class="d.on ? 'fill-(--text)' : 'fill-(--orange)'" class="stroke-(--panel)" stroke-width="2" />
      <text :x="d.label.x" :y="d.label.y" :text-anchor="d.label.anchor" class="fill-(--text)" font-size="12" :font-weight="d.on ? 700 : undefined">{{ d.tag }}</text>
    </g>
  </svg>
</template>
