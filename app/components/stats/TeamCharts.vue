<!-- Stats › Teams: 11 ranked charts and 2 scatters of club ratings over a range of Rounds, each with a table view. -->
<script setup lang="ts">
import { computed, ref } from 'vue';
import LabelledScatter from '~/components/stats/LabelledScatter.vue';
import RankedBars from '~/components/stats/RankedBars.vue';
import { fixed, teamRatings, type StatsIndex, type TeamRating } from '~/utils/stats';

const props = defineProps<{ stats: StatsIndex }>();

type Key = Exclude<keyof TeamRating, 'club' | 'games'>;
interface Chart {
  id: string;
  title: string;
  keys: [Key] | [Key, Key];
  unit?: string;
  lowerBetter?: boolean;
  /** Scatter axis names. */
  axes?: [string, string];
  invertY?: boolean;
}
const LABEL: Record<Key, string> = {
  ppg: 'Points per game',
  oppg: "Opponents' points per game",
  rpg: 'Rebounds per game',
  orpg: "Opponents' rebounds per game",
  fg2: '2-point field goal %',
  fg3: '3-point field goal %',
  pace: 'Pace (possessions per 40 minutes)',
  ortg: 'Offensive rating (points per 100 possessions)',
  drtg: 'Defensive rating (points allowed per 100 possessions)',
  ast100: 'Assists per 100 possessions',
  to100: 'Turnovers per 100 possessions',
};
const CHARTS: Chart[] = [
  { id: 'ppg', title: LABEL.ppg, keys: ['ppg'] },
  { id: 'oppg', title: LABEL.oppg, keys: ['oppg'], lowerBetter: true },
  { id: 'rpg', title: LABEL.rpg, keys: ['rpg'] },
  { id: 'orpg', title: LABEL.orpg, keys: ['orpg'], lowerBetter: true },
  { id: 'fg2', title: LABEL.fg2, keys: ['fg2'], unit: '%' },
  { id: 'fg3', title: LABEL.fg3, keys: ['fg3'], unit: '%' },
  { id: 'fg2-fg3', title: '2FG% against 3FG%', keys: ['fg2', 'fg3'], axes: ['2FG%', '3FG%'] },
  { id: 'pace', title: LABEL.pace, keys: ['pace'] },
  { id: 'ortg', title: LABEL.ortg, keys: ['ortg'] },
  { id: 'drtg', title: LABEL.drtg, keys: ['drtg'], lowerBetter: true },
  {
    id: 'ortg-drtg',
    title: 'Offensive rating against defensive rating (better at both ends: top right)',
    keys: ['ortg', 'drtg'],
    axes: ['Offensive rating', 'Defensive rating'],
    invertY: true,
  },
  { id: 'ast100', title: LABEL.ast100, keys: ['ast100'] },
  { id: 'to100', title: LABEL.to100, keys: ['to100'], lowerBetter: true },
];
const RANGES = [
  { key: 'season', label: 'Season', rounds: null },
  { key: '10', label: 'Last 10', rounds: 10 },
  { key: '5', label: 'Last 5', rounds: 5 },
  { key: '3', label: 'Last 3', rounds: 3 },
] as const;

const range = ref<(typeof RANGES)[number]['key']>('season');
const highlight = ref('');

const from = computed(() => {
  const last = props.stats.lastRound ?? 1;
  const n = RANGES.find((r) => r.key === range.value)?.rounds ?? null;
  return n ? Math.max(1, last - n + 1) : 1;
});
const rows = computed(() => teamRatings(props.stats, from.value, props.stats.lastRound ?? 0));
const clubs = computed(() => [...props.stats.clubs.values()].sort((a, b) => a.shortName.localeCompare(b.shortName)));
const tableRows = (c: Chart) => [...rows.value].sort((a, b) => (c.lowerBetter ? a[c.keys[0]] - b[c.keys[0]] : b[c.keys[0]] - a[c.keys[0]]));
</script>

<template>
  <div>
    <div class="flex flex-wrap items-end gap-4 mb-5">
      <div class="grid gap-1">
        <span id="range-l" class="text-xs font-bold uppercase tracking-wider text-(--muted)">Rounds</span>
        <div class="flex gap-1" role="group" aria-labelledby="range-l">
          <button v-for="r in RANGES" :key="r.key" type="button" class="chip tag px-4" :aria-pressed="range === r.key" @click="range = r.key">{{ r.label }}</button>
        </div>
      </div>
      <div class="grid gap-1">
        <label for="st-hi" class="text-xs font-bold uppercase tracking-wider text-(--muted)">Highlight a club</label>
        <select id="st-hi" v-model="highlight" class="field !w-auto">
          <option value="">None</option>
          <option v-for="c in clubs" :key="c.code" :value="c.code">{{ c.shortName }}</option>
        </select>
      </div>
      <p class="text-sm text-(--muted) ml-auto max-w-[46ch]">
        Rounds {{ from }}–{{ stats.lastRound }}, from the box scores. Possessions = FGA − offensive rebounds + turnovers + 0.44 × FTA. Dashed lines mark the
        average.
      </p>
    </div>
    <p v-if="!rows.length" class="slab p-6 text-(--muted)">No games played yet.</p>
    <div v-else class="grid gap-4 xl:grid-cols-2">
      <section v-for="c in CHARTS" :key="c.id" class="slab p-4 min-w-0" :aria-labelledby="`ch-${c.id}`">
        <h2 :id="`ch-${c.id}`" class="display font-bold text-xl leading-tight">{{ c.title }}</h2>
        <p class="text-xs text-(--muted) mb-2">
          {{ c.axes ? 'Dashed lines mark the averages' : c.lowerBetter ? 'Lowest first: lower is better. Dashed line marks the average' : 'Highest first. Dashed line marks the average' }}
        </p>
        <LabelledScatter
          v-if="c.axes"
          :rows="rows.map((r) => ({ club: r.club, x: r[c.keys[0]], y: r[c.keys[1]!] }))"
          :clubs="stats.clubs"
          :x-label="c.axes[0]"
          :y-label="c.axes[1]"
          :invert-y="c.invertY"
          :highlight="highlight"
        />
        <RankedBars
          v-else
          :rows="rows.map((r) => ({ club: r.club, value: r[c.keys[0]] }))"
          :clubs="stats.clubs"
          :label="c.title"
          :unit="c.unit"
          :lower-better="c.lowerBetter"
          :highlight="highlight"
        />
        <details class="mt-2">
          <summary class="cursor-pointer text-sm text-(--muted) hover:text-(--text) min-h-9 inline-flex items-center">Table view</summary>
          <table class="row-table row-light w-full text-sm mt-2">
            <caption class="sr-only">{{ c.title }}</caption>
            <thead>
              <tr class="text-left text-(--muted)">
                <th scope="col" class="pl-3 py-1">#</th>
                <th scope="col">Club</th>
                <th v-for="k in c.keys" :key="k" scope="col" class="text-right">{{ LABEL[k] }}</th>
                <th scope="col" class="pr-3 text-right">Games</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="(r, i) in tableRows(c)" :key="r.club">
                <td class="pl-3 py-1.5 tabular-nums">{{ i + 1 }}</td>
                <th scope="row" class="font-normal text-left">{{ stats.clubs.get(r.club)?.shortName ?? r.club }}</th>
                <td v-for="k in c.keys" :key="k" class="text-right tabular-nums">{{ fixed(r[k]) }}</td>
                <td class="pr-3 text-right tabular-nums">{{ r.games }}</td>
              </tr>
            </tbody>
          </table>
        </details>
      </section>
    </div>
  </div>
</template>
