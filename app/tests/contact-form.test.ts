import { render, screen } from '@testing-library/vue';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import ContactForm from '~/components/ContactForm.vue';
import TextBlocks from '~/components/TextBlocks.vue';
import { CSRF, server, url } from './setup';

const MESSAGE = 'My captain scored zero in Round 16. Why?';

function captureContact() {
  document.cookie = `csrf_token=${CSRF}; path=/`;
  const sent: unknown[] = [];
  server.use(
    http.post(url('/api/public/contact'), async ({ request }) => {
      sent.push(await request.json());
      return HttpResponse.json({ ok: true }, { status: 202 });
    }),
  );
  return sent;
}

describe('ContactForm', () => {
  it('checks a visitor message before sending and focuses the first problem', async () => {
    const sent = captureContact();
    const user = userEvent.setup();
    render(ContactForm, { props: { user: null } });

    await user.type(screen.getByLabelText('Message'), 'Too short');
    await user.click(screen.getByRole('button', { name: 'Send message' }));

    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByLabelText('Name'));
    expect(screen.getByLabelText('Message').getAttribute('aria-invalid')).toBe('true');
    expect(sent).toHaveLength(0);
  });

  it('sends a visitor message with the honeypot and clears the topic and message', async () => {
    const sent = captureContact();
    const user = userEvent.setup();
    render(ContactForm, { props: { user: null } });

    await user.type(screen.getByLabelText('Name'), 'Nikos Galis');
    await user.type(screen.getByLabelText('Email'), 'nikos@example.com');
    await user.selectOptions(screen.getByLabelText('Topic'), 'SCORE_OR_PRICE');
    await user.type(screen.getByLabelText('Message'), MESSAGE);
    await user.click(screen.getByRole('button', { name: 'Send message' }));

    expect(await screen.findByText('Message sent. We will reply to your email address.')).toBeTruthy();
    expect(sent).toEqual([{ name: 'Nikos Galis', email: 'nikos@example.com', topic: 'SCORE_OR_PRICE', message: MESSAGE, leaveEmpty: '' }]);
    expect((screen.getByLabelText('Message') as HTMLTextAreaElement).value).toBe('');
    expect((screen.getByLabelText('Topic') as HTMLSelectElement).value).toBe('');
    expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('Nikos Galis');
  });

  it('shows a signed-in player their account name and email, locked, and does not send them', async () => {
    const sent = captureContact();
    const user = userEvent.setup();
    render(ContactForm, { props: { user: { id: 3, name: 'Ana Petrou', email: 'ana@example.com', role: 'USER' } } });

    const name = screen.getByLabelText('Name') as HTMLInputElement;
    expect(name.value).toBe('Ana Petrou');
    expect(name.readOnly).toBe(true);
    expect((screen.getByLabelText('Email') as HTMLInputElement).readOnly).toBe(true);

    await user.selectOptions(screen.getByLabelText('Topic'), 'RULES');
    await user.type(screen.getByLabelText('Message'), MESSAGE);
    await user.click(screen.getByRole('button', { name: 'Send message' }));

    expect(await screen.findByText(/Message sent/)).toBeTruthy();
    expect(sent).toEqual([{ topic: 'RULES', message: MESSAGE, leaveEmpty: '' }]);
  });

  it('shows the server field errors', async () => {
    document.cookie = `csrf_token=${CSRF}; path=/`;
    server.use(
      http.post(url('/api/public/contact'), () =>
        HttpResponse.json({ error: 'Please check the form.', fields: { email: ['Enter a valid email address.'] } }, { status: 400 }),
      ),
    );
    const user = userEvent.setup();
    render(ContactForm, { props: { user: null } });

    await user.type(screen.getByLabelText('Name'), 'Nikos Galis');
    await user.type(screen.getByLabelText('Email'), 'nikos@example.com');
    await user.selectOptions(screen.getByLabelText('Topic'), 'OTHER');
    await user.type(screen.getByLabelText('Message'), MESSAGE);
    await user.click(screen.getByRole('button', { name: 'Send message' }));

    expect(await screen.findByText('Enter a valid email address.')).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByLabelText('Email'));
  });
});

describe('TextBlocks', () => {
  it('renders paragraphs and "- " lists as text, never HTML', () => {
    const { container } = render(TextBlocks, { props: { text: 'First <b>para</b>.\n\n- one\n- two\n\nLast.' } });

    expect(container.querySelectorAll('p')).toHaveLength(2);
    expect(container.querySelector('b')).toBeNull();
    expect(screen.getByText('First <b>para</b>.')).toBeTruthy();
    expect([...container.querySelectorAll('li')].map((li) => li.textContent)).toEqual(['one', 'two']);
  });
});
