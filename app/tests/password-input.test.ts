import { render, screen } from '@testing-library/vue';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { ref } from 'vue';
import PasswordInput from '~/components/PasswordInput.vue';

function renderField() {
  const value = ref('');
  render({
    components: { PasswordInput },
    setup: () => ({ value }),
    template: '<PasswordInput id="pw" v-model="value" label="Password" autocomplete="new-password" rules />',
  });
  return value;
}

describe('PasswordInput', () => {
  it('ticks the rules as the password grows', async () => {
    const user = userEvent.setup();
    const value = renderField();
    const rules = screen.getByRole('list', { name: 'Password must have' });
    expect(rules.textContent).toContain('At least 8 characters: not yet');

    await user.type(screen.getByLabelText('Password'), 'Abcdefg1!');

    expect(value.value).toBe('Abcdefg1!');
    expect(rules.textContent).not.toContain('not yet');
  });

  it('shows and hides the password', async () => {
    const user = userEvent.setup();
    renderField();
    const input = screen.getByLabelText('Password');
    expect(input).toHaveProperty('type', 'password');

    await user.click(screen.getByRole('button', { name: 'Show password' }));

    expect(input).toHaveProperty('type', 'text');
    expect(screen.getByRole('button', { name: 'Hide password' }).getAttribute('aria-pressed')).toBe('true');
  });
});
