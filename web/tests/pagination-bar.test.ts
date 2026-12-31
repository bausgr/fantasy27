import { render, screen } from '@testing-library/vue';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { defineComponent, h, ref } from 'vue';
import PaginationBar from '@/components/PaginationBar.vue';

describe('PaginationBar', () => {
  it('keeps the focus on its buttons at the first and the last page, where they do nothing', async () => {
    const page = ref(1);
    render(defineComponent({ setup: () => () => h(PaginationBar, { modelValue: page.value, 'onUpdate:modelValue': (n: number) => (page.value = n), pages: 2, total: 30, label: 'games' }) }));
    const user = userEvent.setup();
    const previous = screen.getByRole('button', { name: 'Previous' });
    const next = screen.getByRole('button', { name: 'Next' });
    expect([previous, next].map((b) => b.getAttribute('aria-disabled'))).toEqual(['true', 'false']);
    await user.click(previous);
    expect(page.value).toBe(1);

    next.focus();
    await user.keyboard('{Enter}');
    expect(screen.getByText('30 games · page 2 of 2')).toBeTruthy();
    expect(next.getAttribute('aria-disabled')).toBe('true');
    expect(document.activeElement).toBe(next);
    await user.keyboard('{Enter}');
    expect(page.value).toBe(2);
  });
});
