import { render, screen } from '@testing-library/vue';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import DeleteAccountDialog from '~/components/account/DeleteAccountDialog.vue';
import PasswordForm from '~/components/account/PasswordForm.vue';
import ProfileForm from '~/components/account/ProfileForm.vue';
import type { AccountView } from '~/types/api';
import { CSRF, server, url } from './setup';

const ACCOUNT: AccountView = {
  id: 7,
  email: 'ana@example.com',
  role: 'USER',
  firstName: 'Ana',
  lastName: 'Petrou',
  countryCode: 'GR',
  dateOfBirth: '1990-05-14',
  city: 'Athens',
  favouriteTeamCode: 'PAN',
  marketingOptIn: false,
  roundReminders: false,
  hasPassword: true,
  google: null,
  googleConfirmed: false,
};
const TEAMS = [{ code: 'PAN', name: 'Panathinaikos' }];

describe('ProfileForm', () => {
  it('saves the profile and reports it', async () => {
    document.cookie = `csrf_token=${CSRF}; path=/`;
    let sent: unknown;
    server.use(
      http.patch(url('/api/account'), async ({ request }) => {
        sent = await request.json();
        return HttpResponse.json({ ...ACCOUNT, city: 'Piraeus' });
      }),
    );
    const user = userEvent.setup();
    const { emitted } = render(ProfileForm, { props: { account: ACCOUNT, teams: TEAMS } });

    expect(screen.getByLabelText('Email address').hasAttribute('readonly')).toBe(true);
    await user.clear(screen.getByLabelText('City'));
    await user.type(screen.getByLabelText('City'), 'Piraeus');
    await user.click(screen.getByRole('button', { name: 'Save profile' }));

    expect(await screen.findByText('Profile saved.')).toBeTruthy();
    expect(sent).toMatchObject({ city: 'Piraeus', firstName: 'Ana', favouriteTeamCode: 'PAN' });
    expect(sent).not.toHaveProperty('email');
    expect(emitted('saved')).toHaveLength(1);
  });

  it('shows the server field errors', async () => {
    document.cookie = `csrf_token=${CSRF}; path=/`;
    server.use(
      http.patch(url('/api/account'), () =>
        HttpResponse.json({ error: 'Please check the form.', fields: { favouriteTeamCode: ['Pick your favourite team.'] } }, { status: 400 }),
      ),
    );
    const user = userEvent.setup();
    render(ProfileForm, { props: { account: ACCOUNT, teams: TEAMS } });

    await user.click(screen.getByRole('button', { name: 'Save profile' }));

    expect(await screen.findByText('Pick your favourite team.')).toBeTruthy();
    expect(screen.getByLabelText('Favourite team').getAttribute('aria-invalid')).toBe('true');
  });
});

describe('PasswordForm', () => {
  it('asks for the current password before changing it', async () => {
    const user = userEvent.setup();
    render(PasswordForm, { props: { hasPassword: true } });

    await user.type(screen.getByLabelText('New password'), 'Courtside#27');
    await user.type(screen.getByLabelText('Repeat new password'), 'Courtside#27');
    await user.click(screen.getByRole('button', { name: 'Change password' }));

    expect(screen.getByText('Enter your current password.')).toBeTruthy();
  });

  it('sets a password for a Google-only account', async () => {
    document.cookie = `csrf_token=${CSRF}; path=/`;
    let sent: unknown;
    server.use(
      http.post(url('/api/account/password'), async ({ request }) => {
        sent = await request.json();
        return HttpResponse.json({ ...ACCOUNT, hasPassword: true });
      }),
    );
    const user = userEvent.setup();
    const { emitted } = render(PasswordForm, { props: { hasPassword: false } });

    expect(screen.queryByLabelText('Current password')).toBeNull();
    await user.type(screen.getByLabelText('New password'), 'Courtside#27');
    await user.type(screen.getByLabelText('Repeat new password'), 'Courtside#27');
    await user.click(screen.getByRole('button', { name: 'Set password' }));

    expect(await screen.findByText('Password set.')).toBeTruthy();
    expect(sent).toEqual({ newPassword: 'Courtside#27' });
    expect(emitted('saved')).toHaveLength(1);
  });
});

describe('DeleteAccountDialog', () => {
  it('needs DELETE typed for a Google-only account, then deletes it', async () => {
    document.cookie = `csrf_token=${CSRF}; path=/`;
    let sent: unknown;
    server.use(
      http.delete(url('/api/account'), async ({ request }) => {
        sent = await request.json();
        return new HttpResponse(null, { status: 204 });
      }),
    );
    const user = userEvent.setup();
    const { emitted } = render(DeleteAccountDialog, { props: { hasPassword: false } });

    await user.click(screen.getByRole('button', { name: 'Delete my account' }));
    await user.type(screen.getByLabelText('Type DELETE to confirm'), 'delete');
    await user.click(screen.getByRole('button', { name: 'Delete account' }));
    expect(screen.getByText('Type DELETE in capitals.')).toBeTruthy();
    expect(emitted('deleted')).toBeUndefined();

    await user.clear(screen.getByLabelText('Type DELETE to confirm'));
    await user.type(screen.getByLabelText('Type DELETE to confirm'), 'DELETE');
    await user.click(screen.getByRole('button', { name: 'Delete account' }));

    await screen.findByRole('button', { name: 'Delete my account' });
    expect(sent).toEqual({ confirm: 'DELETE' });
    expect(emitted('deleted')).toHaveLength(1);
  });

  it('shows a wrong password from the server', async () => {
    document.cookie = `csrf_token=${CSRF}; path=/`;
    server.use(
      http.delete(url('/api/account'), () =>
        HttpResponse.json({ error: 'Please check the form.', fields: { password: ['Your password is not right.'] } }, { status: 400 }),
      ),
    );
    const user = userEvent.setup();
    render(DeleteAccountDialog, { props: { hasPassword: true } });

    await user.click(screen.getByRole('button', { name: 'Delete my account' }));
    await user.type(screen.getByLabelText('Your password'), 'wrong');
    await user.click(screen.getByRole('button', { name: 'Delete account' }));

    expect(await screen.findByText('Your password is not right.')).toBeTruthy();
  });
});
