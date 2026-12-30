<!--
  R16 | T1/2 on the left, TRADES OPEN | 1d 04h 13m 05s at the right end of the bar (TBC while the first time isn't confirmed; phones leave out the seconds while days are left). The countdown shows only while trades or
  substitutions are open: Live games shows only the live banner with a pulsing dot, Check results only a steady
  amber banner (no status label beside either).
  The team overview shows the status in its own card, so it hides the label here.
-->
<script setup lang="ts">
import { computed } from 'vue';
import { useCountdown } from '~/composables/useCountdown';
import type { GameState } from '~/types/api';
import { countdownUnits, isReadOnlyStatus, STATUS_LABEL, STATUS_SHORT, STATUS_TONE } from '~/utils/game';

const props = defineProps<{ state: GameState; hideStatus?: boolean }>();
const emit = defineEmits<{ expired: [] }>();

const live = computed(() => props.state.status === 'GAME_LOCKED');
const checking = computed(() => props.state.status === 'CHECK_LIVE_SCORES');
const locked = computed(() => isReadOnlyStatus(props.state.status));
const gamesOn = computed(() => (props.state.liveGames === 1 ? '1 game on' : `${props.state.liveGames ?? 0} games on`));
const confirmed = computed(() => props.state.turn?.confirmed === true && !!props.state.turn.lockAt);
const { parts, words } = useCountdown(
  () => (locked.value || !confirmed.value ? null : props.state.turn?.lockAt),
  () => emit('expired'),
);
</script>

<template>
  <div class="flex-1 flex items-stretch gap-1 text-sm display font-bold uppercase tracking-wide min-w-0 max-[359px]:[&>span]:px-1.5 [&>span]:rounded-lg [&>span]:flex [&>span]:items-center [&>span]:justify-center [&>span]:gap-1.5 [&>span]:text-center" role="group" aria-label="Game status">
    <template v-if="state.round">
      <span class="bg-(--panel-2) px-2.5 sm:px-3 py-1.5" :title="`Round ${state.round.number}`">
        <span aria-hidden="true">R{{ state.round.number }}</span><span class="sr-only">Round {{ state.round.number }}</span>
      </span>
      <span v-if="state.turn" class="bg-(--panel) px-2.5 sm:px-3 py-1.5" :title="`Turn ${state.turn.number} of ${state.round.turnCount}`">
        <span aria-hidden="true">T{{ state.turn.number }}/{{ state.round.turnCount }}</span><span class="sr-only">, Turn {{ state.turn.number }} of {{ state.round.turnCount }}</span>
      </span>
    </template>
    <span v-if="!hideStatus && !locked" class="status-label ml-auto px-2.5 sm:px-3 py-1.5 whitespace-nowrap" :class="STATUS_TONE[state.status]" data-testid="status-label">
      <span class="sm:hidden" aria-hidden="true">{{ STATUS_SHORT[state.status] }}</span><span class="sr-only sm:not-sr-only">{{ STATUS_LABEL[state.status] }}</span>
    </span>
    <span v-if="live" class="status-label ml-auto banner-live px-3 py-1.5 whitespace-nowrap" data-testid="live-banner">
      <span class="live-dot lg pulse" aria-hidden="true"></span><span class="live !text-white">Live</span>
      <span v-if="state.liveGames" class="hidden md:inline"><span class="sr-only">, </span>{{ gamesOn }}</span>
    </span>
    <span v-else-if="checking" class="status-label ml-auto banner-check px-3 py-1.5 whitespace-nowrap" data-testid="check-banner">
      <span class="dot-amber max-[359px]:hidden" aria-hidden="true"></span><span class="sr-only sm:not-sr-only">All games over, checking results</span><span class="sm:hidden" aria-hidden="true">Check results</span>
    </span>
    <template v-else-if="state.turn">
      <span v-if="!confirmed" class="bg-(--panel-2) px-2.5 sm:px-3 py-1.5" :class="{ 'ml-auto': hideStatus }" title="Lock time to be confirmed">
        <span aria-hidden="true">TBC</span><span class="sr-only">Lock time to be confirmed</span>
      </span>
      <span v-else class="bg-(--panel-2) px-2.5 sm:px-3 py-1.5 num !font-extrabold not-italic tabular-nums whitespace-nowrap normal-case" :class="{ 'ml-auto': hideStatus }" role="timer" :aria-label="`Locks in ${words}`">
        <span v-if="parts" aria-hidden="true"><span v-for="(u, i) in countdownUnits(parts)" :key="u.letter" :class="{ 'max-sm:hidden': u.letter === 's' && parts.days > 0 }">{{ i ? ' ' : '' }}{{ u.value }}{{ u.letter }}</span></span>
      </span>
    </template>
  </div>
</template>
