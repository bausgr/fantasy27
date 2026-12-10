import crypto from 'node:crypto';
import { hash, verify } from '@node-rs/argon2';
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db.js';
import { requireAuth } from './middleware.js';
import { canSignIn, startSession } from './session.js';
import {
  REFRESH_COOKIE,
  clearAuthCookies,
  hashToken,
  issueRefreshToken,
  setAuthCookies,
  signAccessToken,
  wasRemembered,
} from './tokens.js';

export const authRouter = Router();

const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  password: z.string().min(1).max(200),
  remember: z.boolean().optional().default(false),
  /** The admin SPA sends 'admin': only admins may sign in there. */
  area: z.enum(['admin', 'game']).optional().default('game'),
});

const INVALID_LOGIN = 'Incorrect email or password.';
const SESSION_EXPIRED = 'Session expired. Please sign in again.';

/**
 * The seeded demo login for the sign-in page's "demo" button. Opt-in only (DEMO_LOGIN=true in local .env or on
 * Vercel Preview), never in production, even if set there. Keeps the password out of the HTML.
 */
export function demoLoginEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  if (env.VERCEL_ENV === 'production' || env.NODE_ENV === 'production') return false;
  return env.DEMO_LOGIN === 'true';
}

authRouter.get('/demo', (_req, res) => {
  if (!demoLoginEnabled()) {
    res.status(404).json({ error: 'Not found.' });
    return;
  }
  res.json({ email: 'admin@example.com', password: 'admin123' });
});

let dummyHashPromise: Promise<string> | undefined;
function dummyHash() {
  dummyHashPromise ??= hash(crypto.randomBytes(16).toString('hex'));
  return dummyHashPromise;
}

authRouter.post('/login', async (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Enter a valid email and password.' });
    return;
  }
  const { email, password, remember, area } = parsed.data;

  const user = await prisma.user.findUnique({ where: { email } });
  // Always run argon2 (against a dummy hash if needed) so response time doesn't reveal which emails exist.
  // Google-only accounts have no password hash, so they get the same generic error.
  const passwordOk = await verify(user?.passwordHash ?? (await dummyHash()), password);
  // Same message for unknown email, wrong password, or a user who may not sign in (here).
  if (!user || !passwordOk || user.status !== 'ACTIVE' || (area === 'admin' && user.role !== 'ADMIN')) {
    res.status(401).json({ error: INVALID_LOGIN });
    return;
  }
  // Only after the right password: an unverified account learns it must verify first.
  if (!user.emailVerifiedAt) {
    res.status(403).json({ error: 'Verify your email first. Open the link we sent you.', code: 'EMAIL_NOT_VERIFIED' });
    return;
  }

  res.json({ user: await startSession(res, user, remember) });
});

authRouter.post('/refresh', async (req, res) => {
  const token: string | undefined = req.cookies?.[REFRESH_COOKIE];
  const stored = token
    ? await prisma.refreshToken.findUnique({ where: { tokenHash: hashToken(token) }, include: { user: true } })
    : null;

  if (!stored || stored.revokedAt || stored.expiresAt < new Date()) {
    if (stored && stored.revokedAt) {
      // Only rotated tokens stay in the table as revoked (logout and "sign out everywhere" delete rows),
      // so this is an old token used again after it was exchanged: possible theft. End every session.
      await prisma.refreshToken.updateMany({
        where: { userId: stored.userId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
    }
    clearAuthCookies(res);
    res.status(401).json({ error: SESSION_EXPIRED });
    return;
  }

  const { user } = stored;
  if (!canSignIn(user)) {
    await prisma.refreshToken.deleteMany({ where: { id: stored.id } });
    clearAuthCookies(res);
    res.status(401).json({ error: SESSION_EXPIRED });
    return;
  }

  // Rotate: revoke the old token, issue a new one with the same remember-me choice.
  // The conditional update makes this atomic: of two concurrent refreshes with the same token,
  // only one gets count === 1; the other is treated as reuse.
  const remember = wasRemembered(stored.createdAt, stored.expiresAt);
  const { count } = await prisma.refreshToken.updateMany({
    where: { id: stored.id, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  if (count !== 1) {
    await prisma.refreshToken.updateMany({
      where: { userId: stored.userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    clearAuthCookies(res);
    res.status(401).json({ error: SESSION_EXPIRED });
    return;
  }
  const refresh = await issueRefreshToken(user.id, remember);
  setAuthCookies(res, signAccessToken(user), refresh, remember);
  res.json({ ok: true });
});

authRouter.post('/logout', async (req, res) => {
  const token: string | undefined = req.cookies?.[REFRESH_COOKIE];
  if (token) {
    // Deleted, not marked revoked: reusing a signed-out token must not look like theft (see /refresh).
    await prisma.refreshToken.deleteMany({ where: { tokenHash: hashToken(token) } });
  }
  clearAuthCookies(res);
  res.status(204).end();
});

authRouter.get('/me', requireAuth, async (req, res) => {
  const user = await prisma.user.findUnique({
    where: { id: req.user!.id },
    select: { id: true, name: true, email: true, role: true },
  });
  if (!user) {
    res.status(401).json({ error: 'Not signed in.' });
    return;
  }
  res.json({ user });
});
