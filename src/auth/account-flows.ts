// Sign-up, email verification, resend, forgot and reset password. Mounted at /api/auth.
// Routes that take an email answer 202 the same way whether or not it has an account; the lookups and the
// email run after the response (runInBackground), so timing doesn't tell either.
import { hash } from '@node-rs/argon2';
import { Router, type Request, type Response } from 'express';
import { prisma } from '../db.js';
import { baseUrl } from '../lib/app-url.js';
import { runInBackground } from '../lib/background.js';
import { sendEmail } from '../lib/email/index.js';
import { AppError, Validation, parseOrThrow } from '../lib/errors.js';
import { isUniqueError } from '../lib/http.js';
import { emailOnlySchema, resetPasswordSchema, signupSchema, tokenSchema } from '../shared/accounts.js';
import { EMAIL_TOKEN_TTL_MS, consumeEmailToken, inCooldown, issueEmailToken } from './email-tokens.js';
import { isSeasonTeam } from './season.js';
import { revokeAllSessions, startSession } from './session.js';
import { hashToken, signCookieValue, verifyCookieValue } from './tokens.js';

export const accountFlowsRouter = Router();

const CHECK_EMAIL = { ok: true, message: 'Check your email.' };
const LINK_INVALID = 'This link no longer works. Ask for a new one.';

/*
 * The sign-up browser. Someone could sign up with another person's email and pick the password; if the owner
 * then opened the verify link and was signed straight in, they would be using an account whose password a
 * stranger knows. So sign-up leaves a signed cookie in the browser, and the verify link signs in only where the
 * cookie proves that this browser chose the account's password. Anywhere else it confirms the email, clears
 * the password chosen at sign-up (so a stranger who chose it loses access at once) and answers with a one-time
 * reset token: the verify page asks the owner to choose a password right away (POST /reset).
 *
 * The proof is a SHA-256 of the argon2id hash made for that sign-up request. Its random salt makes it different
 * for every request, and it is stored (users.password_hash) only if that request created the account. So every
 * sign-up can get a cookie, new email or not, but a sign-up for an email that already has an account gets one
 * that matches nothing. Never tie the cookie to the email alone: the owner who signs up after a stranger would
 * then pass for the browser that created the stranger's account. The salt also means the value can't be used to
 * guess the password.
 */
const SIGNUP_COOKIE = 'signup_device';
const SIGNUP_AUDIENCE = 'signup-device';
const SIGNUP_TTL_SECONDS = EMAIL_TOKEN_TTL_MS.VERIFY_EMAIL / 1000;
const signupCookieOptions = {
  httpOnly: true,
  secure: process.env.NODE_ENV === 'production',
  sameSite: 'lax' as const,
  path: '/api/auth',
};

function markSignupDevice(res: Response, passwordHash: string) {
  res.cookie(SIGNUP_COOKIE, signCookieValue({ p: hashToken(passwordHash) }, SIGNUP_AUDIENCE, SIGNUP_TTL_SECONDS), {
    ...signupCookieOptions,
    maxAge: SIGNUP_TTL_SECONDS * 1000,
  });
}

/** True if this browser's sign-up is the one that set the account's current password. */
function isSignupDevice(req: Request, passwordHash: string | null): boolean {
  if (!passwordHash) return false;
  const payload = verifyCookieValue(req.cookies?.[SIGNUP_COOKIE], SIGNUP_AUDIENCE);
  return payload?.['p'] === hashToken(passwordHash);
}

const link = (path: string, token: string) => `${baseUrl()}${path}?token=${encodeURIComponent(token)}`;
const firstNameOf = (user: { firstName: string | null; name: string }) => user.firstName ?? user.name.split(' ')[0] ?? '';

/** Sends the verify-email link unless the address got an email in the last minute. */
async function sendVerification(user: { id: number; email: string; firstName: string | null; name: string }) {
  if (await inCooldown(user.id)) return;
  const token = await issueEmailToken(user.id, 'VERIFY_EMAIL');
  await sendEmail({ to: user.email, template: 'verify', data: { firstName: firstNameOf(user), link: link('/verify', token) } });
}

/** Sends a reset link (as a reset email, or as "you already have an account" after a sign-up attempt). */
async function sendReset(user: { id: number; email: string; firstName: string | null; name: string }, template: 'reset' | 'already-registered') {
  if (await inCooldown(user.id)) return;
  const token = await issueEmailToken(user.id, 'RESET_PASSWORD');
  await sendEmail({ to: user.email, template, data: { firstName: firstNameOf(user), link: link('/reset-password', token) } });
}

accountFlowsRouter.post('/signup', async (req, res) => {
  const body = parseOrThrow(signupSchema, req.body);
  if (!(await isSeasonTeam(body.favouriteTeamCode))) {
    throw new Validation({ favouriteTeamCode: ['Pick your favourite team.'] });
  }
  // Hashed for every request, new email or not, so both cost the same.
  const passwordHash = await hash(body.password);
  const { email, password: _password, terms: _terms, ...profile } = body;

  void runInBackground('Sign-up', async () => {
    const existing = await prisma.user.findUnique({ where: { email } });
    if (existing) {
      if (existing.status === 'ACTIVE') await sendReset(existing, 'already-registered');
      return;
    }
    try {
      const user = await prisma.user.create({
        data: {
          email,
          name: `${profile.firstName} ${profile.lastName}`,
          passwordHash,
          role: 'USER',
          status: 'ACTIVE',
          ...profile,
          dateOfBirth: new Date(`${profile.dateOfBirth}T00:00:00Z`),
          termsAcceptedAt: new Date(),
        },
      });
      await sendVerification(user);
    } catch (err) {
      // Two sign-ups with the same email at once: the second one is the "already registered" case.
      if (!isUniqueError(err)) throw err;
    }
  });
  // Set for every sign-up, new email or not, so the answer still tells nothing.
  markSignupDevice(res, passwordHash);
  res.status(202).json(CHECK_EMAIL);
});

accountFlowsRouter.post('/verify', async (req, res) => {
  const parsed = tokenSchema.safeParse(req.body);
  const userId = parsed.success ? await consumeEmailToken(parsed.data.token, 'VERIFY_EMAIL') : null;
  const user = userId ? await prisma.user.findUnique({ where: { id: userId } }) : null;
  if (!user || user.status !== 'ACTIVE') throw new AppError(400, LINK_INVALID);
  const sameDevice = isSignupDevice(req, user.passwordHash);
  res.clearCookie(SIGNUP_COOKIE, signupCookieOptions);
  if (sameDevice) {
    const verified = user.emailVerifiedAt
      ? user
      : await prisma.user.update({ where: { id: user.id }, data: { emailVerifiedAt: new Date() } });
    res.json({ user: await startSession(res, verified) });
    return;
  }
  if (user.emailVerifiedAt) {
    // Already verified (an old link): nothing to confirm or clear; the owner signs in as usual.
    res.json({ verified: true });
    return;
  }
  // Another browser: confirm the email, drop the sign-up password and let the owner set one now.
  await prisma.user.update({ where: { id: user.id }, data: { emailVerifiedAt: new Date(), passwordHash: null } });
  await revokeAllSessions(user.id);
  const resetToken = await issueEmailToken(user.id, 'RESET_PASSWORD');
  // The email, so the page can say whose account this is: a stranger could pass on the link of their own account
  // and take it back later with a password reset. Only the holder of a working link gets here.
  res.json({ verified: true, resetToken, email: user.email });
});

accountFlowsRouter.post('/resend-verification', async (req, res) => {
  const { email } = parseOrThrow(emailOnlySchema, req.body);
  void runInBackground('Resend verification', async () => {
    const user = await prisma.user.findUnique({ where: { email } });
    if (user && user.status === 'ACTIVE' && !user.emailVerifiedAt) await sendVerification(user);
  });
  res.status(202).json(CHECK_EMAIL);
});

accountFlowsRouter.post('/forgot', async (req, res) => {
  const { email } = parseOrThrow(emailOnlySchema, req.body);
  void runInBackground('Forgot password', async () => {
    const user = await prisma.user.findUnique({ where: { email } });
    if (user && user.status === 'ACTIVE') await sendReset(user, 'reset');
  });
  res.status(202).json(CHECK_EMAIL);
});

accountFlowsRouter.post('/reset', async (req, res) => {
  const body = resetPasswordSchema.safeParse(req.body);
  if (!body.success) {
    // A bad password is a form error; a malformed token is a dead link.
    const fields = body.error.issues.some((i) => i.path[0] === 'password');
    if (fields) throw Validation.fromZod(body.error);
    throw new AppError(400, LINK_INVALID);
  }
  // Hash before using up the link: if hashing fails, the link still works for another try.
  const passwordHash = await hash(body.data.password);
  const userId = await consumeEmailToken(body.data.token, 'RESET_PASSWORD');
  const user = userId ? await prisma.user.findUnique({ where: { id: userId } }) : null;
  if (!user || user.status !== 'ACTIVE') throw new AppError(400, LINK_INVALID);

  // The link proves the address, so a reset also verifies it. Every old session ends.
  const update = prisma.user.update({
    where: { id: user.id },
    data: { passwordHash, emailVerifiedAt: user.emailVerifiedAt ?? new Date() },
  });
  // The Google link goes too: it may be a former holder's of the address. Gmail and Workspace players are linked again at
  // their next Google sign-in. An account without a password got its link from an address Google vouched for: it stays.
  const [updated, unlinked] = user.passwordHash
    ? await prisma.$transaction([update, prisma.oAuthAccount.deleteMany({ where: { userId: user.id, provider: 'google' } })])
    : [await update, { count: 0 }];
  await revokeAllSessions(user.id);
  await prisma.emailToken.deleteMany({ where: { userId: user.id } });
  void runInBackground('Password changed notice', () =>
    sendEmail({ to: updated.email, template: 'password-changed', data: { firstName: firstNameOf(updated), googleUnlinked: unlinked.count > 0 } }),
  );
  res.json({ user: await startSession(res, updated) });
});
