<!-- The team overview's top card: name and crest, the latest Round's rank and points, the game status and the way to the roster. -->
<script setup lang="ts">
import { computed } from 'vue';
import type { TeamOverview } from '@shared/userteams';
import TeamCrest from '~/components/home/TeamCrest.vue';
import RankChange from '~/components/team/RankChange.vue';
import { useCountdown } from '~/composables/useCountdown';
import type { GameState } from '~/types/api';
import { formatRank, formatScore, isReadOnlyStatus, STATUS_LABEL, STATUS_TONE } from '~/utils/game';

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
    <div class="flex items-center gap-3 px-4 sm:px-6 pt-4">
      <TeamCrest :code="team.favouriteTeamTag ?? ''" :url="team.crestUrl" size="w-11 h-11" />
      <h1 id="overview-title" class="display font-bold text-3xl sm:text-4xl leading-none min-w-0 flex-1 break-words">{{ team.name }}</h1>
      <button type="button" class="w-11 h-11 shrink-0 grid place-items-center text-(--muted) hover:text-(--orange) cursor-pointer" aria-haspopup="dialog" aria-label="Edit team: name, delete" @click="emit('edit')">
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16zM13 7l4 4" /></svg>
      </button>
    </div>

    <dl v-if="team.saved" class="grid grid-cols-3 px-2 sm:px-4 py-2 divide-x divide-(--line)">
      <div class="px-2 py-3 text-center min-w-0">
        <dt class="text-xs font-bold uppercase tracking-wide text-(--muted)">Rank{{ roundTag }}</dt>
        <dd class="num text-3xl sm:text-4xl leading-tight">
          <template v-if="overview.round?.rank != null">{{ formatRank(overview.round.rank) }}</template>
          <template v-else><span aria-hidden="true">–</span><span class="sr-only">{{ overview.round?.live ? 'after this Turn' : 'none yet' }}</span></template>
          <RankChange class="justify-center" :rank="overview.round?.rank ?? null" :before="overview.round?.rankBefore" />
        </dd>
      </div>
      <div class="px-2 py-3 text-center min-w-0">
        <dt class="text-xs font-bold uppercase tracking-wide text-(--muted)">FPT{{ roundTag }}<span v-if="soFar" class="normal-case tracking-normal font-semibold"> so far</span></dt>
        <dd class="num text-3xl sm:text-4xl leading-tight text-(--orange)">
          <template v-if="overview.round">{{ formatScore(overview.round.points) }}</template>
          <template v-else><span aria-hidden="true">–</span><span class="sr-only">none yet</span></template>
        </dd>
      </div>
      <div class="px-2 py-3 text-center min-w-0">
        <dt class="text-xs font-bold uppercase tracking-wide text-(--muted)">FPT total</dt>
        <dd class="num text-3xl sm:text-4xl leading-tight">{{ formatScore(overview.seasonScore) }}</dd>
      </div>
    </dl>
    <div v-else class="px-4 sm:px-6 py-5">
      <p class="display font-bold text-2xl">Pick your players</p>
      <p class="text-(--muted) mt-1">Choose 10 players and a coach, then save. Your points and ranks appear here after the first games.</p>
    </div>

    <div v-if="game?.status" class="grid grid-cols-[1fr_auto_1fr] items-center gap-1 px-4 sm:px-6 py-3 border-t border-(--line) display font-bold uppercase tracking-wide text-sm" role="group" aria-label="Game status">
      <span class="flex gap-1">
        <span v-if="game.round" class="rounded-lg bg-(--panel-2) px-2 sm:px-3 py-1.5"><span aria-hidden="true">R{{ game.round.number }}</span><span class="sr-only">Round {{ game.round.number }}</span></span>
        <span v-if="game.round && turn" class="rounded-lg bg-(--panel) px-2 sm:px-3 py-1.5"><span aria-hidden="true">T{{ turn.number }}/{{ game.round.turnCount }}</span><span class="sr-only">, Turn {{ turn.number }} of {{ game.round.turnCount }}</span></span>
      </span>
      <span class="status-label rounded-lg px-3 py-1.5 whitespace-nowrap" :class="[STATUS_TONE[game.status], { 'banner-live': game.status === 'GAME_LOCKED' }]"><span v-if="game.status === 'GAME_LOCKED'" class="live-dot lg pulse" aria-hidden="true"></span>{{ STATUS_LABEL[game.status] }}</span>
      <span v-if="parts" class="text-right" role="timer" :aria-label="`Locks in ${words}`"><span class="num text-lg tabular-nums">{{ timeLeft }}</span></span>
    </div>

    <div class="px-4 sm:px-6 pb-5" :class="{ 'pt-5': !game?.status }">
      <NuxtLink :to="`/team/${team.id}/roster`" class="btn btn-orange rounded-md w-full !min-h-14 !text-2xl">{{ readOnly && team.saved ? 'View team' : 'Manage team' }}</NuxtLink>
    </div>
  </div>
</template>
