// Drags a sideways scroller with the left mouse button (the player pop-up's chart and table, which show no scrollbar).
// Touch and pen scroll by themselves, and the arrow keys work once the scroller has the focus.
import { ref, type Ref } from 'vue';

/** `fixed`: a selector for parts that stay put; a drag can't start on them (so their buttons keep working). */
export function useDragScroll(scroller: Ref<HTMLElement | null>, fixed?: string) {
  /** Where the drag started; null: none. */
  const grabbed = ref<{ x: number; left: number } | null>(null);
  /** Whether there is anything to drag to, for the hand cursor. */
  const wide = ref(false);
  function measure() {
    wide.value = !!scroller.value && scroller.value.scrollWidth > scroller.value.clientWidth;
  }
  function grab(e: PointerEvent) {
    measure();
    if (!scroller.value || !wide.value || e.pointerType !== 'mouse' || e.button !== 0) return;
    if (fixed && (e.target as Element).closest(fixed)) return;
    // Captured: the drag goes on outside the scroller, and letting go over the backdrop isn't a click that closes the card.
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    grabbed.value = { x: e.clientX, left: scroller.value.scrollLeft };
  }
  function pull(e: PointerEvent) {
    if (scroller.value && grabbed.value) scroller.value.scrollLeft = grabbed.value.left - (e.clientX - grabbed.value.x);
  }
  function release() {
    grabbed.value = null;
  }
  /** For v-on, on the scroller's content. */
  const dragEvents = { pointerenter: measure, pointerdown: grab, pointermove: pull, lostpointercapture: release };
  return { grabbed, wide, dragEvents };
}
