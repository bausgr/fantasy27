<!--
  A white medical cross on a square, only for a player who isn't Ready: red when out, amber when doubtful. Its tooltip shows the
  status with its bar and the injury report's comment: on hover, on keyboard focus of the player's button (or of anything in the nearest [data-tip-host]) and on
  tap; Esc, a tap elsewhere or scrolling closes it. The badge can sit inside a button, so it is never a button itself: a mouse
  click goes through to the player. Screen readers get the status from the badge.
-->
<script setup lang="ts">
import { computed } from 'vue';
import AvailabilityBar from '~/components/AvailabilityBar.vue';
import { useBadgeTip } from '~/composables/useBadgeTip';

const props = defineProps<{ status: string; label: string; /** The injury report's comment. */ note?: string }>();
const COLOR: Record<string, string> = {
  EXPECTED: 'bg-[#c2e57f]',
  GAME_TIME: 'bg-[#f2d16b]',
  QUESTIONABLE: 'bg-[#ffb347]',
  UNCERTAIN: 'bg-[#ffb347]',
  DOUBTFUL: 'bg-[#ff9466]',
  OUT: 'bg-[#e5484d]',
};
const color = computed(() => COLOR[props.status] ?? COLOR.OUT);

const { badge, tip, openBy, at, open, closeSoon, onEnter, onDown, onClick } = useBadgeTip();
</script>

<template>
  <!-- ::after makes the target 24 px. -->
  <span
    ref="badge"
    class="relative w-4 h-4 rounded-sm grid place-items-center text-white cursor-help after:absolute after:-inset-1"
    :class="color"
    data-testid="injury-badge"
    @pointerenter="onEnter"
    @pointerleave="closeSoon"
    @pointerdown="onDown"
    @click="onClick"
  >
    <svg width="10" height="10" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M9 3h6v6h6v6h-6v6H9v-6H3V9h6z" /></svg>
    <span class="sr-only">Availability: {{ label }}<template v-if="note">. {{ note }}</template></span>
    <Teleport v-if="openBy" to="body">
      <span
        ref="tip"
        role="tooltip"
        class="badge-tip fixed z-40 block rounded-lg border border-(--line) bg-(--panel-2) px-3 py-2 max-w-[min(17rem,calc(100vw-1rem))] w-max text-left normal-case tracking-normal font-normal text-(--text) shadow-lg shadow-black/50"
        :class="{ below: at.below }"
        :style="{ left: `${at.left}px`, top: `${at.top}px` }"
        @pointerenter="open('hover')"
        @pointerleave="closeSoon"
        @click.stop
      >
        <span class="block text-[11px] leading-4 font-bold uppercase tracking-wide text-(--muted)" aria-hidden="true">Availability</span>
        <AvailabilityBar :status="status" :label="label" />
        <span v-if="note" class="block mt-1 text-xs leading-snug break-words">{{ note }}</span>
        <span class="badge-tip-arrow" :style="{ left: `${at.arrow}px` }" aria-hidden="true"></span>
      </span>
    </Teleport>
  </span>
</template>
