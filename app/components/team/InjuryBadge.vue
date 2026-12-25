<!--
  A white medical cross on a square, only for a player who isn't Ready: red when out, amber when doubtful. Its tooltip shows the
  status with its bar and the injury report's comment: on hover, on keyboard focus of the player's button (or of anything in the nearest [data-tip-host]) and on
  tap; Esc, a tap elsewhere or scrolling closes it. The badge can sit inside a button, so it is never a button itself: a mouse
  click goes through to the player. Screen readers get the status from the badge.
-->
<script lang="ts">
/** Closes the tooltip that is open now, of any badge: one at a time. */
let closeOpen: (() => void) | null = null;
</script>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref } from 'vue';
import AvailabilityBar from '~/components/AvailabilityBar.vue';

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

const EDGE = 8;
const GAP = 8;
/** Time to move the pointer from the badge onto the tooltip. */
const CLOSE_MS = 120;
const badge = ref<HTMLElement | null>(null);
const tip = ref<HTMLElement | null>(null);
const openBy = ref<'hover' | 'focus' | 'tap' | null>(null);
/** Fixed to the window, so the list's own scroll box never cuts it off. */
const at = reactive({ left: 0, top: 0, arrow: 0, below: false });
let closeTimer: ReturnType<typeof setTimeout> | undefined;
let host: HTMLElement | null = null;
let touch = false;

function place() {
  if (!badge.value || !tip.value) return;
  const box = badge.value.getBoundingClientRect();
  const { offsetWidth: width, offsetHeight: height } = tip.value;
  const middle = box.left + box.width / 2;
  at.left = Math.max(EDGE, Math.min(window.innerWidth - width - EDGE, middle - width / 2));
  at.arrow = middle - at.left;
  at.below = box.top < height + GAP + EDGE;
  at.top = at.below ? box.bottom + GAP : box.top - height - GAP;
}
async function open(by: 'hover' | 'focus' | 'tap') {
  clearTimeout(closeTimer);
  if (openBy.value) {
    // Already open by keyboard focus: a tap keeps it open.
    if (by === 'tap') openBy.value = by;
    return;
  }
  closeOpen?.();
  closeOpen = close;
  openBy.value = by;
  window.addEventListener('keydown', onKey);
  window.addEventListener('pointerdown', onOutside);
  window.addEventListener('scroll', onScroll, { capture: true, passive: true });
  await nextTick();
  place();
}
function close() {
  clearTimeout(closeTimer);
  if (closeOpen === close) closeOpen = null;
  openBy.value = null;
  window.removeEventListener('keydown', onKey);
  window.removeEventListener('pointerdown', onOutside);
  window.removeEventListener('scroll', onScroll, { capture: true });
}
function closeSoon() {
  clearTimeout(closeTimer);
  if (openBy.value === 'hover') closeTimer = setTimeout(close, CLOSE_MS);
}
const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close();
function onOutside(e: Event) {
  const target = e.target as Node;
  if (!badge.value?.contains(target) && !tip.value?.contains(target)) close();
}
/** Keyboard focus scrolls the player into view by itself: then the tooltip follows. */
const onScroll = () => (openBy.value === 'focus' ? place() : close());

const onEnter = (e: PointerEvent) => e.pointerType !== 'touch' && void open('hover');
const onDown = (e: PointerEvent) => (touch = e.pointerType === 'touch');
function onClick(e: Event) {
  if (!touch) return close();
  // A tap on the badge shows the status; it must not open the player's card under it.
  e.stopPropagation();
  if (openBy.value === 'tap') close();
  else void open('tap');
}
const onFocus = (e: FocusEvent) => (e.target as HTMLElement).matches(':focus-visible') && void open('focus');
const onBlur = () => openBy.value === 'focus' && close();

onMounted(() => {
  host = badge.value?.closest<HTMLElement>('button, [data-tip-host]') ?? null;
  host?.addEventListener('focusin', onFocus);
  host?.addEventListener('focusout', onBlur);
});
onBeforeUnmount(() => {
  close();
  host?.removeEventListener('focusin', onFocus);
  host?.removeEventListener('focusout', onBlur);
});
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
