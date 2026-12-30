<!-- One game of the player's season: the result and how his fantasy points add up, so far while the game is on. Arrows step through the Rounds. -->
<script setup lang="ts">
import { computed, nextTick, ref } from 'vue';
import type { CardGame, CardStats } from '@shared/userteams';
import TeamCrest from '~/components/home/TeamCrest.vue';
import { minutesText, shortPoints } from '~/utils/team';

/** `games` newest first; the model is the shown game's code. */
const props = defineProps<{ games: CardGame[]; coach: boolean }>();
const gameCode = defineModel<string>({ required: true });

const index = computed(() => Math.max(0, props.games.findIndex((g) => g.gameCode === gameCode.value)));
const game = computed(() => props.games[index.value]!);
const older = computed(() => props.games[index.value + 1]);
const newer = computed(() => props.games[index.value - 1]);
const olderButton = ref<HTMLButtonElement | null>(null);
const newerButton = ref<HTMLButtonElement | null>(null);
/** At the first or last game the pressed arrow goes away: the focus moves to the other one instead of getting lost. */
async function step(to: CardGame) {
  gameCode.value = to.gameCode;
  await nextTick();
  if (!olderButton.value) newerButton.value?.focus();
  else if (!newerButton.value) olderButton.value.focus();
}
const sides = computed(() => {
  const g = game.value;
  const own = { team: g.team, score: g.teamScore, won: g.won === true };
  const other = { team: g.opponent, score: g.opponentScore, won: g.won === false };
  return g.home ? { home: own, away: other } : { home: other, away: own };
});

const ACTIONS: { key: keyof CardStats; label: string; sign: 1 | -1 }[] = [
  { key: 'points', label: 'Points', sign: 1 },
  { key: 'rebounds', label: 'Rebounds', sign: 1 },
  { key: 'assists', label: 'Assists', sign: 1 },
  { key: 'steals', label: 'Steals', sign: 1 },
  { key: 'blocks', label: 'Blocks', sign: 1 },
  { key: 'foulsDrawn', label: 'Fouls drawn', sign: 1 },
  { key: 'turnovers', label: 'Turnovers', sign: -1 },
  { key: 'blocksAgainst', label: 'Shots blocked by opponents', sign: -1 },
  { key: 'foulsCommitted', label: 'Fouls committed', sign: -1 },
  { key: 'missedShots', label: 'Missed shots', sign: -1 },
  { key: 'missedFreeThrows', label: 'Missed free throws', sign: -1 },
];
/** Only what he has done: no rows with 0. */
const shownActions = computed(() => ACTIONS.filter((a) => game.value.stats?.[a.key] !== 0));
/** The extra points for his club's win (or lead), on top of his actions. */
const bonus = computed(() => (game.value.won ? game.value.score - (game.value.pir ?? 0) : 0));
const worth = (n: number, sign: 1 | -1) => (n === 0 ? '0' : sign === 1 ? String(n) : `−${n}`);
const coachText = computed(() => {
  const g = game.value;
  if (g.playing && g.teamScore !== null && g.opponentScore !== null) {
    const margin = g.teamScore - g.opponentScore;
    const now = margin === 0 ? 'Level' : `${margin > 0 ? 'Leading' : 'Trailing'} by ${Math.abs(margin)}`;
    return `${now} now. A head coach scores on his club's result.`;
  }
  if (g.won === null || g.teamScore === null || g.opponentScore === null) return 'No result for this game.';
  return `${g.won ? 'Win' : 'Loss'} by ${Math.abs(g.teamScore - g.opponentScore)}. A head coach scores on his club's result.`;
});
</script>

<template>
  <div class="grid gap-4">
    <div class="grid grid-cols-[1fr_auto_1fr] items-center gap-2">
      <button v-if="older" ref="olderButton" type="button" class="btn btn-ghost justify-self-start !px-3" :aria-label="`Previous game: Round ${older.round}`" @click="step(older)"><span aria-hidden="true">←</span> R{{ older.round }}</button>
      <h3 class="col-start-2 display font-bold text-xl" aria-live="polite">Round {{ game.round }}<template v-if="game.turn"> · Turn {{ game.turn }}</template></h3>
      <button v-if="newer" ref="newerButton" type="button" class="btn btn-ghost justify-self-end !px-3" :aria-label="`Next game: Round ${newer.round}`" @click="step(newer)">R{{ newer.round }} <span aria-hidden="true">→</span></button>
    </div>
    <p v-if="game.playing !== undefined" class="flex flex-wrap items-center justify-center gap-x-3 text-sm text-(--muted)">
      <template v-if="game.playing"><span class="live"><span class="live-dot pulse" aria-hidden="true"></span>Live</span>{{ coach ? '' : `${minutesText(game.seconds)} minutes played` }}</template>
      <template v-else>Game over. The final stats follow in about half an hour.</template>
    </p>
    <div class="slab p-3 sm:p-4 grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2 sm:gap-3">
      <span class="flex max-[359px]:flex-col max-[359px]:items-start items-center gap-2 min-w-0"><span class="pc-crest"><TeamCrest :code="sides.home.team.tag" :url="sides.home.team.crestUrl" size="w-7 h-7" /></span><span class="display font-bold text-[15px] sm:text-lg leading-tight min-w-0 max-w-full break-words">{{ sides.home.team.shortName }}</span></span>
      <span class="num text-2xl sm:text-3xl whitespace-nowrap"><span :class="{ 'text-(--orange)': sides.home.won }">{{ sides.home.score ?? '–' }}</span> – <span :class="{ 'text-(--orange)': sides.away.won }">{{ sides.away.score ?? '–' }}</span></span>
      <span class="flex max-[359px]:flex-col-reverse max-[359px]:items-end items-center justify-end gap-2 min-w-0 text-right"><span class="display font-bold text-[15px] sm:text-lg leading-tight min-w-0 max-w-full break-words">{{ sides.away.team.shortName }}</span><span class="pc-crest"><TeamCrest :code="sides.away.team.tag" :url="sides.away.team.crestUrl" size="w-7 h-7" /></span></span>
    </div>
    <div class="slab p-4">
      <div class="flex items-center justify-between gap-3 mb-2">
        <h4 class="display font-bold text-2xl">Fantasy points<template v-if="game.playing"> so far</template></h4>
        <span class="num text-4xl text-(--orange)" data-testid="game-score">{{ game.dnp ? '0' : shortPoints(game.score) }}</span>
      </div>
      <p v-if="game.dnp" class="text-(--muted)">Did not play in this game.</p>
      <p v-else-if="coach" class="text-(--muted)">{{ coachText }}</p>
      <p v-else-if="game.playing && !game.stats" class="text-(--muted)">He hasn't come on yet.</p>
      <p v-else-if="game.stats && shownActions.length === 0" class="text-(--muted)">Nothing that counts for points{{ game.playing ? ' yet' : '' }}.</p>
      <table v-else-if="game.stats" class="w-full text-[15px]">
        <caption class="sr-only">How his fantasy points add up</caption>
        <thead>
          <tr class="text-xs uppercase text-(--muted)">
            <th scope="col" class="text-left font-semibold pb-1">Action</th>
            <th scope="col" class="text-right font-semibold pb-1 w-20">Number</th>
            <th scope="col" class="text-right font-semibold pb-1 w-20">FPT</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="a in shownActions" :key="a.key" class="border-t border-(--line)">
            <th scope="row" class="py-2 text-left text-[13px] uppercase font-medium">{{ a.label }}</th>
            <td class="text-right">{{ game.stats[a.key] }}</td>
            <td class="text-right font-semibold">{{ worth(game.stats[a.key], a.sign) }}</td>
          </tr>
          <tr v-if="bonus" class="border-t border-(--line)">
            <th scope="row" class="py-2 text-left text-[13px] uppercase font-medium">{{ game.playing ? 'Leading bonus (10%)' : 'Win bonus (10%)' }}</th>
            <td />
            <td class="text-right font-semibold">+{{ shortPoints(bonus) }}</td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</template>
