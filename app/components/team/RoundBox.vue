<!--
  The Round box, first in a team page's row of boxes (inside its <dl>): the Round on the page, and a menu with the team's
  completed Rounds. Each is a link to that Round's page. Nothing completed yet: a plain box. `bare`: part of a box it
  shares with others, so without a background and border of its own.
-->
<script setup lang="ts">
import { onBeforeUnmount, ref, useId, useTemplateRef, watch } from 'vue';
import type { PlayedRound } from '@shared/userteams';
import { formatScore, ordinal } from '~/utils/game';

const { teamId, shown, current = null, rounds, bare = false } = defineProps<{
  teamId: number;
  /** The Round on the page. */
  shown: number | null;
  /** The Round the game is in: a link back to the team, on a past Round's page only. */
  current?: number | null;
  /** The team's completed Rounds, newest first. */
  rounds: readonly PlayedRound[];
  bare?: boolean;
}>();

const id = useId();
const open = ref(false);
const root = useTemplateRef<HTMLElement>('root');
const button = useTemplateRef<HTMLButtonElement>('button');

function onPointer(e: Event) {
  if (!root.value?.contains(e.target as Node)) open.value = false;
}
/** Tabbing out closes it; a click outside is onPointer's (Safari gives no relatedTarget). */
function onFocusOut(e: FocusEvent) {
  if (e.relatedTarget && !root.value?.contains(e.relatedTarget as Node)) open.value = false;
}
function onEscape() {
  if (!open.value) return;
  open.value = false;
  button.value?.focus();
}
watch(open, (isOpen) => {
  if (isOpen) document.addEventListener('pointerdown', onPointer);
  else document.removeEventListener('pointerdown', onPointer);
});
onBeforeUnmount(() => document.removeEventListener('pointerdown', onPointer));
</script>

<template>
  <div
    ref="root"
    class="relative px-2 py-2 min-w-0 text-center"
    :class="bare ? { 'rounded-l-[9px] hover:bg-(--raise)': rounds.length } : ['slab rounded-[10px]', { 'hover:border-(--orange)': rounds.length }]"
    data-testid="round-box"
    @focusout="onFocusOut"
    @keydown.esc="onEscape"
  >
    <dt class="h-4 leading-4 text-[11px] font-bold uppercase tracking-wide text-(--muted)">Round</dt>
    <dd class="num !not-italic !font-normal text-xl leading-tight">
      <!-- The button's ::after covers the box, so all of it can be clicked. -->
      <button
        v-if="rounds.length"
        ref="button"
        type="button"
        class="inline-flex items-center gap-1.5 cursor-pointer after:absolute after:inset-0 after:rounded-[10px]"
        :aria-expanded="open"
        :aria-controls="open ? `${id}-rounds` : undefined"
        @click="open = !open"
      >
        {{ shown ?? '–' }}<span class="sr-only">: previous Rounds</span>
        <svg class="text-(--muted) transition-transform" :class="{ 'rotate-180': open }" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg>
      </button>
      <template v-else>{{ shown ?? '–' }}</template>
    </dd>
    <dd v-if="open" :id="`${id}-rounds`" class="absolute z-30 left-0 top-full mt-1 w-64 text-left">
      <ul aria-label="Rounds" class="max-h-80 overflow-y-auto rounded-[10px] bg-(--panel) border border-(--line) shadow-xl shadow-black/50">
        <li v-if="current && current !== shown" class="border-b border-(--line)">
          <NuxtLink :to="`/team/${teamId}/roster`" class="flex items-center gap-3 px-3 min-h-11 hover:bg-(--raise)">
            <span class="display font-bold">Round {{ current }}</span><span class="ml-auto text-sm text-(--muted)">Now</span>
          </NuxtLink>
        </li>
        <li v-for="r in rounds" :key="r.number">
          <NuxtLink
            :to="`/team/${teamId}/round/${r.number}`"
            class="flex items-center gap-3 px-3 min-h-11 hover:bg-(--raise)"
            :class="{ 'bg-(--panel-2)': r.number === shown }"
            :aria-current="r.number === shown ? 'page' : undefined"
            @click="open = false"
          >
            <span class="display font-bold" :class="{ 'text-(--orange)': r.number === shown }">Round {{ r.number }}</span>
            <span class="ml-auto num">{{ formatScore(r.points) }}<span class="text-xs text-(--muted)"> FPT</span></span>
            <span class="w-11 text-right text-sm text-(--muted)">{{ r.rank === null ? '–' : ordinal(r.rank) }}</span>
          </NuxtLink>
        </li>
      </ul>
    </dd>
  </div>
</template>
