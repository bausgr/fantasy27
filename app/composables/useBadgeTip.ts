import { nextTick, onBeforeUnmount, onMounted, reactive, ref } from 'vue';

/** Closes the tooltip that is open now, of any badge: one at a time. */
let closeOpen: (() => void) | null = null;

const EDGE = 8;
const GAP = 8;
/** Time to move the pointer from the badge onto the tooltip. */
const CLOSE_MS = 120;

/**
 * The tooltip of a small badge on a player (injury, hot): on hover, on a tap, and on keyboard focus of the player's button.
 * `focus` false leaves the keyboard to the player's other badge.
 */
export function useBadgeTip(focus: () => boolean = () => true) {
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
    if (!focus()) return;
    host = badge.value?.closest<HTMLElement>('button, [data-tip-host]') ?? null;
    host?.addEventListener('focusin', onFocus);
    host?.addEventListener('focusout', onBlur);
  });
  onBeforeUnmount(() => {
    close();
    host?.removeEventListener('focusin', onFocus);
    host?.removeEventListener('focusout', onBlur);
  });

  return { badge, tip, openBy, at, open, closeSoon, onEnter, onDown, onClick };
}
