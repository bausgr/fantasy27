import { render, screen, waitFor } from '@testing-library/vue';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import SignupWizard from '~/components/signup/SignupWizard.vue';

const TEAMS = [
  { code: 'OLY', name: 'Olympiacos' },
  { code: 'PAN', name: 'Panathinaikos' },
];

function renderWizard(props: Record<string, unknown> = {}) {
  return render(SignupWizard, { props: { mode: 'email', teams: TEAMS, ...props } });
}

async function fillAccountStep(user: ReturnType<typeof userEvent.setup>, repeat = 'Courtside#27') {
  await user.type(screen.getByLabelText('First name'), 'Ana');
  await user.type(screen.getByLabelText('Last name'), 'Petrou');
  await user.type(screen.getByLabelText('Email address'), 'Ana@Example.com');
  await user.selectOptions(screen.getByLabelText('Country'), 'GR');
  await user.type(screen.getByLabelText('Password'), 'Courtside#27');
  await user.type(screen.getByLabelText('Repeat password'), repeat);
  await user.click(screen.getByRole('checkbox', { name: /I agree to the/ }));
}

describe('SignupWizard', () => {
  it('shows the shared schema messages and focuses the first invalid field', async () => {
    const user = userEvent.setup();
    renderWizard();

    await user.click(screen.getByRole('button', { name: 'Continue' }));

    expect(screen.getByRole('alert').textContent).toMatch(/Fix the \d+ highlighted fields\./);
    expect(screen.getByText('Enter your first name.')).toBeTruthy();
    expect(screen.getByText('Select your country.')).toBeTruthy();
    expect(screen.getByText('Accept the Terms and Conditions to create your account.')).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByLabelText('First name'));
    expect(screen.getByLabelText('First name').getAttribute('aria-invalid')).toBe('true');
  });

  it('asks for matching passwords', async () => {
    const user = userEvent.setup();
    renderWizard();
    await fillAccountStep(user, 'Courtside#28');

    await user.click(screen.getByRole('button', { name: 'Continue' }));

    expect(screen.getByText('The passwords do not match.')).toBeTruthy();
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Create your account');
  });

  it('walks through the steps and emits the sign-up once, without the repeat field', async () => {
    const user = userEvent.setup();
    const { emitted } = renderWizard();
    await fillAccountStep(user);
    await user.click(screen.getByRole('button', { name: 'Continue' }));

    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Tell us about you');
    await user.type(screen.getByLabelText('Date of birth'), '1990-05-14');
    await user.type(screen.getByLabelText('City'), 'Athens');
    await user.click(screen.getByRole('button', { name: 'Next' }));

    await user.selectOptions(screen.getByLabelText('Favourite team'), 'PAN');
    await user.click(screen.getByRole('button', { name: 'Review' }));

    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Check your details');
    expect(screen.getByText('Panathinaikos')).toBeTruthy();
    expect(screen.getByText('Greece')).toBeTruthy();
    expect(screen.getByText(/name are shown next to your team in the public rankings/)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Finish' }));

    expect(emitted('submit')).toEqual([
      [
        {
          firstName: 'Ana',
          lastName: 'Petrou',
          email: 'ana@example.com',
          countryCode: 'GR',
          password: 'Courtside#27',
          dateOfBirth: '1990-05-14',
          city: 'Athens',
          favouriteTeamCode: 'PAN',
          terms: true,
          marketingOptIn: false,
        },
      ],
    ]);
    expect(sessionStorage.getItem('f27-signup-email')).not.toContain('Courtside#27');
  });

  it('jumps to the step of a field the server rejected', async () => {
    const user = userEvent.setup();
    const { rerender } = renderWizard();
    await fillAccountStep(user);
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Tell us about you');

    await rerender({ mode: 'email', teams: TEAMS, serverError: { message: 'Please check the form.', fields: { favouriteTeamCode: ['Pick your favourite team.'] } } });

    await waitFor(() => expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Choose your favourite team'));
    expect(await screen.findByText('Pick your favourite team.')).toBeTruthy();
  });

  it('takes the email from Google and asks for no password', async () => {
    renderWizard({ mode: 'google', prefill: { email: 'ana@example.com', firstName: 'Ana', lastName: 'Petrou' } });

    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Finish your account');
    await waitFor(() => expect((screen.getByLabelText('Email address') as HTMLInputElement).value).toBe('ana@example.com'));
    expect(screen.getByLabelText('Email address').hasAttribute('readonly')).toBe(true);
    expect((screen.getByLabelText('First name') as HTMLInputElement).value).toBe('Ana');
    expect(screen.queryByLabelText('Password')).toBeNull();
    expect(screen.queryByRole('link', { name: 'Continue with Google' })).toBeNull();
  });

  it('offers Google only when it is switched on', () => {
    renderWizard({ googleEnabled: true });
    expect(screen.getByRole('link', { name: 'Continue with Google' }).getAttribute('href')).toBe('/api/auth/google');
  });
});
