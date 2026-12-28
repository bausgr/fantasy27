<!-- The team overview's top card: name and crest, the latest Round's rank and points, the game status and the way to the roster. -->
<script setup lang="ts">
import { computed } from 'vue';
import type { TeamOverview } from '@shared/userteams';
import TeamCrest from '~/components/home/TeamCrest.vue';
import { useCountdown } from '~/composables/useCountdown';
import type { GameState } from '~/types/api';
import { formatRank, formatScore, isReadOnlyStatus, STATUS_LABEL, STATUS_TEXT } from '~/utils/game';

const props = defineProps<{ overview: TeamOverview; game: GameState | null }>();
const emit = defineEmits<{ edit: []; expired: [] }>();

const team = computed(() => props.overview.team);
const readOnly = computed(() => isReadOnlyStatus(props.game?.status));
/** The Round in the labels: the one the points are from, else the current one ("R20"). */
const roundTag = computed(() => {
  const number = props.overview.round?.number ?? props.game?.round?.number;
  return number === undefined ? '' : ` R${number}`;
});
const soFar = computed(() => props.overview.round !== null && !props.overview.round.final);

const turn = computed(() => props.game?.turn ?? null);
const { parts, text, words } = useCountdown(
  () => (!readOnly.value && turn.value?.confirmed ? turn.value.lockAt : null),
  () => emit('expired'),
);
/** Whole days while the lock is far off, then the clock. */
const timeLeft = computed(() => (parts.value && parts.value.days >= 2 ? `${parts.value.days} days` : text.value));
</script>

<template>
  <div class="rounded-md bg-(--ink)/90 border border-(--line)">
    <div class="flex items-center gap-3 px-4 sm:px-5 pt-3">
      <TeamCrest :code="team.favouriteTeamTag ?? ''" :url="team.crestUrl" size="w-9 h-9" />
      <h1 id="overview-title" class="display font-bold text-2xl sm:text-3xl leading-none min-w-0 flex-1 break-words">{{ team.name }}</h1>
      <button type="button" class="w-11 h-11 shrink-0 grid place-items-center text-(--muted) hover:text-(--orange) cursor-pointer" aria-haspopup="dialog" aria-label="Edit team: name, delete" @click="emit('edit')">
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16zM13 7l4 4" /></svg>
      </button>
    </div>

    <dl v-if="team.saved" class="grid grid-cols-3 px-2 sm:px-3 py-1">
      <div class="px-2 py-2 text-center min-w-0">
        <dt class="text-xs font-bold uppercase tracking-wide text-(--muted)">Rank{{ roundTag }}</dt>
        <dd class="num text-2xl leading-tight">
          <template v-if="overview.round?.rank != null">{{ formatRank(overview.round.rank) }}</template>
          <template v-else><span aria-hidden="true">–</span><span class="sr-only">{{ overview.round?.live ? 'after this Turn' : 'none yet' }}</span></template>
        </dd>
      </div>
      <div class="px-2 py-2 text-center min-w-0">
        <dt class="text-xs font-bold uppercase tracking-wide text-(--muted)">FPT{{ roundTag }}<span v-if="soFar" class="normal-case tracking-normal font-semibold"> so far</span></dt>
        <dd class="num text-2xl leading-tight text-(--orange)">
          <template v-if="overview.round">{{ formatScore(overview.round.points) }}</template>
          <template v-else><span aria-hidden="true">–</span><span class="sr-only">none yet</span></template>
        </dd>
      </div>
      <div class="px-2 py-2 text-center min-w-0">
        <dt class="text-xs font-bold uppercase tracking-wide text-(--muted)">FPT total</dt>
        <dd class="num text-2xl leading-tight">{{ formatScore(overview.seasonScore) }}</dd>
      </div>
    </dl>
    <div v-else class="px-4 sm:px-5 py-4">
      <p class="display font-bold text-xl">Pick your players</p>
      <p class="text-(--muted) mt-1">Choose 10 players and a coach, then save. Your points and ranks appear here after the first games.</p>
    </div>

    <!-- One bar: Round, Turn, status and the time left. -->
    <div v-if="game?.status" class="mx-4 sm:mx-5 mb-3 rounded-lg bg-(--panel-2) px-3 py-1.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 display font-bold uppercase tracking-wide text-sm" role="group" aria-label="Game status">
      <span v-if="game.round"><span aria-hidden="true">R{{ game.round.number }}</span><span class="sr-only">Round {{ game.round.number }}</span></span>
      <span v-if="game.round && turn"><span aria-hidden="true">T{{ turn.number }}/{{ game.round.turnCount }}</span><span class="sr-only">, Turn {{ turn.number }} of {{ game.round.turnCount }}</span></span>
      <span class="inline-flex items-center gap-2 whitespace-nowrap" :class="STATUS_TEXT[game.status]"><span v-if="game.status === 'GAME_LOCKED'" class="live-dot lg pulse" aria-hidden="true"></span>{{ STATUS_LABEL[game.status] }}</span>
      <span v-if="parts" role="timer" :aria-label="`Locks in ${words}`"><span class="num tabular-nums">{{ timeLeft }}</span></span>
    </div>

    <div class="px-4 sm:px-5 pb-4" :class="{ 'pt-4': !game?.status }">
      <NuxtLink :to="`/team/${team.id}/roster`" class="btn btn-orange rounded-md w-full !min-h-11 !text-lg">{{ readOnly && team.saved ? 'View team' : 'Manage team' }}</NuxtLink>
    </div>
  </div>
</template>
