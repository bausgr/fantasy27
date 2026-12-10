// Google sign-in (OpenID Connect, authorization code + PKCE). Mounted at /api/auth.
// Off (404) until GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are set.
import crypto from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { prisma } from '../db.js';
import { baseUrl } from '../lib/app-url.js';
import { AppError, Conflict, NotFound, Validation, parseOrThrow } from '../lib/errors.js';
import { isUniqueError } from '../lib/http.js';
import { googleCompleteSchema } from '../shared/accounts.js';
import { isSeasonTeam } from './season.js';
import { revokeAllSessions, startSession } from './session.js';
import { signCookieValue, verifyCookieValue } from './tokens.js';

export const googleRouter = Router();

const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const USERINFO_URL = 'https://openidconnect.googleapis.com/v1/userinfo';
const PROVIDER = 'google';

const STATE_COOKIE = 'google_oauth';
const PENDING_COOKIE = 'google_pending';
const COOKIE_PATH = '/api/auth/google';
const STATE_TTL = 10 * 60;
const PENDING_TTL = 30 * 60;

export function googleConfig(env: NodeJS.ProcessEnv = process.env) {
  const clientId = env.GOOGLE_CLIENT_ID?.trim();
  const clientSecret = env.GOOGLE_CLIENT_SECRET?.trim();
  return clientId && clientSecret ? { clientId, clientSecret } : null;
}

const redirectUri = () => `${baseUrl()}/api/auth/google/callback`;
const cookieOptions = (maxAgeSeconds: number) => ({
  httpOnly: true,
  secure: process.env.NODE_ENV === 'production',
  sameSite: 'lax' as const,
  path: COOKIE_PATH,
  maxAge: maxAgeSeconds * 1000,
});
const clearCookie = (res: Response, name: string) => res.clearCookie(name, { ...cookieOptions(0), maxAge: undefined });

/** Where the browser goes when Google sign-in can't finish. */
const failed = (res: Response, reason = 'google') => res.redirect(303, `/login?error=${reason}`);

function sameString(a: unknown, b: unknown): boolean {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length || !a) return false;
  return crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
}

googleRouter.get('/google', (_req, res) => {
  const config = googleConfig();
  if (!config) throw new NotFound();
  const state = crypto.randomBytes(32).toString('base64url');
  const verifier = crypto.randomBytes(32).toString('base64url');
  const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
  res.cookie(STATE_COOKIE, signCookieValue({ state, verifier }, 'google-state', STATE_TTL), cookieOptions(STATE_TTL));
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
  res.redirect(303, url.toString());
});

const googleUserSchema = z.object({
  sub: z.string().min(1).max(255),
  email: z.string().trim().toLowerCase().max(254).pipe(z.email()),
  email_verified: z.literal(true),
  given_name: z.string().max(200).optional(),
  family_name: z.string().max(200).optional(),
});
type GoogleUser = z.infer<typeof googleUserSchema>;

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
  const { access_token: accessToken } = (await tokenRes.json()) as { access_token?: unknown };
  if (typeof accessToken !== 'string') return null;
  const infoRes = await fetch(USERINFO_URL, {
    headers: { authorization: `Bearer ${accessToken}`, accept: 'application/json' },
    signal: AbortSignal.timeout(10_000),
  });
  if (!infoRes.ok) return null;
  const parsed = googleUserSchema.safeParse(await infoRes.json());
  return parsed.success ? parsed.data : null;
}

googleRouter.get('/google/callback', async (req: Request, res: Response) => {
  const config = googleConfig();
  if (!config) throw new NotFound();
  const saved = verifyCookieValue(req.cookies?.[STATE_COOKIE], 'google-state');
  clearCookie(res, STATE_COOKIE);
  const code = typeof req.query.code === 'string' ? req.query.code : '';
  if (!saved || !code || code.length > 2048 || !sameString(req.query.state, saved.state) || typeof saved.verifier !== 'string') {
    failed(res);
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
    failed(res);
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

  // 2. An account with this email: link it. If it was never verified, whoever registered it may not own
  //    the address, so their password and sessions go before Google takes over.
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
