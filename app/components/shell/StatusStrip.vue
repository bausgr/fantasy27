<!-- R16 | T1/2 | TRADES OPEN | 28:13:05 (LIVE while locked, TBC while the first time isn't confirmed). -->
<script setup lang="ts">
import { computed } from 'vue';
import { useCountdown } from '~/composables/useCountdown';
import type { GameState } from '~/types/api';
import { STATUS_LABEL, STATUS_SHORT, STATUS_TONE } from '~/utils/game';

const props = defineProps<{ state: GameState }>();
const emit = defineEmits<{ expired: [] }>();

const locked = computed(() => props.state.status === 'GAME_LOCKED');
const confirmed = computed(() => props.state.turn?.confirmed === true && !!props.state.turn.lockAt);
const { text, words } = useCountdown(
  () => (locked.value || !confirmed.value ? null : props.state.turn?.lockAt),
  () => emit('expired'),
);
</script>

<template>
  <div class="flex items-stretch text-sm display font-bold uppercase tracking-wide min-w-0" role="group" aria-label="Game status">
    <template v-if="state.round">
      <span class="bg-(--panel-2) px-2.5 sm:px-3 py-1.5" :title="`Round ${state.round.number}`">
        <span aria-hidden="true">R{{ state.round.number }}</span><span class="sr-only">Round {{ state.round.number }}</span>
      </span>
      <span v-if="state.turn" class="bg-(--panel) px-2.5 sm:px-3 py-1.5" :title="`Turn ${state.turn.number} of ${state.round.turnCount}`">
        <span aria-hidden="true">T{{ state.turn.number }}/{{ state.round.turnCount }}</span><span class="sr-only">, Turn {{ state.turn.number }} of {{ state.round.turnCount }}</span>
      </span>
    </template>
    <span class="px-2.5 sm:px-3 py-1.5 whitespace-nowrap" :class="STATUS_TONE[state.status]" data-testid="status-label">
      <span class="sm:hidden" aria-hidden="true">{{ STATUS_SHORT[state.status] }}</span><span class="sr-only sm:not-sr-only">{{ STATUS_LABEL[state.status] }}</span>
    </span>
    <span v-if="locked" class="bg-(--panel-2) px-3 py-1.5 tag live"><span class="live-dot" aria-hidden="true"></span>Live</span>
    <template v-else-if="state.turn">
      <span v-if="!confirmed" class="bg-(--panel-2) px-2.5 sm:px-3 py-1.5 tag" title="Lock time to be confirmed">
        <span aria-hidden="true">TBC</span><span class="sr-only">Lock time to be confirmed</span>
      </span>
      <span v-else class="bg-(--panel-2) px-2.5 sm:px-3 py-1.5 tag num !font-extrabold not-italic tabular-nums" role="timer" :aria-label="`Locks in ${words}`">
        <span aria-hidden="true">{{ text }}</span>
      </span>
    </template>
  </div>
</template>
