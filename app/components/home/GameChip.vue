<!-- One game as a scorebug: home crest and name, the score (Final, or Live with the score so far) or the tip-off (TBC until confirmed), away side.
     Club names are the short ones while the row itself is narrow (phones, two Turns side by side). -->
<script setup lang="ts">
import { computed } from 'vue';
import TeamCrest from './TeamCrest.vue';
import type { PublicGame } from '~/types/api';
import { formatDay, formatTime } from '~/utils/game';

const props = defineProps<{ game: PublicGame }>();
const final = computed(() => props.game.played && props.game.homeScore !== null && props.game.awayScore !== null);
const live = computed(() => !final.value && props.game.live === true && props.game.homeScore !== null && props.game.awayScore !== null);
const homeWon = computed(() => (final.value ? props.game.homeScore! > props.game.awayScore! : null));
const label = computed(() => {
  const g = props.game;
  if (final.value) return `${g.home.name} ${g.homeScore}, ${g.away.name} ${g.awayScore}, final`;
  if (live.value) return `${g.home.name} ${g.homeScore}, ${g.away.name} ${g.awayScore}, live`;
  if (!g.tipOffAt || !g.confirmed) return `${g.home.name} against ${g.away.name}, time to be confirmed`;
  return `${g.home.name} against ${g.away.name}, ${formatDay(g.tipOffAt)} at ${formatTime(g.tipOffAt)}`;
});
</script>

<template>
  <li class="@container bg-(--panel) border-l-4 px-3 py-2" :class="final ? 'border-(--line)' : 'border-(--orange)'" :aria-label="label">
    <div class="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-3">
      <span class="flex items-center gap-3 min-w-0" aria-hidden="true">
        <TeamCrest :code="game.home.tag" :url="game.home.crestUrl" />
        <span class="display font-bold text-lg leading-tight truncate" :class="{ 'text-(--muted)': homeWon === false }">
          <span class="@xl:hidden">{{ game.home.shortName }}</span><span class="hidden @xl:inline">{{ game.home.name }}</span>
        </span>
      </span>
      <span class="text-center min-w-20 bg-(--ink) rounded-md px-2 py-1" aria-hidden="true">
        <template v-if="final || live">
          <span class="num text-2xl">{{ game.homeScore }}<span class="text-(--muted) mx-1">-</span>{{ game.awayScore }}</span>
          <span v-if="final" class="block text-[11px] text-(--muted)">Final</span>
          <span v-else class="live !flex justify-center text-[11px]"><span class="live-dot pulse"></span>Live</span>
        </template>
        <template v-else-if="game.tipOffAt && game.confirmed">
          <span class="num text-2xl">{{ formatTime(game.tipOffAt) }}</span>
          <span class="block text-[11px] text-(--muted)">{{ formatDay(game.tipOffAt, { weekday: 'short', day: 'numeric' }) }}</span>
        </template>
        <template v-else>
          <span class="num text-2xl">TBC</span>
          <span v-if="game.tipOffAt" class="block text-[11px] text-(--muted)">{{ formatDay(game.tipOffAt, { weekday: 'short', day: 'numeric' }) }}</span>
        </template>
      </span>
      <span class="flex items-center gap-3 min-w-0 flex-row-reverse text-right" aria-hidden="true">
        <TeamCrest :code="game.away.tag" :url="game.away.crestUrl" />
        <span class="display font-bold text-lg leading-tight truncate" :class="{ 'text-(--muted)': homeWon === true }">
          <span class="@xl:hidden">{{ game.away.shortName }}</span><span class="hidden @xl:inline">{{ game.away.name }}</span>
        </span>
      </span>
    </div>
  </li>
</template>
