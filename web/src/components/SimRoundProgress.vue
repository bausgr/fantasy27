<script setup lang="ts">
// Where a season simulation with pauses stands in its Round: one row per Turn, one column per part of the Turn.
import { computed } from 'vue';
import type { SimStep, SimulationState, Turn } from '@/api/types';

const props = defineProps<{
  paused: NonNullable<SimulationState['paused']>;
  /** The Round's Turns. */
  turns: Turn[];
  running: boolean;
  /** The last step failed, and nothing has run since. */
  failed: boolean;
}>();

const COLUMNS = ['Trades / subs open', 'Live games', 'Check results', 'Evaluation'] as const;
/** The step that ends each column's part; Live games and Check results only wait for Continue, so they show no time. */
const TIMED: readonly (SimStep['kind'] | null)[] = ['LIVE', null, null, 'EVALUATE'];

type Cell = { state: 'done'; time: string | null } | { state: 'running' | 'waiting' | 'stopped' | 'next' };

const stepOf = (turn: number, kind: SimStep['kind']) => props.paused.steps.findLast((s) => s.round === props.paused.round && s.turn === turn && s.kind === kind);

/** Milliseconds as "43 s", from a minute on "28 min". */
function took(ms: number): string {
  const seconds = Math.round(ms / 1000);
  return seconds < 60 ? `${Math.max(1, seconds)} s` : `${Math.round(seconds / 60)} min`;
}

/**
 * The current Turn's column. It follows the finished steps, not the game's status, which already moves on in the middle
 * of a step. From Check results the work itself is the evaluation; until it starts, Check results waits.
 */
const current = computed<{ column: number; state: 'running' | 'waiting' | 'stopped' }>(() => {
  const { turn, status } = props.paused;
  const state = props.running ? 'running' : props.failed || status === null ? 'stopped' : 'waiting';
  if (state === 'waiting') return { column: status === 'GAME_LOCKED' ? 1 : status === 'CHECK_LIVE_SCORES' ? 2 : 0, state };
  return { column: stepOf(turn, 'CHECK') ? 3 : stepOf(turn, 'LIVE') ? 1 : 0, state };
});

function cell(turn: number, column: number): Cell {
  const at = props.paused.turn;
  if (turn > at || (turn === at && column > current.value.column)) return { state: 'next' };
  if (turn === at && column === current.value.column) return { state: current.value.state };
  const kind = TIMED[column];
  const step = kind ? stepOf(turn, kind) : undefined;
  return { state: 'done', time: step ? took(step.total) : null };
}

const rows = computed(() => props.turns.map((t) => ({ id: t.id, number: t.number, games: t.games.length, cells: COLUMNS.map((_, column) => cell(t.number, column)) })));
</script>

<template>
  <div class="mt-4 overflow-x-auto rounded-lg border border-slate-200" tabindex="0" role="region" :aria-label="`Progress of Round ${paused.round}`">
    <table class="w-full text-sm">
      <caption class="sr-only">Progress of Round {{ paused.round }}, per Turn</caption>
      <thead class="bg-slate-50">
        <tr>
          <th scope="col" class="th">Round {{ paused.round }}</th>
          <th v-for="column in COLUMNS" :key="column" scope="col" class="th">{{ column }}</th>
        </tr>
      </thead>
      <tbody class="divide-y divide-slate-100">
        <tr v-for="row in rows" :key="row.id">
          <th scope="row" class="td text-left font-medium whitespace-nowrap text-slate-900">
            Turn {{ row.number }} <span class="font-normal text-slate-600">({{ row.games }} {{ row.games === 1 ? 'game' : 'games' }})</span>
          </th>
          <td v-for="(c, i) in row.cells" :key="i" class="td whitespace-nowrap">
            <span v-if="c.state === 'done'" class="text-emerald-800 tabular-nums">
              <i class="fa-solid fa-check" aria-hidden="true"></i><span class="sr-only">Done</span><template v-if="c.time">{{ ' ' }}{{ c.time }}</template>
            </span>
            <span v-else-if="c.state === 'running'" class="font-semibold text-amber-800"><i class="fa-solid fa-circle-notch mr-1.5 motion-safe:animate-spin" aria-hidden="true"></i>Running</span>
            <span v-else-if="c.state === 'waiting'" class="font-semibold text-slate-900"><i class="fa-solid fa-pause mr-1.5" aria-hidden="true"></i>Waiting for you</span>
            <span v-else-if="c.state === 'stopped'" class="font-semibold text-rose-800"><i class="fa-solid fa-triangle-exclamation mr-1.5" aria-hidden="true"></i>Not finished</span>
            <span v-else class="text-slate-600"><span aria-hidden="true">–</span><span class="sr-only">Not started</span></span>
          </td>
        </tr>
      </tbody>
    </table>
  </div>
</template>
