// Google sign-in (OpenID Connect, authorization code + PKCE). Mounted at /api/auth.
// Off (404) until GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are set.
import crypto from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { prisma } from '../db.js';
import { baseUrl } from '../lib/app-url.js';
import { runInBackground } from '../lib/background.js';
import { sendEmail } from '../lib/email/index.js';
import { AppError, Conflict, Forbidden, NotFound, Validation, parseOrThrow } from '../lib/errors.js';
import { isUniqueError } from '../lib/http.js';
import { googleCompleteSchema } from '../shared/accounts.js';
import { requireAuth } from './middleware.js';
import { isSeasonTeam } from './season.js';
import { canSignIn, revokeAllSessions, startSession } from './session.js';
import { signCookieValue, verifyCookieValue } from './tokens.js';

export const googleRouter = Router();

const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const USERINFO_URL = 'https://openidconnect.googleapis.com/v1/userinfo';
const PROVIDER = 'google';

const STATE_COOKIE = 'google_oauth';
const PENDING_COOKIE = 'google_pending';
const CONFIRMED_COOKIE = 'google_confirmed';
const COOKIE_PATH = '/api/auth/google';
const STATE_TTL = 10 * 60;
const PENDING_TTL = 30 * 60;
const CONFIRMED_TTL = 10 * 60;

export function googleConfig(env: NodeJS.ProcessEnv = process.env) {
  const clientId = env.GOOGLE_CLIENT_ID?.trim();
  const clientSecret = env.GOOGLE_CLIENT_SECRET?.trim();
  return clientId && clientSecret ? { clientId, clientSecret } : null;
}

const redirectUri = () => `${baseUrl()}/api/auth/google/callback`;
const cookieOptions = (maxAgeSeconds: number, path = COOKIE_PATH) => ({
  httpOnly: true,
  secure: process.env.NODE_ENV === 'production',
  sameSite: 'lax' as const,
  path,
  maxAge: maxAgeSeconds * 1000,
});
const clearCookie = (res: Response, name: string) => res.clearCookie(name, { ...cookieOptions(0), maxAge: undefined });

/** Where the browser goes when Google sign-in can't finish. */
const failed = (res: Response, reason = 'google') => res.redirect(303, `/login?error=${reason}`);
type AccountResult = 'linked' | 'email' | 'taken' | 'failed' | 'confirmed' | 'other' | 'unconfirmed';
/** Back to My account after "Link Google" or "Confirm with Google" there. */
const accountResult = (res: Response, result: AccountResult) => res.redirect(303, `/account?google=${result}`);

/** What a signed-in player started from My account (kept in the signed state cookie), instead of a sign-in. */
const accountActionSchema = z.object({ action: z.enum(['link', 'confirm']), userId: z.number().int() });
type AccountAction = z.infer<typeof accountActionSchema>;

function sameString(a: unknown, b: unknown): boolean {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length || !a) return false;
  return crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
}

/** Starts the flow: sets the signed state cookie and returns Google's address. */
function startGoogle(res: Response, config: { clientId: string }, account?: AccountAction): string {
  const state = crypto.randomBytes(32).toString('base64url');
  const verifier = crypto.randomBytes(32).toString('base64url');
  const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
  res.cookie(STATE_COOKIE, signCookieValue({ state, verifier, ...account }, 'google-state', STATE_TTL), cookieOptions(STATE_TTL));
  const url = new URL(AUTH_URL);
  url.search = new URLSearchParams({
    client_id: config.clientId,
    redirect_uri: redirectUri(),
    response_type: 'code',
    scope: 'openid email profile',
    state,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    prompt: 'select_account',
  }).toString();
  return url.toString();
}

googleRouter.get('/google', (_req, res) => {
  const config = googleConfig();
  if (!config) throw new NotFound();
  res.redirect(303, startGoogle(res, config));
});

/** "Link Google" and "Confirm with Google" on My account. POSTs (CSRF-checked) that answer with the address to open, so
 * another site can't start them. */
for (const action of ['link', 'confirm'] as const) {
  googleRouter.post(`/google/${action}`, requireAuth, (req, res) => {
    const config = googleConfig();
    if (!config) throw new NotFound();
    if (req.user!.role === 'ADMIN') throw new Forbidden('Admin accounts sign in with their password, not Google.');
    res.json({ url: startGoogle(res, config, { action, userId: req.user!.id }) });
  });
}

const googleUserSchema = z.object({
  sub: z.string().min(1).max(255),
  email: z.string().trim().toLowerCase().max(254).pipe(z.email()),
  email_verified: z.literal(true),
  given_name: z.string().max(200).optional(),
  family_name: z.string().max(200).optional(),
});
type GoogleUser = z.infer<typeof googleUserSchema> & {
  /** Google vouches that this person holds the address today: Gmail, or a Google Workspace account. For any other
   * address `email_verified` only says it was checked once, maybe before the mailbox changed hands. */
  ownsEmail: boolean;
};

/** Does the ID token carry a Workspace domain (`hd`)? It comes straight from Google over TLS, in exchange for our client
 * secret, so its signature needs no check (OpenID Connect Core 3.1.3.7); who it is for and about does. */
function isWorkspaceAccount(idToken: unknown, clientId: string, sub: string): boolean {
  const claims = typeof idToken === 'string' ? jwt.decode(idToken) : null;
  if (!claims || typeof claims === 'string') return false;
  const fromGoogle = claims.iss === 'https://accounts.google.com' || claims.iss === 'accounts.google.com';
  return fromGoogle && claims.aud === clientId && claims.sub === sub && typeof claims.hd === 'string' && claims.hd !== '';
}

/** Code → tokens → userinfo, both over TLS straight from Google. Null on any failure. */
async function fetchGoogleUser(code: string, verifier: string, config: { clientId: string; clientSecret: string }): Promise<GoogleUser | null> {
  const tokenRes = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
    body: new URLSearchParams({
      client_id: config.clientId,
      client_secret: config.clientSecret,
      code,
      code_verifier: verifier,
      grant_type: 'authorization_code',
      redirect_uri: redirectUri(),
    }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!tokenRes.ok) return null;
  const { access_token: accessToken, id_token: idToken } = (await tokenRes.json()) as { access_token?: unknown; id_token?: unknown };
  if (typeof accessToken !== 'string') return null;
  const infoRes = await fetch(USERINFO_URL, {
    headers: { authorization: `Bearer ${accessToken}`, accept: 'application/json' },
    signal: AbortSignal.timeout(10_000),
  });
  if (!infoRes.ok) return null;
  const parsed = googleUserSchema.safeParse(await infoRes.json());
  if (!parsed.success) return null;
  const { email, sub } = parsed.data;
  return { ...parsed.data, ownsEmail: email.endsWith('@gmail.com') || isWorkspaceAccount(idToken, config.clientId, sub) };
}

/** Tells the owner that Google now opens their account. */
function sendLinkedNotice(user: { email: string; firstName: string | null }) {
  void runInBackground('Google linked notice', () =>
    sendEmail({ to: user.email, template: 'google-linked', data: { firstName: user.firstName ?? '', link: `${baseUrl()}/account` } }),
  );
}

/** Second half of "Link Google" on My account. The state cookie names the user who started it while signed in, so it
 * opens no new session, and only the Google account with the same email is accepted. */
async function finishLink(res: Response, userId: number, google: GoogleUser) {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user || !canSignIn(user) || user.role === 'ADMIN') { accountResult(res, 'failed'); return; }
  if (user.email.toLowerCase() !== google.email) { accountResult(res, 'email'); return; }
  try {
    await prisma.oAuthAccount.create({ data: { userId, provider: PROVIDER, providerUserId: google.sub, email: google.email } });
  } catch (err) {
    // This Google account, or this user, is already linked.
    if (isUniqueError(err)) { accountResult(res, 'taken'); return; }
    throw err;
  }
  sendLinkedNotice(user);
  accountResult(res, 'linked');
}

/** Second half of "Confirm with Google": the Google account linked to that user has just signed in, so this browser may
 * set the first password or delete the account for 10 minutes. A copied session alone can't do this. */
async function finishConfirm(res: Response, userId: number, google: GoogleUser) {
  const link = await prisma.oAuthAccount.findUnique({
    where: { provider_providerUserId: { provider: PROVIDER, providerUserId: google.sub } },
    select: { userId: true },
  });
  if (link?.userId !== userId) { accountResult(res, 'other'); return; }
  res.cookie(CONFIRMED_COOKIE, signCookieValue({ userId, sub: google.sub }, 'google-confirmed', CONFIRMED_TTL), cookieOptions(CONFIRMED_TTL, '/api/account'));
  accountResult(res, 'confirmed');
}

/** Did this browser confirm with the Google account linked to this user in the last 10 minutes? */
export function isGoogleConfirmed(req: Request, user: { id: number; oauthAccounts: { providerUserId: string }[] }): boolean {
  const saved = verifyCookieValue(req.cookies?.[CONFIRMED_COOKIE], 'google-confirmed');
  return saved?.userId === user.id && user.oauthAccounts.some((a) => a.providerUserId === saved.sub);
}

export const clearGoogleConfirmed = (res: Response) =>
  res.clearCookie(CONFIRMED_COOKIE, { ...cookieOptions(0, '/api/account'), maxAge: undefined });

googleRouter.get('/google/callback', async (req: Request, res: Response) => {
  const config = googleConfig();
  if (!config) throw new NotFound();
  const saved = verifyCookieValue(req.cookies?.[STATE_COOKIE], 'google-state');
  clearCookie(res, STATE_COOKIE);
  const code = typeof req.query.code === 'string' ? req.query.code : '';
  const account = accountActionSchema.safeParse(saved).data;
  const stop = () => {
    if (account) accountResult(res, account.action === 'link' ? 'failed' : 'unconfirmed');
    else failed(res);
  };
  if (!saved || !code || code.length > 2048 || !sameString(req.query.state, saved.state) || typeof saved.verifier !== 'string') {
    stop();
    return;
  }

  let google: GoogleUser | null;
  try {
    google = await fetchGoogleUser(code, saved.verifier, config);
  } catch (err) {
    console.error('Google sign-in failed:', (err as Error).name);
    google = null;
  }
  if (!google) {
    stop();
    return;
  }
  if (account) {
    await (account.action === 'link' ? finishLink : finishConfirm)(res, account.userId, google);
    return;
  }

  // 1. Already linked: sign in.
  const link = await prisma.oAuthAccount.findUnique({
    where: { provider_providerUserId: { provider: PROVIDER, providerUserId: google.sub } },
    include: { user: true },
  });
  if (link) {
    if (link.user.status !== 'ACTIVE') { failed(res); return; }
    if (link.user.role === 'ADMIN') { failed(res, 'google-admin'); return; }
    // A linked account is verified by definition (set when it was linked).
    const user = link.user.emailVerifiedAt
      ? link.user
      : await prisma.user.update({ where: { id: link.user.id }, data: { emailVerifiedAt: new Date() } });
    await startSession(res, user);
    res.redirect(303, '/welcome');
    return;
  }

  // Google doesn't vouch for who holds this address today: no linking and no sign-up through Google. The player signs in
  // (or signs up, which emails the address) with a password and links Google on My account. Checked before the lookup,
  // so the answer doesn't tell a former holder of the address whether it has an account.
  if (!google.ownsEmail) { failed(res, 'google-link'); return; }

  // 2. An account with this email: link it. If it was never verified, whoever registered it may not own the address,
  //    so their password and sessions go before Google takes over.
  const existing = await prisma.user.findUnique({ where: { email: google.email } });
  if (existing) {
    if (existing.status !== 'ACTIVE') { failed(res); return; }
    // Admin accounts sign in with their password only: a Google session would also open the admin API.
    if (existing.role === 'ADMIN') { failed(res, 'google-admin'); return; }
    const unverified = !existing.emailVerifiedAt;
    try {
      const [user] = await prisma.$transaction([
        prisma.user.update({
          where: { id: existing.id },
          data: unverified ? { emailVerifiedAt: new Date(), passwordHash: null } : {},
        }),
        prisma.oAuthAccount.create({ data: { userId: existing.id, provider: PROVIDER, providerUserId: google.sub, email: google.email } }),
        ...(unverified ? [prisma.emailToken.deleteMany({ where: { userId: existing.id } })] : []),
      ]);
      if (unverified) await revokeAllSessions(existing.id);
      sendLinkedNotice(existing);
      await startSession(res, user);
      res.redirect(303, '/welcome');
    } catch (err) {
      // That account is already linked to another Google account.
      if (isUniqueError(err)) { failed(res); return; }
      throw err;
    }
    return;
  }

  // 3. New: remember Google's answer for 30 minutes and finish the sign-up form.
  res.cookie(
    PENDING_COOKIE,
    signCookieValue({ sub: google.sub, email: google.email, firstName: google.given_name ?? '', lastName: google.family_name ?? '' }, 'google-pending', PENDING_TTL),
    cookieOptions(PENDING_TTL),
  );
  res.redirect(303, '/signup/google');
});

const pendingSchema = z.object({ sub: z.string(), email: z.string(), firstName: z.string(), lastName: z.string() });
function readPending(req: Request) {
  const parsed = pendingSchema.safeParse(verifyCookieValue(req.cookies?.[PENDING_COOKIE], 'google-pending'));
  return parsed.success ? parsed.data : null;
}

/** For the Google sign-up form: names to prefill and the (read-only) email. */
googleRouter.get('/google/pending', (req, res) => {
  const pending = readPending(req);
  if (!pending) throw new NotFound('Google sign-up expired. Start again.');
  res.json({ email: pending.email, firstName: pending.firstName.slice(0, 60), lastName: pending.lastName.slice(0, 60) });
});

googleRouter.post('/google/complete', async (req, res) => {
  const pending = readPending(req);
  if (!pending) throw new AppError(400, 'Google sign-up expired. Start again.');
  const body = parseOrThrow(googleCompleteSchema, req.body);
  if (!(await isSeasonTeam(body.favouriteTeamCode))) throw new Validation({ favouriteTeamCode: ['Pick your favourite team.'] });
  const { terms: _terms, ...profile } = body;
  try {
    const user = await prisma.user.create({
      data: {
        email: pending.email,
        name: `${profile.firstName} ${profile.lastName}`,
        passwordHash: null,
        role: 'USER',
        status: 'ACTIVE',
        ...profile,
        dateOfBirth: new Date(`${profile.dateOfBirth}T00:00:00Z`),
        termsAcceptedAt: new Date(),
        emailVerifiedAt: new Date(),
        oauthAccounts: { create: { provider: PROVIDER, providerUserId: pending.sub, email: pending.email } },
      },
    });
    clearCookie(res, PENDING_COOKIE);
    res.status(201).json({ user: await startSession(res, user) });
  } catch (err) {
    if (isUniqueError(err)) throw new Conflict('This account already exists. Sign in instead.');
    throw err;
  }
});
