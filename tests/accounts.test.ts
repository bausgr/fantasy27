// Phase 3 account flows against a fake Prisma client (vi.mock of src/db.js): sign-up without enumeration,
// single-use email links, the resend cooldown, unverified sign-in, reset revoking sessions, Google linking
// (including the pre-registration takeover case), the sign-up browser cookie that limits the verify link's
// sign-in, the pending Google cookie, and the /api/account routes.
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { hash } from '@node-rs/argon2';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Prisma } from '../src/generated/prisma/client.js';
import { runInBackground } from '../src/lib/background.js';
import { clearMemoryCache } from '../src/lib/cache.js';
import { stubFrontend } from './helpers.js';

const model = () => ({
  findUnique: vi.fn(),
  findMany: vi.fn(),
  count: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  updateMany: vi.fn(),
  delete: vi.fn(),
  deleteMany: vi.fn(),
});
const db = vi.hoisted(() => ({}) as Record<string, ReturnType<typeof model>> & { $transaction?: ReturnType<typeof vi.fn>; $executeRaw?: ReturnType<typeof vi.fn> });
vi.mock('../src/db.js', () => ({ prisma: db }));
// The real runInBackground, wrapped so a test can wait for the work that runs after a 202.
vi.mock('../src/lib/background.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/lib/background.js')>();
  return { runInBackground: vi.fn(actual.runInBackground) };
});
const background = vi.mocked(runInBackground);

const TOKEN = 'a'.repeat(43);
const realFetch = globalThis.fetch;
let server: Server;
let base: string;
let tokens: typeof import('../src/auth/tokens.js');
let passwordHash: string;
const GOOD_PASSWORD = 'Hoops#2026';

beforeAll(async () => {
  process.env.JWT_SECRET ??= 'test-secret-for-vitest-only-0123456789abcdef';
  process.env.DATABASE_URL ??= 'postgresql://unused:unused@127.0.0.1:1/unused';
  passwordHash = await hash(GOOD_PASSWORD);
  tokens = await import('../src/auth/tokens.js');
  const { createApp } = await import('../src/create-app.js');
  server = createApp({ frontend: stubFrontend }).listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

let logged: string[];
beforeEach(() => {
  for (const name of ['user', 'refreshToken', 'emailToken', 'oAuthAccount', 'gameSettings', 'elgTeam', 'leagueMember']) db[name] = model();
  db.$transaction = vi.fn(async (ops: unknown) => (typeof ops === 'function' ? (ops as (tx: unknown) => unknown)(db) : Promise.all(ops as unknown[])));
  db.$executeRaw = vi.fn(async () => 0);
  db['leagueMember']!.findMany.mockResolvedValue([]); // in no league: tests-db/leagues.test.ts
  background.mockClear();
  clearMemoryCache();
  db['gameSettings']!.findUnique.mockResolvedValue({ seasonCode: 'E2026' });
  db['elgTeam']!.findMany.mockResolvedValue([{ code: 'PAN', name: 'Panathinaikos' }, { code: 'OLY', name: 'Olympiacos' }]);
  db['emailToken']!.count.mockResolvedValue(0);
  db['refreshToken']!.create.mockResolvedValue({});
  logged = [];
  vi.spyOn(console, 'info').mockImplementation((msg: unknown) => void logged.push(String(msg)));
});
afterEach(() => {
  clientIp = undefined;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

// Express trusts X-Forwarded-For from loopback (the Nuxt proxy), so a test can give itself its own
// rate-limit bucket. Unset: every request shares the 127.0.0.1 bucket.
let clientIp: string | undefined;
function call(method: string, path: string, body?: unknown, cookies: string[] = []) {
  return realFetch(base + path, {
    method,
    redirect: 'manual',
    headers: {
      cookie: [`csrf_token=${TOKEN}`, ...cookies].join('; '),
      'X-CSRF-Token': TOKEN,
      ...(clientIp && { 'X-Forwarded-For': clientIp }),
      ...(body !== undefined && { 'Content-Type': 'application/json' }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}
const m = (name: string) => db[name]!;
const knownError = (code: string) => new Prisma.PrismaClientKnownRequestError('test', { code, clientVersion: 'test' });
/** API JSON bodies: { error, code, fields, user, … }. */
type Body = { error?: string; code?: string; fields?: Record<string, string[]>; user?: unknown; [key: string]: unknown };
const json = async (res: Response) => (await res.json()) as Body;
const setCookies = (res: Response) => res.headers.getSetCookie().join('\n');
const cookieValue = (res: Response, name: string) => res.headers.getSetCookie().find((c) => c.startsWith(`${name}=`))?.split(';')[0];
/** The token from the last link printed to the log (development email fallback). */
const lastLinkToken = () => logged.join('\n').match(/token=([A-Za-z0-9_-]{43})/g)?.at(-1)?.slice(6);

const signup = {
  firstName: 'Nikos',
  lastName: 'Galis',
  email: 'Nikos@Example.com',
  countryCode: 'GR',
  dateOfBirth: '1990-07-23',
  city: 'Thessaloniki',
  favouriteTeamCode: 'PAN',
  password: GOOD_PASSWORD,
  terms: true,
  marketingOptIn: true,
};
const user = (over: Record<string, unknown> = {}) => ({
  id: 5,
  name: 'Nikos Galis',
  email: 'nikos@example.com',
  firstName: 'Nikos',
  role: 'USER',
  status: 'ACTIVE',
  passwordHash,
  emailVerifiedAt: new Date('2026-12-01'),
  ...over,
});

describe('POST /api/auth/signup', () => {
  it('creates an unverified USER and logs the verification link (no Brevo key)', async () => {
    m('user').findUnique.mockResolvedValue(null);
    m('user').create.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({ id: 9, ...data }));
    const res = await call('POST', '/api/auth/signup', signup);
    expect(res.status).toBe(202);
    expect(setCookies(res)).not.toMatch(/access_token|refresh_token/);
    await vi.waitFor(() => expect(lastLinkToken()).toBeDefined());
    const data = m('user').create.mock.calls[0]![0].data as Record<string, unknown>;
    expect(data).toMatchObject({ email: 'nikos@example.com', name: 'Nikos Galis', role: 'USER', countryCode: 'GR', marketingOptIn: true });
    expect(data['emailVerifiedAt']).toBeUndefined();
    expect(data['termsAcceptedAt']).toBeInstanceOf(Date);
    expect(data['passwordHash']).toMatch(/^\$argon2id\$/);
    expect(data).not.toHaveProperty('password');
    expect(logged.join('\n')).toContain('http://localhost:3000/verify?token=');
    // Only the hash of the link token is stored.
    const stored = m('emailToken').create.mock.calls[0]![0].data as { tokenHash: string; purpose: string };
    expect(stored).toMatchObject({ purpose: 'VERIFY_EMAIL', tokenHash: tokens.hashToken(lastLinkToken()!) });
  });

  it('gives every sign-up browser a cookie, but only the one that created the account gets a matching one', async () => {
    clientIp = '203.0.113.10'; // its own sign-up rate-limit bucket
    m('user').findUnique.mockResolvedValue(null);
    m('user').create.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({ id: 9, ...data }));
    const fresh = await call('POST', '/api/auth/signup', signup);
    m('user').findUnique.mockResolvedValue(user());
    const known = await call('POST', '/api/auth/signup', signup);

    for (const res of [fresh, known]) {
      const cookie = res.headers.getSetCookie().find((c) => c.startsWith('signup_device='))!;
      expect(cookie).toMatch(/HttpOnly/i);
      expect(cookie).toMatch(/Path=\/api\/auth(;|$)/);
      expect(cookie).toMatch(/SameSite=Lax/i);
      expect(cookie).toMatch(/Max-Age=86400/);
    }
    // The proof is a hash of this request's own password hash, and nothing else (no email, no password hash).
    const payload = (res: Response) => tokens.verifyCookieValue(cookieValue(res, 'signup_device')!.slice('signup_device='.length), 'signup-device')!;
    const stored = m('user').create.mock.calls[0]![0].data as { passwordHash: string };
    expect(payload(fresh)['p']).toBe(tokens.hashToken(stored.passwordHash));
    expect(payload(known)['p']).toMatch(/^[0-9a-f]{64}$/);
    expect(payload(known)['p']).not.toBe(tokens.hashToken(passwordHash));
    for (const res of [fresh, known]) expect(Object.keys(payload(res)).sort()).toEqual(['aud', 'exp', 'iat', 'iss', 'p']);
  });

  it('sets no cookie for a refused sign-up', async () => {
    clientIp = '203.0.113.11';
    const res = await call('POST', '/api/auth/signup', { ...signup, terms: false });
    expect(res.status).toBe(400);
    expect(setCookies(res)).not.toMatch(/signup_device/);
  });

  it('answers a registered email exactly the same, and emails that address a reset link instead', async () => {
    m('user').findUnique.mockResolvedValue(user());
    const res = await call('POST', '/api/auth/signup', signup);
    expect(res.status).toBe(202);
    expect(await json(res)).toEqual({ ok: true, message: 'Check your email.' });
    await vi.waitFor(() => expect(logged.join('\n')).toContain('You already have a Fantasy Land account'));
    expect(logged.join('\n')).toContain('/reset-password?token=');
    expect(m('user').create).not.toHaveBeenCalled();
  });

  it('rejects an unknown favourite team, an under-16 and a weak password with field errors', async () => {
    const res = await call('POST', '/api/auth/signup', { ...signup, favouriteTeamCode: 'XXX' });
    expect(res.status).toBe(400);
    expect((await json(res)).fields).toHaveProperty('favouriteTeamCode');
    const young = new Date();
    young.setUTCFullYear(young.getUTCFullYear() - 15);
    const res2 = await call('POST', '/api/auth/signup', { ...signup, dateOfBirth: young.toISOString().slice(0, 10), password: 'password' });
    const fields = (await json(res2)).fields as Record<string, string[]>;
    expect(fields['dateOfBirth']?.[0]).toMatch(/16 or older/);
    expect(fields['password']?.[0]).toMatch(/1 number, 1 capital letter, 1 special character/);
    expect(m('user').create).not.toHaveBeenCalled();
  });

  it('requires the terms', async () => {
    const res = await call('POST', '/api/auth/signup', { ...signup, terms: false });
    expect((await json(res)).fields).toHaveProperty('terms');
  });
});

describe('email links', () => {
  const row = (over: Record<string, unknown> = {}) => ({
    id: 3,
    userId: 5,
    purpose: 'VERIFY_EMAIL',
    get tokenHash() {
      return tokens.hashToken(TOKEN);
    },
    usedAt: null,
    expiresAt: new Date(Date.now() + 3_600_000),
    ...over,
  });

  const signedCookie = (payload: Record<string, unknown>) => `signup_device=${tokens.signCookieValue(payload, 'signup-device', 3600)}`;
  /** The cookie of the browser whose sign-up made this password hash. */
  const signupDevice = (madeHash: string) => signedCookie({ p: tokens.hashToken(madeHash) });

  it('verify: uses the token once, marks the email verified and signs in the browser that signed up', async () => {
    m('emailToken').findUnique.mockResolvedValue(row());
    m('emailToken').updateMany.mockResolvedValue({ count: 1 });
    m('user').findUnique.mockResolvedValue(user({ emailVerifiedAt: null }));
    m('user').update.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => user(data));
    const res = await call('POST', '/api/auth/verify', { token: TOKEN }, [signupDevice(passwordHash)]);
    expect(res.status).toBe(200);
    expect(m('emailToken').updateMany).toHaveBeenCalledWith({
      where: { id: 3, usedAt: null, expiresAt: { gt: expect.any(Date) } },
      data: { usedAt: expect.any(Date) },
    });
    expect(m('user').update.mock.calls[0]![0].data).toEqual({ emailVerifiedAt: expect.any(Date) });
    expect(setCookies(res)).toMatch(/access_token=.+refresh_token=/s);
    expect(cookieValue(res, 'signup_device')).toBe('signup_device=');
    expect((await json(res)).user).toMatchObject({ id: 5 });
  });

  it.each([
    ['no sign-up cookie (another browser)', () => []],
    ['the cookie of a sign-up that did not create the account', () => [signupDevice('$argon2id$another-hash')]],
    ['a cookie tied only to the email', () => [signedCookie({ e: tokens.hashToken('nikos@example.com') })]],
    ['a forged cookie', () => ['signup_device=forged']],
  ])(
    'verify with %s confirms the email, clears the sign-up password and hands out a set-password token, but signs nobody in',
    async (_label, cookies) => {
      // The case this guards: a stranger signed up with your email and chose the password; you open the link.
      m('emailToken').findUnique.mockResolvedValue(row());
      m('emailToken').updateMany.mockResolvedValue({ count: 1 });
      m('user').findUnique.mockResolvedValue(user({ emailVerifiedAt: null }));
      m('user').update.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => user(data));
      const res = await call('POST', '/api/auth/verify', { token: TOKEN }, cookies());
      expect(res.status).toBe(200);
      const body = await json(res);
      // The email lets the page say whose account this is: the link may have been sent on by someone else.
      expect(body).toEqual({ verified: true, resetToken: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/), email: 'nikos@example.com' });
      // The stranger's password stops working at once, and any session is gone.
      expect(m('user').update.mock.calls[0]![0].data).toEqual({ emailVerifiedAt: expect.any(Date), passwordHash: null });
      expect(m('refreshToken').deleteMany).toHaveBeenCalledWith({ where: { userId: 5 } });
      // The token is a normal single-use reset token: only its hash is stored.
      expect(m('emailToken').create.mock.calls[0]![0].data).toMatchObject({
        userId: 5,
        purpose: 'RESET_PASSWORD',
        tokenHash: tokens.hashToken(body['resetToken'] as string),
      });
      expect(setCookies(res)).not.toMatch(/access_token=[^;]|refresh_token=[^;]/);
      expect(m('refreshToken').create).not.toHaveBeenCalled();
    },
  );

  it('verify of an already verified account from another browser changes nothing and hands out no token', async () => {
    m('emailToken').findUnique.mockResolvedValue(row());
    m('emailToken').updateMany.mockResolvedValue({ count: 1 });
    m('user').findUnique.mockResolvedValue(user());
    const res = await call('POST', '/api/auth/verify', { token: TOKEN });
    expect(await json(res)).toEqual({ verified: true });
    expect(m('user').update).not.toHaveBeenCalled();
    expect(m('emailToken').create).not.toHaveBeenCalled();
    expect(setCookies(res)).not.toMatch(/access_token=[^;]/);
  });

  it.each([
    ['used', { usedAt: new Date() }],
    ['expired', { expiresAt: new Date(Date.now() - 1000) }],
    ['for another purpose', { purpose: 'RESET_PASSWORD' }],
    ['unknown', null],
  ] as const)('verify refuses a token that is %s', async (_label, overrides) => {
    m('emailToken').findUnique.mockResolvedValue(overrides ? row(overrides) : null);
    const res = await call('POST', '/api/auth/verify', { token: TOKEN });
    expect(res.status).toBe(400);
    expect((await json(res)).error).toMatch(/no longer works/);
    expect(m('emailToken').updateMany).not.toHaveBeenCalled();
    expect(setCookies(res)).not.toMatch(/access_token/);
  });

  it('verify loses a race for the same token safely', async () => {
    m('emailToken').findUnique.mockResolvedValue(row());
    m('emailToken').updateMany.mockResolvedValue({ count: 0 });
    expect((await call('POST', '/api/auth/verify', { token: TOKEN })).status).toBe(400);
  });

  it('reset: sets the password, verifies the email, revokes every session and signs in fresh', async () => {
    m('emailToken').findUnique.mockResolvedValue(row({ purpose: 'RESET_PASSWORD' }));
    m('emailToken').updateMany.mockResolvedValue({ count: 1 });
    m('user').findUnique.mockResolvedValue(user({ emailVerifiedAt: null }));
    m('user').update.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => user(data));
    m('oAuthAccount').deleteMany.mockResolvedValue({ count: 0 });
    const res = await call('POST', '/api/auth/reset', { token: TOKEN, password: 'New-pass-77' });
    expect(res.status).toBe(200);
    const data = m('user').update.mock.calls[0]![0].data as Record<string, unknown>;
    expect(data['passwordHash']).toMatch(/^\$argon2id\$/);
    expect(data['emailVerifiedAt']).toBeInstanceOf(Date);
    expect(m('refreshToken').deleteMany).toHaveBeenCalledWith({ where: { userId: 5 } });
    expect(m('emailToken').deleteMany).toHaveBeenCalledWith({ where: { userId: 5 } });
    expect(setCookies(res)).toMatch(/refresh_token=/);
    await vi.waitFor(() => expect(logged.join('\n')).toContain('Your Fantasy Land password was changed'));
    expect(logged.join('\n')).not.toContain('Google sign-in was unlinked');
  });

  it.each([
    ['removes the Google link of an account with a password, and says so', true],
    ['keeps the Google link of an account without one', false],
  ])('reset %s', async (_label, hadPassword) => {
    clientIp = `203.0.113.${hadPassword ? 20 : 21}`;
    m('emailToken').findUnique.mockResolvedValue(row({ purpose: 'RESET_PASSWORD' }));
    m('emailToken').updateMany.mockResolvedValue({ count: 1 });
    m('user').findUnique.mockResolvedValue(user(hadPassword ? {} : { passwordHash: null }));
    m('user').update.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => user(data));
    m('oAuthAccount').deleteMany.mockResolvedValue({ count: 1 });
    expect((await call('POST', '/api/auth/reset', { token: TOKEN, password: 'New-pass-77' })).status).toBe(200);
    expect(m('oAuthAccount').deleteMany.mock.calls).toEqual(hadPassword ? [[{ where: { userId: 5, provider: 'google' } }]] : []);
    await vi.waitFor(() => expect(logged.join('\n')).toContain('password was just changed'));
    expect(logged.join('\n').includes('Google sign-in was unlinked')).toBe(hadPassword);
  });

  it('reset reports a weak password as a form error before using the token', async () => {
    const res = await call('POST', '/api/auth/reset', { token: TOKEN, password: 'short' });
    expect(res.status).toBe(400);
    expect((await json(res)).fields).toHaveProperty('password');
    expect(m('emailToken').findUnique).not.toHaveBeenCalled();
  });

  it('issuing a link deletes the older one of the same purpose', async () => {
    m('user').findUnique.mockResolvedValue(user());
    await call('POST', '/api/auth/forgot', { email: 'nikos@example.com' });
    await vi.waitFor(() => expect(m('emailToken').create).toHaveBeenCalled());
    expect(m('emailToken').deleteMany).toHaveBeenCalledWith({ where: { userId: 5, purpose: 'RESET_PASSWORD' } });
  });
});

describe('sign-up to verify link, end to end', () => {
  /** Users and links kept in memory, so the requests build on each other as they would on the database. */
  function store() {
    const users: Record<string, unknown>[] = [];
    const links: Record<string, unknown>[] = [];
    m('user').findUnique.mockImplementation(
      async ({ where }: { where: { id?: number; email?: string } }) =>
        users.find((u) => (where.id === undefined ? u['email'] === where.email : u['id'] === where.id)) ?? null,
    );
    m('user').create.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => {
      const created = { id: users.length + 1, emailVerifiedAt: null, ...data };
      users.push(created);
      return created;
    });
    m('user').update.mockImplementation(async ({ where, data }: { where: { id: number }; data: Record<string, unknown> }) =>
      Object.assign(users.find((u) => u['id'] === where.id)!, data),
    );
    m('emailToken').create.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => {
      links.push({ id: links.length + 1, usedAt: null, ...data });
    });
    m('emailToken').findUnique.mockImplementation(
      async ({ where }: { where: { tokenHash: string } }) => links.find((l) => l['tokenHash'] === where.tokenHash) ?? null,
    );
    m('emailToken').updateMany.mockResolvedValue({ count: 1 });
    return users;
  }

  /** Signs up and waits for the background work. Returns the answer and the cookie this browser now holds. */
  async function signUp(password: string) {
    const res = await call('POST', '/api/auth/signup', { ...signup, password });
    await Promise.all(background.mock.results.map((r) => r.value as Promise<void>));
    return { res, cookie: cookieValue(res, 'signup_device')! };
  }

  it('signs in the browser that created the account and keeps the password chosen there', async () => {
    clientIp = '203.0.113.12';
    const users = store();
    const { cookie } = await signUp(GOOD_PASSWORD);
    const chosen = users[0]!['passwordHash'];
    const res = await call('POST', '/api/auth/verify', { token: lastLinkToken() }, [cookie]);
    expect(await json(res)).toMatchObject({ user: { id: 1 } });
    expect(setCookies(res)).toMatch(/access_token=.+refresh_token=/s);
    expect(users[0]).toMatchObject({ emailVerifiedAt: expect.any(Date), passwordHash: chosen });
  });

  it("clears a stranger's password when the owner signs up later and then opens the stranger's verify link", async () => {
    clientIp = '203.0.113.13';
    const users = store();
    await signUp('Stranger#2026');
    const firstLink = lastLinkToken();
    const owner = await signUp(GOOD_PASSWORD);
    expect(users).toHaveLength(1);
    const res = await call('POST', '/api/auth/verify', { token: firstLink }, [owner.cookie]);
    expect(await json(res)).toEqual({ verified: true, resetToken: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/), email: 'nikos@example.com' });
    expect(users[0]!['passwordHash']).toBeNull();
    expect(setCookies(res)).not.toMatch(/access_token=[^;]|refresh_token=[^;]/);
    expect(m('refreshToken').create).not.toHaveBeenCalled();
  });

  it('answers a new and a registered email alike: status, body and cookies', async () => {
    clientIp = '203.0.113.14';
    store();
    // Everything but the cookie's value and the time: its name, attributes and the length of the value.
    const shape = async ({ res }: { res: Response }) => ({
      status: res.status,
      body: await json(res),
      cookies: res.headers
        .getSetCookie()
        .map((c) => c.replace(/Expires=[^;]+/i, 'Expires').replace(/^([^=]+)=([^;]*)/, (_all, name: string, value: string) => `${name}=${value.length}`)),
    });
    const fresh = await shape(await signUp(GOOD_PASSWORD));
    const known = await shape(await signUp(GOOD_PASSWORD));
    expect(fresh.cookies.join('\n')).toMatch(/signup_device=\d+;/);
    expect(known).toEqual(fresh);
  });
});

describe('resend and forgot', () => {
  it('answers 202 for an unknown address and sends nothing', async () => {
    m('user').findUnique.mockResolvedValue(null);
    for (const path of ['/api/auth/forgot', '/api/auth/resend-verification']) {
      const res = await call('POST', path, { email: 'nobody@example.com' });
      expect(res.status).toBe(202);
    }
    await vi.waitFor(() => expect(background).toHaveBeenCalledTimes(2));
    await Promise.all(background.mock.results.map((r) => r.value));
    expect(m('emailToken').create).not.toHaveBeenCalled();
    expect(logged.join('\n')).not.toContain('Email (not sent');
  });

  it('sends at most one email per address per minute', async () => {
    m('user').findUnique.mockResolvedValue(user({ emailVerifiedAt: null }));
    m('emailToken').count.mockResolvedValue(1);
    expect((await call('POST', '/api/auth/resend-verification', { email: 'nikos@example.com' })).status).toBe(202);
    await vi.waitFor(() => expect(m('emailToken').count).toHaveBeenCalled());
    expect(m('emailToken').create).not.toHaveBeenCalled();
  });

  it("doesn't resend a verification link to a verified account", async () => {
    m('user').findUnique.mockResolvedValue(user());
    await call('POST', '/api/auth/resend-verification', { email: 'nikos@example.com' });
    await vi.waitFor(() => expect(background).toHaveBeenCalledOnce());
    await background.mock.results[0]!.value;
    expect(m('emailToken').create).not.toHaveBeenCalled();
  });
});

describe('POST /api/auth/login', () => {
  const login = (body: Record<string, unknown>) => call('POST', '/api/auth/login', { email: 'nikos@example.com', password: GOOD_PASSWORD, ...body });

  it('signs in a verified player', async () => {
    m('user').findUnique.mockResolvedValue(user());
    const res = await login({});
    expect(res.status).toBe(200);
    expect((await json(res)).user).toEqual({ id: 5, name: 'Nikos Galis', email: 'nikos@example.com', role: 'USER' });
  });

  it('answers the right password of an unverified account like a wrong password or an unknown email', async () => {
    // Otherwise signing up with someone's email and then signing in would tell whether that email had an account.
    const answer = async (res: Response) => ({ status: res.status, body: await json(res), session: /access_token|refresh_token/.test(setCookies(res)) });
    m('user').findUnique.mockResolvedValue(user({ emailVerifiedAt: null }));
    const unverified = await answer(await login({}));
    m('user').findUnique.mockResolvedValue(user());
    const wrongPassword = await answer(await login({ password: 'Wrong#2026x' }));
    m('user').findUnique.mockResolvedValue(null);
    const unknown = await answer(await login({}));
    expect(unverified).toEqual({ status: 401, body: { error: 'Incorrect email or password.' }, session: false });
    expect(wrongPassword).toEqual(unverified);
    expect(unknown).toEqual(unverified);
  });

  it('blocks an account after 20 wrong passwords in an hour, whatever the IP (createApp wiring)', async () => {
    m('user').findUnique.mockResolvedValue(user());
    // Its own email, so this counter never touches the other tests; one IP per attempt stays under the per-IP limit.
    const spray = (i: number, password: string) => {
      clientIp = `203.0.113.${i}`;
      return call('POST', '/api/auth/login', { email: 'Sprayed@Example.com ', password });
    };
    for (let i = 1; i <= 20; i++) expect((await spray(i, 'Wrong#2026x')).status).toBe(401);
    const blocked = await spray(21, GOOD_PASSWORD);
    expect(blocked.status).toBe(429);
    expect((await json(blocked)).error).toBe('Too many sign-in attempts for this account. Try again in an hour.');
    // Another account from the same IP is not affected.
    expect((await call('POST', '/api/auth/login', { email: 'other@example.com', password: GOOD_PASSWORD })).status).toBe(200);
  });

  it('gives Google-only accounts and players at the admin login the generic error', async () => {
    m('user').findUnique.mockResolvedValue(user({ passwordHash: null }));
    expect(await (await login({})).json()).toEqual({ error: 'Incorrect email or password.' });
    m('user').findUnique.mockResolvedValue(user());
    expect((await login({ area: 'admin' })).status).toBe(401);
  });
});

describe('refresh for players', () => {
  it('refuses a session whose email is not verified', async () => {
    m('refreshToken').findUnique.mockResolvedValue({
      id: 1, userId: 5, createdAt: new Date(), expiresAt: new Date(Date.now() + 86_400_000), revokedAt: null,
      user: user({ emailVerifiedAt: null }),
    });
    const res = await call('POST', '/api/auth/refresh', undefined, ['refresh_token=raw']);
    expect(res.status).toBe(401);
    expect(m('refreshToken').create).not.toHaveBeenCalled();
  });
});

describe('Google sign-in', () => {
  const env = { GOOGLE_CLIENT_ID: 'client-id', GOOGLE_CLIENT_SECRET: 'client-secret' };
  let visitor = 0;
  beforeEach(() => {
    Object.assign(process.env, env);
    // The Google limiter allows 20 requests per 15 minutes: one bucket per test keeps them independent.
    clientIp = `198.51.100.${++visitor}`;
  });
  afterEach(() => {
    clientIp = undefined;
    delete process.env.GOOGLE_CLIENT_ID;
    delete process.env.GOOGLE_CLIENT_SECRET;
  });

  /** Fakes Google's token and userinfo endpoints; everything else goes to the real fetch. `claims`: of the ID token. */
  function fakeGoogle(info: Record<string, unknown>, claims?: Record<string, unknown>) {
    const idToken = claims && ['{"alg":"none"}', JSON.stringify(claims), 'sig'].map((part) => Buffer.from(part).toString('base64url')).join('.');
    vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url === 'https://oauth2.googleapis.com/token') return Response.json({ access_token: 'at', id_token: idToken });
      if (url === 'https://openidconnect.googleapis.com/v1/userinfo') return Response.json(info);
      return realFetch(input, init);
    });
  }
  /** Starts the flow and returns the state cookie plus the state Google would send back. */
  async function start() {
    const res = await call('GET', '/api/auth/google');
    expect(res.status).toBe(303);
    const location = new URL(res.headers.get('location')!);
    expect(location.origin + location.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(location.searchParams.get('code_challenge_method')).toBe('S256');
    expect(location.searchParams.get('redirect_uri')).toBe('http://localhost:3000/api/auth/google/callback');
    return { cookie: cookieValue(res, 'google_oauth')!, state: location.searchParams.get('state')! };
  }
  const callback = (cookie: string, state: string) => call('GET', `/api/auth/google/callback?code=abc&state=${state}`, undefined, [cookie]);
  const info = { sub: 'g-1', email: 'Nikos@example.com', email_verified: true, given_name: 'Nikos', family_name: 'Galis' };
  /** ID token of a Google Workspace account: Google vouches for its address. */
  const workspace = { iss: 'https://accounts.google.com', aud: 'client-id', sub: 'g-1', hd: 'example.com' };

  it('is off (404) without a client id and secret', async () => {
    delete process.env.GOOGLE_CLIENT_ID;
    expect((await call('GET', '/api/auth/google')).status).toBe(404);
  });

  it('refuses a callback whose state does not match the cookie', async () => {
    const { cookie } = await start();
    const res = await callback(cookie, 'x'.repeat(43));
    expect(res.headers.get('location')).toBe('/login?error=google');
    expect(m('oAuthAccount').findUnique).not.toHaveBeenCalled();
  });

  it('refuses an unverified Google email', async () => {
    const { cookie, state } = await start();
    fakeGoogle({ ...info, email_verified: false });
    expect((await callback(cookie, state)).headers.get('location')).toBe('/login?error=google');
  });

  it('signs in an already linked account', async () => {
    const { cookie, state } = await start();
    fakeGoogle(info);
    m('oAuthAccount').findUnique.mockResolvedValue({ user: user() });
    const res = await callback(cookie, state);
    expect(res.headers.get('location')).toBe('/');
    expect(setCookies(res)).toMatch(/refresh_token=/);
  });

  it('links a verified account with the same Workspace email, keeps its password and tells the owner', async () => {
    const { cookie, state } = await start();
    fakeGoogle(info, workspace);
    m('oAuthAccount').findUnique.mockResolvedValue(null);
    m('user').findUnique.mockResolvedValue(user());
    m('user').update.mockResolvedValue(user());
    m('oAuthAccount').create.mockResolvedValue({});
    const res = await callback(cookie, state);
    expect(res.headers.get('location')).toBe('/');
    expect(m('user').update.mock.calls[0]![0].data).toEqual({});
    expect(m('oAuthAccount').create.mock.calls[0]![0].data).toEqual({ userId: 5, provider: 'google', providerUserId: 'g-1', email: 'nikos@example.com' });
    expect(m('refreshToken').deleteMany).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(logged.join('\n')).toContain('Google sign-in was added to your Fantasy Land account'));
  });

  it('links a Gmail address without a Workspace domain', async () => {
    const { cookie, state } = await start();
    fakeGoogle({ ...info, email: 'nikos@gmail.com' });
    m('oAuthAccount').findUnique.mockResolvedValue(null);
    m('user').findUnique.mockResolvedValue(user({ email: 'nikos@gmail.com' }));
    m('user').update.mockResolvedValue(user({ email: 'nikos@gmail.com' }));
    m('oAuthAccount').create.mockResolvedValue({});
    expect((await callback(cookie, state)).headers.get('location')).toBe('/');
    expect(m('oAuthAccount').create).toHaveBeenCalledOnce();
  });

  it.each([
    ['no ID token', info, undefined],
    ['no Workspace domain', info, { ...workspace, hd: undefined }],
    ['an ID token for another app', info, { ...workspace, aud: 'other' }],
    ['an ID token of another person', info, { ...workspace, sub: 'g-2' }],
    ['an ID token from another issuer', info, { ...workspace, iss: 'https://evil.example' }],
    ['a look-alike of gmail.com', { ...info, email: 'nikos@notgmail.com' }, undefined],
  ])('neither links nor signs up when Google does not vouch for the address, and answers the same either way: %s', async (_label, profile, claims) => {
    for (const existing of [user(), user({ emailVerifiedAt: null }), user({ role: 'ADMIN' }), null]) {
      const { cookie, state } = await start();
      fakeGoogle(profile, claims);
      m('oAuthAccount').findUnique.mockResolvedValue(null);
      m('user').findUnique.mockResolvedValue(existing);
      const res = await callback(cookie, state);
      expect(res.headers.get('location')).toBe('/login?error=google-link');
      expect(setCookies(res)).not.toMatch(/access_token=[^;]|refresh_token=[^;]|google_pending=[^;]/);
    }
    expect(m('oAuthAccount').create).not.toHaveBeenCalled();
    expect(m('user').update).not.toHaveBeenCalled();
  });

  describe('Link Google on My account', () => {
    const signedIn = (role = 'USER') => [`access_token=${tokens.signAccessToken({ id: 5, role })}`];
    async function startLink() {
      m('user').findUnique.mockResolvedValue(user());
      const res = await call('POST', '/api/auth/google/link', undefined, signedIn());
      expect(res.status).toBe(200);
      const target = new URL((await json(res))['url'] as string);
      expect(target.origin).toBe('https://accounts.google.com');
      return { cookie: cookieValue(res, 'google_oauth')!, state: target.searchParams.get('state')! };
    }

    it('links any Google account with the same email, opens no new session and tells the owner', async () => {
      const { cookie, state } = await startLink();
      fakeGoogle(info);
      m('oAuthAccount').create.mockResolvedValue({});
      const res = await callback(cookie, state);
      expect(res.headers.get('location')).toBe('/account?google=linked');
      expect(m('oAuthAccount').create.mock.calls[0]![0].data).toEqual({ userId: 5, provider: 'google', providerUserId: 'g-1', email: 'nikos@example.com' });
      expect(m('refreshToken').create).not.toHaveBeenCalled();
      await vi.waitFor(() => expect(logged.join('\n')).toContain('Google sign-in was added'));
    });

    it('refuses a Google account with another email', async () => {
      const { cookie, state } = await startLink();
      fakeGoogle({ ...info, email: 'other@gmail.com' });
      expect((await callback(cookie, state)).headers.get('location')).toBe('/account?google=email');
      expect(m('oAuthAccount').create).not.toHaveBeenCalled();
    });

    it('reports a Google account that is already linked', async () => {
      const { cookie, state } = await startLink();
      fakeGoogle(info);
      m('oAuthAccount').create.mockRejectedValue(knownError('P2002'));
      expect((await callback(cookie, state)).headers.get('location')).toBe('/account?google=taken');
    });

    it.each([
      ['deactivated', { status: 'INACTIVE' }],
      ['promoted to admin', { role: 'ADMIN' }],
    ])('refuses a user %s meanwhile', async (_label, over) => {
      const { cookie, state } = await startLink();
      fakeGoogle(info);
      m('user').findUnique.mockResolvedValue(user(over));
      expect((await callback(cookie, state)).headers.get('location')).toBe('/account?google=failed');
      expect(m('oAuthAccount').create).not.toHaveBeenCalled();
    });

    it('goes back to My account when Google refuses or the state is wrong', async () => {
      const { cookie } = await startLink();
      expect((await callback(cookie, 'x'.repeat(43))).headers.get('location')).toBe('/account?google=failed');
    });

    it.each(['link', 'confirm'])('%s needs a signed-in player, not an admin', async (action) => {
      expect((await call('POST', `/api/auth/google/${action}`)).status).toBe(401);
      m('user').findUnique.mockResolvedValue(user({ role: 'ADMIN' }));
      expect((await call('POST', `/api/auth/google/${action}`, undefined, signedIn('ADMIN'))).status).toBe(403);
    });
  });

  describe('Confirm with Google on My account', () => {
    const access = () => `access_token=${tokens.signAccessToken({ id: 5, role: 'USER' })}`;
    async function startConfirm() {
      m('user').findUnique.mockResolvedValue(user({ passwordHash: null, oauthAccounts: [{ email: 'nikos@example.com', providerUserId: 'g-1' }] }));
      const res = await call('POST', '/api/auth/google/confirm', undefined, [access()]);
      expect(res.status).toBe(200);
      return { cookie: cookieValue(res, 'google_oauth')!, state: new URL((await json(res))['url'] as string).searchParams.get('state')! };
    }

    it('lets this browser use the account page for 10 minutes, and changes nothing else', async () => {
      const { cookie, state } = await startConfirm();
      fakeGoogle(info);
      m('oAuthAccount').findUnique.mockResolvedValue({ userId: 5 });
      const res = await callback(cookie, state);
      expect(res.headers.get('location')).toBe('/account?google=confirmed');
      expect(setCookies(res)).toMatch(/google_confirmed=[^;]+; Max-Age=600; Path=\/api\/account; .*HttpOnly/);
      expect(m('refreshToken').create).not.toHaveBeenCalled();
      expect(m('oAuthAccount').create).not.toHaveBeenCalled();
      const account = await call('GET', '/api/account', undefined, [access(), cookieValue(res, 'google_confirmed')!]);
      expect(await json(account)).toMatchObject({ hasPassword: false, googleConfirmed: true });
    });

    it.each([
      ['linked to another user', { userId: 6 }],
      ['linked to nobody', null],
    ])('refuses a Google account %s', async (_label, link) => {
      const { cookie, state } = await startConfirm();
      fakeGoogle(info);
      m('oAuthAccount').findUnique.mockResolvedValue(link);
      const res = await callback(cookie, state);
      expect(res.headers.get('location')).toBe('/account?google=other');
      expect(setCookies(res)).not.toMatch(/google_confirmed=[^;]/);
    });

    it('goes back to My account when Google does not finish', async () => {
      const { cookie } = await startConfirm();
      expect((await callback(cookie, 'x'.repeat(43))).headers.get('location')).toBe('/account?google=unconfirmed');
    });
  });

  it('refuses admin accounts, linked or matched by email: no link, no session', async () => {
    let { cookie, state } = await start();
    fakeGoogle(info);
    m('oAuthAccount').findUnique.mockResolvedValue({ user: user({ role: 'ADMIN' }) });
    let res = await callback(cookie, state);
    expect(res.headers.get('location')).toBe('/login?error=google-admin');
    expect(setCookies(res)).not.toMatch(/refresh_token=[^;]/);

    ({ cookie, state } = await start());
    fakeGoogle(info, workspace);
    m('oAuthAccount').findUnique.mockResolvedValue(null);
    m('user').findUnique.mockResolvedValue(user({ role: 'ADMIN' }));
    res = await callback(cookie, state);
    expect(res.headers.get('location')).toBe('/login?error=google-admin');
    expect(m('oAuthAccount').create).not.toHaveBeenCalled();
    expect(m('refreshToken').create).not.toHaveBeenCalled();
  });

  it('takes over an unverified pre-registered account: clears its password and sessions first', async () => {
    const { cookie, state } = await start();
    fakeGoogle(info, workspace);
    m('oAuthAccount').findUnique.mockResolvedValue(null);
    m('user').findUnique.mockResolvedValue(user({ emailVerifiedAt: null }));
    m('user').update.mockResolvedValue(user());
    m('oAuthAccount').create.mockResolvedValue({});
    m('emailToken').deleteMany.mockResolvedValue({ count: 1 });
    const res = await callback(cookie, state);
    expect(res.headers.get('location')).toBe('/');
    expect(m('user').update.mock.calls[0]![0].data).toEqual({ emailVerifiedAt: expect.any(Date), passwordHash: null });
    expect(m('emailToken').deleteMany).toHaveBeenCalledWith({ where: { userId: 5 } });
    expect(m('refreshToken').deleteMany).toHaveBeenCalledWith({ where: { userId: 5 } });
  });

  it('refuses an inactive account', async () => {
    const { cookie, state } = await start();
    fakeGoogle(info);
    m('oAuthAccount').findUnique.mockResolvedValue({ user: user({ status: 'INACTIVE' }) });
    const res = await callback(cookie, state);
    expect(res.headers.get('location')).toBe('/login?error=google');
    expect(setCookies(res)).not.toMatch(/refresh_token=[^;]/);
  });

  it('sends a new user to /signup/google with a pending cookie, then creates a verified account', async () => {
    const { cookie, state } = await start();
    fakeGoogle(info, workspace);
    m('oAuthAccount').findUnique.mockResolvedValue(null);
    m('user').findUnique.mockResolvedValue(null);
    const res = await callback(cookie, state);
    expect(res.headers.get('location')).toBe('/signup/google');
    const pending = cookieValue(res, 'google_pending')!;
    expect(setCookies(res)).toMatch(/google_pending=[^;]+; Max-Age=1800; Path=\/api\/auth\/google; .*HttpOnly/);

    const view = await call('GET', '/api/auth/google/pending', undefined, [pending]);
    expect(await view.json()).toEqual({ email: 'nikos@example.com', firstName: 'Nikos', lastName: 'Galis' });

    m('user').create.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({ id: 11, ...data }));
    const { email: _e, password: _p, ...profile } = signup;
    const done = await call('POST', '/api/auth/google/complete', profile, [pending]);
    expect(done.status).toBe(201);
    const data = m('user').create.mock.calls[0]![0].data as Record<string, unknown>;
    expect(data).toMatchObject({ email: 'nikos@example.com', passwordHash: null, emailVerifiedAt: expect.any(Date), oauthAccounts: { create: { provider: 'google', providerUserId: 'g-1', email: 'nikos@example.com' } } });
    expect(setCookies(done)).toMatch(/refresh_token=/);
  });

  it('refuses to finish a Google sign-up without (or with a forged) pending cookie', async () => {
    const { email: _e, password: _p, ...profile } = signup;
    expect((await call('POST', '/api/auth/google/complete', profile)).status).toBe(400);
    const forged = tokens.signCookieValue({ sub: 'x', email: 'a@b.co', firstName: '', lastName: '' }, 'google-state', 60);
    expect((await call('POST', '/api/auth/google/complete', profile, [`google_pending=${forged}`])).status).toBe(400);
    expect(m('user').create).not.toHaveBeenCalled();
  });

  it('answers 409 when the account appeared meanwhile', async () => {
    const pending = `google_pending=${tokens.signCookieValue({ sub: 'g-1', email: 'nikos@example.com', firstName: 'N', lastName: 'G' }, 'google-pending', 60)}`;
    m('user').create.mockRejectedValue(knownError('P2002'));
    const { email: _e, password: _p, ...profile } = signup;
    expect((await call('POST', '/api/auth/google/complete', profile, [pending])).status).toBe(409);
  });
});

describe('/api/account', () => {
  const me = (over: Record<string, unknown> = {}) => user({ countryCode: 'GR', dateOfBirth: new Date('1990-07-23'), city: 'Athens', favouriteTeamCode: 'PAN', marketingOptIn: false, lastName: 'Galis', oauthAccounts: [], ...over });
  const signedIn = (id = 5, role = 'USER') => [`access_token=${tokens.signAccessToken({ id, role })}`];
  const as = (row: object) => m('user').findUnique.mockResolvedValue(row);
  /** A Google-only account, and the cookie of a browser that confirmed with Google. */
  const googleOnly = () => me({ passwordHash: null, oauthAccounts: [{ email: 'nikos@example.com', providerUserId: 'g-1' }] });
  const confirmed = (payload: object = {}, audience = 'google-confirmed') =>
    `google_confirmed=${tokens.signCookieValue({ userId: 5, sub: 'g-1', ...payload }, audience, 600)}`;

  it('needs a signed-in, verified user', async () => {
    expect((await call('GET', '/api/account')).status).toBe(401);
    as(me({ emailVerifiedAt: null }));
    expect((await call('GET', '/api/account', undefined, signedIn())).status).toBe(401);
  });

  it('returns only the own account, without the password hash', async () => {
    as(me({ oauthAccounts: [{ email: 'nikos@example.com' }] }));
    const res = await call('GET', '/api/account', undefined, signedIn());
    const body = await res.json();
    expect(body).toMatchObject({ id: 5, dateOfBirth: '1990-07-23', hasPassword: true, google: { email: 'nikos@example.com' } });
    expect(JSON.stringify(body)).not.toContain('argon2');
    expect(m('user').findUnique.mock.calls.every(([arg]) => (arg as { where: { id: number } }).where.id === 5)).toBe(true);
  });

  it('updates the profile, keeps the email and rebuilds the display name', async () => {
    as(me());
    m('user').update.mockResolvedValue(me());
    const res = await call('PATCH', '/api/account', { firstName: 'Nick', email: 'evil@example.com', role: 'ADMIN' }, signedIn());
    expect(res.status).toBe(200);
    expect(m('user').update.mock.calls[0]![0]).toEqual({ where: { id: 5 }, data: { firstName: 'Nick', name: 'Nick Galis' } });
  });

  it('changes the password only with the current one, then revokes other sessions', async () => {
    as(me());
    const wrong = await call('POST', '/api/account/password', { currentPassword: 'Nope#1234', newPassword: 'Better#2027' }, signedIn());
    expect(wrong.status).toBe(400);
    m('user').update.mockResolvedValue(me());
    const ok = await call('POST', '/api/account/password', { currentPassword: GOOD_PASSWORD, newPassword: 'Better#2027' }, signedIn());
    expect(ok.status).toBe(200);
    expect(m('refreshToken').deleteMany).toHaveBeenCalledWith({ where: { userId: 5 } });
    expect(setCookies(ok)).toMatch(/refresh_token=/);
  });

  it('lets a Google-only account set a password after confirming with Google, once', async () => {
    as(googleOnly());
    m('user').update.mockResolvedValue(me());
    const res = await call('POST', '/api/account/password', { newPassword: 'Better#2027' }, [...signedIn(), confirmed()]);
    expect(res.status).toBe(200);
    expect(cookieValue(res, 'google_confirmed')).toBe('google_confirmed=');
  });

  it.each([
    ['no confirmation', () => []],
    ['the confirmation of another user', () => [confirmed({ userId: 6 })]],
    ['the confirmation of a Google account no longer linked', () => [confirmed({ sub: 'g-2' })]],
    ['a cookie signed for something else', () => [confirmed({}, 'google-state')]],
    ['a forged cookie', () => ['google_confirmed=forged']],
  ])('refuses to set a password on, or delete, a Google-only account with %s', async (_label, cookies) => {
    as(googleOnly());
    const session = [...signedIn(), ...cookies()];
    expect((await call('POST', '/api/account/password', { newPassword: 'Better#2027' }, session)).status).toBe(403);
    expect((await call('DELETE', '/api/account', { confirm: 'DELETE' }, session)).status).toBe(403);
    expect(await json(await call('GET', '/api/account', undefined, session))).toMatchObject({ googleConfirmed: false });
    expect(m('user').update).not.toHaveBeenCalled();
    expect(m('user').delete).not.toHaveBeenCalled();
  });

  it('a Google confirmation never replaces the password of an account that has one', async () => {
    as(me({ oauthAccounts: [{ email: 'nikos@example.com', providerUserId: 'g-1' }] }));
    const session = [...signedIn(), confirmed()];
    expect((await call('POST', '/api/account/password', { newPassword: 'Better#2027' }, session)).status).toBe(400);
    expect((await call('DELETE', '/api/account', { confirm: 'DELETE' }, session)).status).toBe(400);
    expect(m('user').delete).not.toHaveBeenCalled();
  });

  it('unlinks Google only when a password exists', async () => {
    as(me({ passwordHash: null, oauthAccounts: [{ email: 'x' }] }));
    expect((await call('DELETE', '/api/account/google', undefined, signedIn())).status).toBe(400);
    expect(m('oAuthAccount').deleteMany).not.toHaveBeenCalled();
  });

  it('deletes the account with the password, never an admin', async () => {
    as(me());
    expect((await call('DELETE', '/api/account', { password: 'wrong' }, signedIn())).status).toBe(400);
    const res = await call('DELETE', '/api/account', { password: GOOD_PASSWORD }, signedIn());
    expect(res.status).toBe(204);
    expect(m('user').delete).toHaveBeenCalledWith({ where: { id: 5 } });
    as(me({ role: 'ADMIN' }));
    expect((await call('DELETE', '/api/account', { password: GOOD_PASSWORD }, signedIn(5, 'ADMIN'))).status).toBe(403);
  });

  it('stops after 10 wrong passwords per user, counted over both routes; other form errors do not count', async () => {
    as(me({ id: 77 }));
    const change = (currentPassword: string, newPassword = 'Better#2027') =>
      call('POST', '/api/account/password', { currentPassword, newPassword }, signedIn(77));
    for (let i = 0; i < 4; i++) expect((await change(GOOD_PASSWORD, 'weak')).status).toBe(400);
    for (let i = 0; i < 5; i++) expect((await change('Nope#1234')).status).toBe(400);
    for (let i = 0; i < 5; i++) expect((await call('DELETE', '/api/account', { password: 'Nope#1234' }, signedIn(77))).status).toBe(400);

    const blocked = await change(GOOD_PASSWORD);
    expect(blocked.status).toBe(429);
    expect((await json(blocked)).error).toMatch(/Too many wrong passwords/);
    expect((await call('DELETE', '/api/account', { password: GOOD_PASSWORD }, signedIn(77))).status).toBe(429);
    expect(m('user').update).not.toHaveBeenCalled();
    expect(m('user').delete).not.toHaveBeenCalled();
    // The rest of the account, and other users, still work.
    expect((await call('GET', '/api/account', undefined, signedIn(77))).status).toBe(200);
    as(me({ id: 78 }));
    expect((await call('POST', '/api/account/password', { currentPassword: 'Nope#1234', newPassword: 'Better#2027' }, signedIn(78))).status).toBe(400);
  });

  it('deletes a Google-only account after confirming with Google and typing DELETE', async () => {
    as(googleOnly());
    const session = [...signedIn(), confirmed()];
    expect((await call('DELETE', '/api/account', { confirm: 'delete' }, session)).status).toBe(400);
    expect((await call('DELETE', '/api/account', { confirm: 'DELETE' }, session)).status).toBe(204);
  });
});

describe('GET /api/public/teams', () => {
  it('lists current-season teams without signing in', async () => {
    const res = await call('GET', '/api/public/teams');
    expect(await json(res)).toEqual({ items: [{ code: 'PAN', name: 'Panathinaikos' }, { code: 'OLY', name: 'Olympiacos' }] });
    expect(m('elgTeam').findMany.mock.calls[0]![0].where).toEqual({ rosters: { some: { seasonCode: 'E2026' } } });
  });
});

describe('GET /api/public/config', () => {
  it('offers Google sign-in only when the OAuth client is set', async () => {
    delete process.env.GOOGLE_CLIENT_ID;
    delete process.env.GOOGLE_CLIENT_SECRET;
    expect(await json(await call('GET', '/api/public/config'))).toEqual({ googleSignIn: false });
    Object.assign(process.env, { GOOGLE_CLIENT_ID: 'client-id', GOOGLE_CLIENT_SECRET: 'client-secret' });
    try {
      expect(await json(await call('GET', '/api/public/config'))).toEqual({ googleSignIn: true });
    } finally {
      delete process.env.GOOGLE_CLIENT_ID;
      delete process.env.GOOGLE_CLIENT_SECRET;
    }
  });
});
