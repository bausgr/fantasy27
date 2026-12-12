// useDragSlots: mouse drags start after 8 px, touch drags after a 300 ms hold (moving sooner is a scroll),
// a drop calls back with both slots, and the click after a drag is swallowed.
import { render } from '@testing-library/vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defineComponent, h } from 'vue';
import { TOUCH_HOLD_MS, useDragSlots } from '~/composables/useDragSlots';

type Api = ReturnType<typeof useDragSlots>;
let api: Api;
const drops: [number, number][] = [];
let a: HTMLElement;
let b: HTMLElement;

function mount(canStart: (slot: number) => boolean = () => true) {
  render(
    defineComponent({
      setup() {
        api = useDragSlots((from, to) => drops.push([from, to]), canStart);
        return () => h('div', [h('div', { 'data-slot': '1', id: 'a' }), h('div', { 'data-slot': '2', id: 'b' })]);
      },
    }),
  );
  a = document.getElementById('a')!;
  b = document.getElementById('b')!;
}
/** A pointer event with coordinates; x < 100 is slot 1, x >= 100 slot 2 (see elementFromPoint below). */
const ev = (type: string, x: number, pointerType = 'mouse') =>
  Object.assign(new Event(type), { clientX: x, clientY: 10, pointerType, button: 0 }) as unknown as PointerEvent;
// pointerdown goes straight to the handler, so a plain object can carry its target.
const down = (x: number, pointerType = 'mouse') =>
  api.down({ clientX: x, clientY: 10, pointerType, button: 0, target: x < 100 ? a : b } as unknown as PointerEvent);
const fire = (type: string, x: number, pointerType = 'mouse') => window.dispatchEvent(ev(type, x, pointerType));

beforeEach(() => {
  drops.length = 0;
  document.elementFromPoint = (x: number) => (x < 100 ? a : b);
});
afterEach(() => vi.useRealTimers());

describe('useDragSlots', () => {
  it('drags with the mouse past 8 px and drops on another slot', () => {
    mount();
    down(10);
    fire('pointermove', 14);
    expect(api.dragging.value).toBeNull(); // still a click
    fire('pointermove', 150);
    expect(api.dragging.value).toBe(1);
    expect(api.over.value).toBe(2);
    fire('pointerup', 150);
    expect(drops).toEqual([[1, 2]]);
    expect(api.dragging.value).toBeNull();
  });

  it('starts a touch drag only after holding still', () => {
    vi.useFakeTimers();
    mount();
    down(10, 'touch');
    fire('pointermove', 150, 'touch'); // moved before the hold: a scroll
    expect(api.dragging.value).toBeNull();
    fire('pointerup', 150, 'touch');
    expect(drops).toEqual([]);

    down(10, 'touch');
    vi.advanceTimersByTime(TOUCH_HOLD_MS);
    expect(api.dragging.value).toBe(1);
    fire('pointermove', 150, 'touch');
    fire('pointerup', 150, 'touch');
    expect(drops).toEqual([[1, 2]]);
  });

  it('never starts on a slot it may not move, and Escape cancels', () => {
    mount((slot) => slot !== 1);
    down(10);
    fire('pointermove', 150);
    expect(api.dragging.value).toBeNull();
    down(150);
    fire('pointermove', 20);
    expect(api.dragging.value).toBe(2);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(api.dragging.value).toBeNull();
    fire('pointerup', 20);
    expect(drops).toEqual([]);
  });
});
