<script setup lang="ts">
// Another player's team, read-only, always as it was at the latest lock (changes made since stay hidden until the next
// Turn locks), with each player's points in that Turn, re-read every 60 s while games are on. Opened from the rankings; signed-in players only.
import { computed, onMounted, ref, shallowRef } from 'vue';
import type { Market, MarketFixture, TeamPlayerView, TeamView } from '@shared/userteams';
import FormAlert from '~/components/FormAlert.vue';
import TeamCrest from '~/components/home/TeamCrest.vue';
import LockedLineup from '~/components/team/LockedLineup.vue';
import PlayerCardDialog from '~/components/team/PlayerCardDialog.vue';
import { apiRequest } from '~/composables/useApi';
import { useGameMoved, useGameState } from '~/composables/useGameState';
import { useLiveReload } from '~/composables/useLiveReload';
import { formatRank, formatScore, isReadOnlyStatus, STATUS_LABEL, STATUS_TONE } from '~/utils/game';

definePageMeta({ layout: 'app', middleware: 'signed-in', key: (route) => route.fullPath });

const route = useRoute();
const teamId = Number(route.params.teamId);
const view = shallowRef<TeamView | null>(null);
const fixtures = shallowRef<Record<string, MarketFixture[]>>({});
const error = ref('');
const cardPlayer = ref<TeamPlayerView | null>(null);
const { state: game } = useGameState();

useHead({ title: () => view.value?.team.name ?? 'Team' });

onMounted(async () => {
  if (!Number.isInteger(teamId) || teamId < 1) {
    error.value = 'This team does not exist.';
    return;
  }
  try {
    view.value = await apiRequest<TeamView>(`/api/userteam-views/${teamId}`);
  } catch (err) {
    error.value = err instanceof Error ? err.message : 'This team could not be loaded.';
    return;
  }
  // The Turn and opponent under each player (the market's fixtures; the page works without them).
  apiRequest<Market>('/api/public/market')
    .then((m) => (fixtures.value = m.fixtures))
    .catch(() => undefined);
});

/** Reads the points again; a failed read keeps what is on the page. */
async function reload() {
  if (!view.value) return;
  try {
    view.value = await apiRequest<TeamView>(`/api/userteam-views/${teamId}`);
  } catch {
    // The next read comes in 60 s.
  }
}
useGameMoved(() => void reload());
useLiveReload(reload, () => view.value?.turn?.live === true || isReadOnlyStatus(game.value?.status));

const cards = computed(() => {
  const v = view.value;
  if (!v) return [];
  const turnLabel = v.turn ? `Turn ${v.turn.number}${v.turn.live ? ' live' : ''}` : 'Turn';
  return [
    { label: 'Global rank', value: v.team.globalRank === null ? '–' : formatRank(v.team.globalRank) },
    { label: 'Season total', value: formatScore(v.team.seasonScore) },
    { label: turnLabel, value: v.turnScore === null ? '–' : formatScore(v.turnScore) },
    {
      label: v.turn ? v.turn.roundName : 'Round',
      value: v.roundScore === null ? '–' : formatScore(v.roundScore),
    },
  ];
});
</script>

<template>
  <div class="mx-auto max-w-[872px] px-4 md:px-6 py-6">
    <NuxtLink to="/rankings" class="inline-flex items-center gap-1 text-sm uppercase text-(--muted) hover:text-(--text) min-h-11">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M15 6l-6 6 6 6" /></svg>Global League
    </NuxtLink>
    <FormAlert v-if="error" :message="error" />
    <p v-else-if="!view" class="text-(--muted)" role="status">Loading the team…</p>
    <template v-else>
      <div class="flex flex-wrap items-center gap-4 mb-4">
        <TeamCrest :code="view.team.favouriteTeamTag ?? ''" :url="view.team.crestUrl" />
        <div class="min-w-0 mr-auto">
          <h1 class="display font-bold text-4xl leading-none truncate">{{ view.team.name }}</h1>
          <p class="text-(--muted) mt-1">{{ view.team.ownerName }}</p>
        </div>
        <span v-if="game?.status" class="inline-block rounded-lg px-3.5 py-1.5 text-base leading-tight text-center display status-label uppercase tracking-wide" :class="[STATUS_TONE[game.status], { 'status-hop': game.status === 'TRADES_OPEN' || game.status === 'SUBS_OPEN', 'banner-live': game.status === 'GAME_LOCKED' }]"><span v-if="game.status === 'GAME_LOCKED'" class="live-dot lg pulse" aria-hidden="true"></span>{{ STATUS_LABEL[game.status] }}</span>
      </div>
      <dl class="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-4">
        <div v-for="c in cards" :key="c.label" class="slab px-3 py-2 min-w-0 flex flex-col items-center justify-center text-center">
          <dt class="text-[11px] font-bold uppercase tracking-wide text-(--muted)">{{ c.label }}</dt>
          <dd class="num text-3xl leading-tight">{{ c.value }}</dd>
        </div>
      </dl>
      <p v-if="!view.turn" class="text-(--muted)">This team has no locked lineup yet. It shows here once the next Turn locks.</p>

      <LockedLineup v-if="view.slots.length" :slots="view.slots" :captain-player-id="view.captainPlayerId" :fixtures="fixtures" :hide-price="isReadOnlyStatus(game?.status)" @open="cardPlayer = $event" />
      <PlayerCardDialog :player="cardPlayer" @close="cardPlayer = null" />
    </template>
  </div>
</template>
