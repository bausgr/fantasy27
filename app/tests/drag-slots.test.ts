// useDragSlots: a drag ends cleanly however it ends (dropped outside the slots, or a cancelled pointer), and
// never swallows a later, real click.
import { fireEvent, render, screen } from '@testing-library/vue';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { defineComponent, h } from 'vue';
import { useDragSlots } from '~/composables/useDragSlots';

const onDrop = vi.fn();
const clicked = vi.fn();

const Harness = defineComponent({
  setup() {
    const { dragging, down, click } = useDragSlots(onDrop, () => true);
    return () =>
      h('div', [
        h('div', { class: 'drag-zone', onPointerdown: down, onClickCapture: click }, [
          h('div', { 'data-slot': '1' }, [h('button', { type: 'button' }, 'One')]),
          h('div', { 'data-slot': '2' }, [h('button', { type: 'button', onClick: clicked }, 'Two')]),
        ]),
        h('p', { 'data-testid': 'outside' }, dragging.value === null ? 'idle' : `dragging ${dragging.value}`),
      ]);
  },
});

/** jsdom has no layout: the element "under the pointer" is whatever the test says. */
function pointAt(el: Element | null) {
  document.elementFromPoint = () => el;
}

async function startDrag() {
  render(Harness);
  fireEvent.pointerDown(screen.getByRole('button', { name: 'One' }), { pointerType: 'mouse', button: 0, clientX: 0, clientY: 0 });
  pointAt(screen.getByTestId('outside'));
  await fireEvent.pointerMove(window, { clientX: 40, clientY: 0 });
}

afterEach(() => {
  onDrop.mockReset();
  clicked.mockReset();
});

describe('useDragSlots', () => {
  it('does not swallow the next click after a drop outside the slots', async () => {
    await startDrag();
    expect(screen.getByTestId('outside').textContent).toBe('dragging 1');
    fireEvent.pointerUp(window, { clientX: 40, clientY: 0 });
    expect(onDrop).not.toHaveBeenCalled();
    await new Promise((resolve) => requestAnimationFrame(() => resolve(null)));
    await fireEvent.click(screen.getByRole('button', { name: 'Two' }));
    expect(clicked).toHaveBeenCalledTimes(1);
  });

  it('ends the drag on a cancelled pointer', async () => {
    await startDrag();
    await fireEvent.pointerCancel(window);
    expect(screen.getByTestId('outside').textContent).toBe('idle');
  });

  it('swaps on a drop onto another slot, and that drop is not also a click', async () => {
    await startDrag();
    const two = screen.getByRole('button', { name: 'Two' });
    pointAt(two);
    fireEvent.pointerUp(window, { clientX: 40, clientY: 0 });
    await fireEvent.click(two);
    expect(onDrop).toHaveBeenCalledWith(1, 2);
    expect(clicked).not.toHaveBeenCalled();
  });
});
