<!-- Round by Round: price and its change, fantasy points, minutes (0 when he didn't play) and box score. The opponent opens that game.
     The Round and the opponent stay put; a mouse drags the other columns left and right (no scrollbar). -->
<script setup lang="ts">
import { ref } from 'vue';
import type { CardGame } from '@shared/userteams';
import { useDragScroll } from '~/composables/useDragScroll';
import { fixed } from '~/utils/stats';
import { minutesText, pointsText, signed } from '~/utils/team';

defineProps<{ games: CardGame[]; coach: boolean }>();
const emit = defineEmits<{ open: [gameCode: string] }>();

const scroller = ref<HTMLElement | null>(null);
const { grabbed, wide, dragEvents } = useDragScroll(scroller, '.pc-col-round, .pc-col-vs');

const PLAYER_COLUMNS = [
  { key: 'min', label: 'MIN', title: 'Minutes' },
  { key: 'pts', label: 'PTS', title: 'Points' },
  { key: 'reb', label: 'REB', title: 'Rebounds' },
  { key: 'ast', label: 'AST', title: 'Assists' },
  { key: 'stl', label: 'STL', title: 'Steals' },
  { key: 'blk', label: 'BLK', title: 'Blocks' },
  { key: 'to', label: 'TO', title: 'Turnovers' },
  { key: 'fd', label: 'FD', title: 'Fouls drawn' },
  { key: 'pm', label: '+/−', title: 'Plus/minus: his club\'s points minus the opponent\'s while he was on the court' },
] as const;
/** "+5", "−7", "0", or "–" without a value. */
const plusMinusText = (v: number | null | undefined) => (v === null || v === undefined ? '–' : `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v)}`);
const cells = (g: CardGame): (string | number)[] => [
  g.dnp ? '0' : minutesText(g.seconds),
  ...(g.stats ? [g.stats.points, g.stats.rebounds, g.stats.assists, g.stats.steals, g.stats.blocks, g.stats.turnovers, g.stats.foulsDrawn] : Array<string>(7).fill('–')),
  plusMinusText(g.plusMinus),
];
const tone = (change: number | null) => (change === null || change === 0 ? 'text-(--muted)' : change > 0 ? 'text-(--good)' : 'text-(--bad)');
</script>

<template>
  <div ref="scroller" class="slab pc-scroll overflow-x-auto" tabindex="0" role="region" aria-label="Round by Round stats">
    <table class="pc-table w-full text-sm tabular-nums" :class="{ 'pc-wide': wide, 'pc-grabbed': grabbed }" v-on="dragEvents">
      <caption class="sr-only">Round by Round: opponent, price, price change, fantasy points and stats</caption>
      <thead>
        <tr>
          <th scope="col" class="pc-col-round"><abbr title="Round">R</abbr></th>
          <th scope="col" class="pc-col-vs">VS</th>
          <th scope="col"><abbr title="Price in credits">CR</abbr></th>
          <th scope="col"><abbr title="Price change after the Round">PLUS</abbr></th>
          <th scope="col"><abbr title="Fantasy points">FPT</abbr></th>
          <th v-if="coach" scope="col">RESULT</th>
          <template v-else>
            <th v-for="c in PLAYER_COLUMNS" :key="c.key" scope="col"><abbr :title="c.title">{{ c.label }}</abbr></th>
          </template>
        </tr>
      </thead>
      <tbody>
        <tr v-for="g in games" :key="g.gameCode" class="border-t border-(--line)">
          <td class="pc-col-round">{{ g.round }}</td>
          <th scope="row" class="pc-col-vs">
            <button type="button" class="min-h-6 text-(--text) text-sm hover:text-(--orange) cursor-pointer" :aria-label="`Round ${g.round} ${g.home ? 'vs' : '@'} ${g.opponent.tag}: open the game`" @click="emit('open', g.gameCode)">
              {{ g.home ? 'vs' : '@' }} {{ g.opponent.tag }}
            </button>
          </th>
          <td>{{ fixed(g.price) }}</td>
          <td :class="tone(g.priceChange)">{{ signed(g.priceChange) }}</td>
          <td :class="{ 'text-(--muted)': g.dnp }">{{ g.dnp ? '0' : pointsText(g.score) }}</td>
          <td v-if="coach">{{ g.won === null ? '' : g.won ? 'W' : 'L' }} {{ g.teamScore ?? '–' }}–{{ g.opponentScore ?? '–' }}</td>
          <template v-else>
            <td v-for="(value, i) in cells(g)" :key="PLAYER_COLUMNS[i]!.key">{{ value }}</td>
          </template>
        </tr>
      </tbody>
    </table>
  </div>
</template>
