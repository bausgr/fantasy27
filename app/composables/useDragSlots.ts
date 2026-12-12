// Drag a player onto another slot to swap them. Elements carry data-slot="<n>".
// - Mouse and pen: press the left button and move past 8 px.
// - Touch: press and hold still for 300 ms, then drag; moving sooner is a normal scroll, so the page still scrolls.
//   Once a touch drag has started, touchmove is cancelled so the page doesn't scroll under the finger.
// A drag swallows the click that follows its own pointerup (only that one). A cancelled pointer or Escape ends it.
// The card's "Move to" list is the non-drag way to do the same (WCAG 2.5.7).
import { onBeforeUnmount, ref } from 'vue';

export const DRAG_THRESHOLD_PX = 8;
export const TOUCH_HOLD_MS = 300;

export function useDragSlots(onDrop: (from: number, to: number) => void, canStart: (slot: number) => boolean) {
  const dragging = ref<number | null>(null);
  const over = ref<number | null>(null);
  /** Where the pointer is while dragging (for the floating token). */
  const point = ref<{ x: number; y: number } | null>(null);
  let start: { x: number; y: number; slot: number; touch: boolean } | null = null;
  let holdTimer: ReturnType<typeof setTimeout> | undefined;
  let swallowClick = false;

  const slotAt = (x: number, y: number): number | null => {
    const el = document.elementFromPoint(x, y)?.closest('[data-slot]');
    return el ? Number(el.getAttribute('data-slot')) : null;
  };

  function begin(x: number, y: number) {
    if (!start) return;
    dragging.value = start.slot;
    point.value = { x, y };
    over.value = slotAt(x, y);
  }

  function move(e: PointerEvent) {
    if (!start) return;
    if (dragging.value === null) {
      const far = Math.hypot(e.clientX - start.x, e.clientY - start.y) >= DRAG_THRESHOLD_PX;
      if (!far) return;
      // A touch that moves before the hold is a scroll, not a drag.
      if (start.touch) return stop();
      begin(e.clientX, e.clientY);
      return;
    }
    point.value = { x: e.clientX, y: e.clientY };
    over.value = slotAt(e.clientX, e.clientY);
  }

  /** Keeps the page still under a finger that is dragging (needs a non-passive listener). */
  function touchMove(e: TouchEvent) {
    if (dragging.value !== null && e.cancelable) e.preventDefault();
  }
  /** A long press would open the browser's menu on the photo. */
  function contextMenu(e: Event) {
    if (start?.touch) e.preventDefault();
  }
  function key(e: KeyboardEvent) {
    if (e.key === 'Escape' && dragging.value !== null) stop();
  }

  function stop() {
    clearTimeout(holdTimer);
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', stop);
    window.removeEventListener('touchmove', touchMove);
    window.removeEventListener('contextmenu', contextMenu);
    window.removeEventListener('keydown', key);
    start = null;
    dragging.value = null;
    over.value = null;
    point.value = null;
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
    if (start || (e.pointerType !== 'touch' && e.button !== 0)) return;
    const el = (e.target as Element | null)?.closest('[data-slot]');
    // The sell × is a button of its own, never a drag handle.
    if (!el || (e.target as Element).closest('.sell-x')) return;
    const slot = Number(el.getAttribute('data-slot'));
    if (!canStart(slot)) return;
    const touch = e.pointerType === 'touch';
    start = { x: e.clientX, y: e.clientY, slot, touch };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', stop);
    window.addEventListener('keydown', key);
    if (touch) {
      window.addEventListener('touchmove', touchMove, { passive: false });
      window.addEventListener('contextmenu', contextMenu);
      holdTimer = setTimeout(() => start && begin(start.x, start.y), TOUCH_HOLD_MS);
    }
  }

  /** Bind with @click.capture on the same container: a drag is not also a click. */
  function click(e: MouseEvent) {
    if (!swallowClick) return;
    swallowClick = false;
    e.preventDefault();
    e.stopPropagation();
  }

  onBeforeUnmount(stop);
  return { dragging, over, point, down, click };
}
