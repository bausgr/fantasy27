// Drag a player onto another slot to swap them (mouse and pen). Touch and keyboard use the Swap buttons, so
// scrolling on a phone is never captured. Elements carry data-slot="<n>"; a drag past 8 px swallows the click
// that follows its own pointerup (only that one: a drop outside the zone sends none). A cancelled pointer ends it.
import { onBeforeUnmount, ref } from 'vue';

export const DRAG_THRESHOLD_PX = 8;

export function useDragSlots(onDrop: (from: number, to: number) => void, enabled: () => boolean) {
  const dragging = ref<number | null>(null);
  const over = ref<number | null>(null);
  let start: { x: number; y: number; slot: number } | null = null;
  let swallowClick = false;

  const slotAt = (x: number, y: number): number | null => {
    const el = document.elementFromPoint(x, y)?.closest('[data-slot]');
    return el ? Number(el.getAttribute('data-slot')) : null;
  };

  function move(e: PointerEvent) {
    if (!start) return;
    if (dragging.value === null && Math.hypot(e.clientX - start.x, e.clientY - start.y) < DRAG_THRESHOLD_PX) return;
    dragging.value = start.slot;
    over.value = slotAt(e.clientX, e.clientY);
  }

  function stop() {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', stop);
    start = null;
    dragging.value = null;
    over.value = null;
  }

  function up(e: PointerEvent) {
    const from = dragging.value;
    if (from !== null) {
      swallowClick = true;
      // The click of this pointerup, if any, is dispatched right after it; later clicks are real.
      setTimeout(() => (swallowClick = false), 0);
      const to = slotAt(e.clientX, e.clientY);
      if (to !== null && to !== from) onDrop(from, to);
    }
    stop();
  }

  function down(e: PointerEvent) {
    if (!enabled() || e.pointerType === 'touch' || e.button !== 0) return;
    const el = (e.target as Element | null)?.closest('[data-slot]');
    if (!el || el.querySelector(':scope > button:disabled')) return;
    start = { x: e.clientX, y: e.clientY, slot: Number(el.getAttribute('data-slot')) };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', stop);
  }

  /** Bind with @click.capture on the same container: a drag is not also a click. */
  function click(e: MouseEvent) {
    if (!swallowClick) return;
    swallowClick = false;
    e.preventDefault();
    e.stopPropagation();
  }

  onBeforeUnmount(stop);
  return { dragging, over, down, click };
}
