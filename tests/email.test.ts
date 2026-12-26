// Email sending (Brevo retries, log fallback), templates, BASE_URL rules and the shared account schemas.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { baseUrl, baseUrlHost } from '../src/lib/app-url.js';
import { assertEmailConfig, maskEmail, sendEmail } from '../src/lib/email/index.js';
import { escapeHtml, renderEmail } from '../src/lib/email/templates.js';
import { ageOn, profileUpdateSchema, signupSchema } from '../src/shared/accounts.js';
import { countryOptions } from '../src/shared/countries.js';

afterEach(() => vi.restoreAllMocks());

const brevo = { BREVO_API_KEY: 'key', MAIL_FROM: 'noreply@example.com', NODE_ENV: 'test' };
const verify = { to: 'nikos@example.com', template: 'verify' as const, data: { firstName: 'Nikos', link: 'https://f27.example/verify?token=abc' } };

describe('sendEmail', () => {
  it('logs the email with its link when there is no Brevo key (development)', async () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});
    const fetchImpl = vi.fn();
    expect(await sendEmail(verify, { NODE_ENV: 'development' }, fetchImpl)).toBe('sent');
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(info.mock.calls[0]![0]).toContain('https://f27.example/verify?token=abc');
  });

  it('posts to Brevo with the api-key header and HTML only, logging the message id but not the link', async () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});
    const fetchImpl = vi.fn(async () => Response.json({ messageId: '<m1@relay>' }));
    expect(await sendEmail(verify, brevo, fetchImpl as unknown as typeof fetch)).toBe('sent');
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.brevo.com/v3/smtp/email');
    expect((init.headers as Record<string, string>)['api-key']).toBe('key');
    const body = JSON.parse(String(init.body));
    expect(body).toMatchObject({ sender: { email: 'noreply@example.com', name: 'Fantasy Land' }, to: [{ email: 'nikos@example.com' }] });
    expect(body).not.toHaveProperty('textContent');
    expect(info.mock.calls[0]![0]).toContain('<m1@relay>');
    expect(info.mock.calls[0]![0]).not.toContain('token=');
    expect(info.mock.calls[0]![0]).toContain('n***@example.com');
  });

  it('retries twice on 429/5xx, then gives up without throwing', async () => {
    vi.useFakeTimers();
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const fetchImpl = vi.fn(async () => new Response('', { status: 503 }));
    const done = sendEmail(verify, brevo, fetchImpl as unknown as typeof fetch);
    await vi.runAllTimersAsync();
    expect(await done).toBe('failed');
    vi.useRealTimers();
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    expect(error.mock.calls[0]![0]).toMatch(/failed: Brevo answered 503/);
  });

  it('reports an address Brevo does not accept as refused, without a retry or the full address in the log', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const fetchImpl = vi.fn(async () => Response.json({ code: 'invalid_parameter', message: 'nikos@example.com is not valid' }, { status: 400 }));
    expect(await sendEmail(verify, brevo, fetchImpl as unknown as typeof fetch)).toBe('refused');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(error.mock.calls[0]![0]).toMatch(/Brevo answered 400 \(invalid_parameter\)/);
    expect(error.mock.calls[0]![0]).not.toContain('nikos@example.com');
  });

  it.each([
    ['a 400 about the account', 400, JSON.stringify({ code: 'not_enough_credits', message: 'x' })],
    ['a 400 without a readable body', 400, ''],
    ['a 400 with a JSON null body', 400, 'null'],
    ['a wrong API key', 401, JSON.stringify({ code: 'unauthorized', message: 'x' })],
    ['no credits', 402, JSON.stringify({ code: 'not_enough_credits', message: 'x' })],
    ['a 403, whatever its code', 403, JSON.stringify({ code: 'invalid_parameter', message: 'x' })],
  ])('reports %s as failed, not as a refused address, without a retry', async (_name, status, body) => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const fetchImpl = vi.fn(async () => new Response(body, { status }));
    expect(await sendEmail(verify, brevo, fetchImpl as unknown as typeof fetch)).toBe('failed');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('reports a missing key in production as failed', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await sendEmail(verify, { NODE_ENV: 'production' }, vi.fn())).toBe('failed');
  });

  it('refuses to start in production without a key or sender', () => {
    expect(() => assertEmailConfig({ NODE_ENV: 'production' })).toThrow(/BREVO_API_KEY/);
    expect(() => assertEmailConfig({ NODE_ENV: 'production', BREVO_API_KEY: 'k' })).toThrow(/MAIL_FROM/);
    expect(() => assertEmailConfig({ NODE_ENV: 'development' })).not.toThrow();
  });

  it('masks addresses for the log', () => {
    expect(maskEmail('chris@example.com')).toBe('c***@example.com');
  });
});

describe('templates', () => {
  it('tells the owner that Google was linked, with the way back to the account page', () => {
    const mail = renderEmail({ template: 'google-linked', data: { firstName: 'Nikos', link: 'https://f27.example/account' } });
    expect(mail.subject).toMatch(/Google sign-in was added/);
    for (const body of [mail.text, mail.html]) expect(body).toContain('https://f27.example/account');
  });

  it('mentions Google in the password notice only when it was unlinked', () => {
    const notice = (googleUnlinked?: boolean) => renderEmail({ template: 'password-changed', data: { firstName: 'Nikos', googleUnlinked } });
    for (const body of [notice(true).text, notice(true).html]) expect(body).toContain('Google sign-in was unlinked too');
    for (const body of [notice().text, notice(false).html]) expect(body).not.toContain('Google');
  });

  it('escapes user values, including Brevo placeholders', () => {
    expect(escapeHtml('<b>{{params.x}}</b>')).toBe('&#60;b&#62;&#123;&#123;params.x&#125;&#125;&#60;/b&#62;');
    const html = renderEmail({ template: 'reset', data: { firstName: '<script>', link: 'https://x.example/r?token=a&b' } }).html;
    expect(html).not.toContain('<script>');
    expect(html).toContain('token=a&#38;b');
  });
});

describe('BASE_URL', () => {
  it('defaults to localhost:3000 in development only', () => {
    expect(baseUrl({})).toBe('http://localhost:3000');
    expect(() => baseUrl({ NODE_ENV: 'production' })).toThrow(/not set/);
  });

  it('needs https in production and no trailing slash or path', () => {
    expect(baseUrl({ NODE_ENV: 'production', BASE_URL: 'https://f27.example' })).toBe('https://f27.example');
    expect(() => baseUrl({ NODE_ENV: 'production', BASE_URL: 'http://f27.example' })).toThrow(/https/);
    expect(() => baseUrl({ BASE_URL: 'https://f27.example/' })).toThrow(/trailing slash/);
    expect(() => baseUrl({ BASE_URL: 'https://f27.example/app' })).toThrow(/no path/);
    expect(baseUrlHost({ BASE_URL: 'http://localhost:3000' })).toBe('localhost:3000');
  });
});

describe('account schemas', () => {
  const valid = {
    firstName: ' Nikos ', lastName: 'Galis', email: ' NIKOS@example.com ', countryCode: 'GR', dateOfBirth: '1990-07-23',
    city: 'Athens', favouriteTeamCode: 'PAN', password: 'Hoops#2026', terms: true,
  };

  it('trims, lowercases the email and defaults the opt-in to off', () => {
    expect(signupSchema.parse(valid)).toMatchObject({ firstName: 'Nikos', email: 'nikos@example.com', marketingOptIn: false });
  });

  it.each([
    ['countryCode', 'XX'],
    ['dateOfBirth', '1990-02-30'],
    ['dateOfBirth', '1899-12-31'],
    ['firstName', 'x'.repeat(61)],
    ['city', ''],
    ['password', `Aa1!${'x'.repeat(125)}`],
  ])('rejects %s = %s', (field, value) => {
    const result = signupSchema.safeParse({ ...valid, [field]: value });
    expect(result.success).toBe(false);
    expect(result.error!.issues[0]!.path[0]).toBe(field);
  });

  it('counts age by birthday, not by year', () => {
    expect(ageOn('2010-12-11', new Date('2026-12-10T12:00:00Z'))).toBe(15);
    expect(ageOn('2010-12-10', new Date('2026-12-10T12:00:00Z'))).toBe(16);
  });

  it('has no defaults in the PATCH schema (Zod 4 .partial() would keep them)', () => {
    expect(profileUpdateSchema.parse({})).toEqual({});
  });

  it('lists countries by English name', () => {
    const options = countryOptions();
    expect(options.find(([code]) => code === 'GR')?.[1]).toBe('Greece');
    expect(options[0]![1] <= options[1]![1]).toBe(true);
  });
});
