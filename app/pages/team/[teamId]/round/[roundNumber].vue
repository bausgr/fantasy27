<script setup lang="ts">
// The own team in one completed Round, read-only: its points, rank, trades and credits change, and the lineup at
// the Round's last lock with every player's points. Opened from the Round box, which is here too.
import { computed, onMounted, ref, shallowRef } from 'vue';
import type { TeamPlayerView, TeamRound } from '@shared/userteams';
import FormAlert from '~/components/FormAlert.vue';
import LockedLineup from '~/components/team/LockedLineup.vue';
import PlayerCardDialog from '~/components/team/PlayerCardDialog.vue';
import RoundBox from '~/components/team/RoundBox.vue';
import { apiRequest } from '~/composables/useApi';
import { useGameMoved } from '~/composables/useGameState';
import { formatScore, ordinal } from '~/utils/game';
import { signed } from '~/utils/team';

definePageMeta({ layout: 'app', middleware: 'signed-in', key: (route) => route.fullPath });

const route = useRoute();
const teamId = Number(route.params.teamId);
const roundNumber = Number(route.params.roundNumber);
const view = shallowRef<TeamRound | null>(null);
const error = ref('');
const cardPlayer = ref<TeamPlayerView | null>(null);

useHead({ title: () => (view.value ? `${view.value.team.name}, ${view.value.round.name}` : 'Round') });

async function load() {
  if (![teamId, roundNumber].every((n) => Number.isInteger(n) && n > 0)) {
    error.value = 'This Round does not exist.';
    return;
  }
  try {
    view.value = await apiRequest<TeamRound>(`/api/userteams/${teamId}/rounds/${roundNumber}`);
    error.value = '';
  } catch (err) {
    // A failed re-read keeps the Round on the page.
    if (!view.value) error.value = err instanceof Error ? err.message : 'This Round could not be loaded.';
  }
}
onMounted(load);
// The Round itself never changes, but the menu does when the next one is completed.
useGameMoved(() => void load());

const cards = computed(() => {
  const v = view.value;
  if (!v) return [];
  const change = v.creditsChange ?? 0;
  return [
    { label: 'FPT', value: formatScore(v.points) },
    { label: 'Rank', value: v.rank === null ? '–' : ordinal(v.rank) },
    { label: 'Trades', value: String(v.tradesUsed) },
    { label: 'Credits', value: signed(v.creditsChange), tone: change > 0 ? 'text-(--good)' : change < 0 ? 'text-(--bad)' : '' },
  ];
});
</script>

<template>
  <div class="mx-auto max-w-[872px] px-4 md:px-6 pt-2 pb-6">
    <NuxtLink :to="`/team/${route.params.teamId}/roster`" class="inline-flex items-center gap-1 text-sm uppercase text-(--muted) hover:text-(--text) min-h-11">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M15 6l-6 6 6 6" /></svg>Back
    </NuxtLink>
    <FormAlert v-if="error" :message="error" />
    <p v-else-if="!view" class="text-(--muted)" role="status">Loading the Round…</p>
    <template v-else>
      <h1 class="display font-bold text-4xl leading-none mb-4">{{ view.team.name }}<span class="text-(--muted)"> · {{ view.round.name }}</span></h1>
      <dl class="grid grid-cols-3 sm:flex sm:justify-between gap-3 mb-4">
        <RoundBox class="sm:w-[4.25rem]" :team-id="view.team.id" :shown="view.round.number" :current="view.currentRound" :rounds="view.playedRounds" />
        <div v-for="c in cards" :key="c.label" class="slab rounded-[10px] px-3 py-2 min-w-0 sm:min-w-[6.5rem]">
          <dt class="h-4 leading-4 text-[11px] font-bold uppercase tracking-wide text-(--muted)">{{ c.label }}</dt>
          <dd class="num !not-italic !font-normal text-xl leading-tight" :class="c.tone">{{ c.value }}</dd>
        </div>
      </dl>
      <LockedLineup :slots="view.slots" :captain-player-id="view.captainPlayerId" past @open="cardPlayer = $event" />
      <PlayerCardDialog :player="cardPlayer" @close="cardPlayer = null" />
    </template>
  </div>
</template>
