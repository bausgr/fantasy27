// The signed-in user's own account (/api/account). requireAuth only: every query is keyed by req.user.id,
// so a user can only ever read or change their own row.
import { hash, verify } from '@node-rs/argon2';
import { Router, type Request, type Response } from 'express';
import { prisma } from '../db.js';
import { clearGoogleConfirmed, isGoogleConfirmed } from '../auth/google.js';
import { requireAuth } from '../auth/middleware.js';
import { isSeasonTeam } from '../auth/season.js';
import { revokeAllSessions, startSession } from '../auth/session.js';
import { clearAuthCookies } from '../auth/tokens.js';
import { leaveAllLeagues, lockUser } from '../leagues/members.js';
import { runInBackground } from '../lib/background.js';
import { sendEmail } from '../lib/email/index.js';
import { AppError, Forbidden, Validation, parseOrThrow } from '../lib/errors.js';
import { changePasswordSchema, deleteAccountSchema, profileUpdateSchema, type AccountView } from '../shared/accounts.js';

export const accountRouter = Router();
accountRouter.use(requireAuth);

/** Is this the user's current password? A wrong one is marked, so the per-user limiter in createApp() counts it. */
async function passwordMatches(res: Response, passwordHash: string, password: string | undefined): Promise<boolean> {
  const ok = Boolean(password) && (await verify(passwordHash, password!));
  if (!ok) res.locals.wrongPassword = true;
  return ok;
}

async function loadUser(id: number) {
  const user = await prisma.user.findUnique({ where: { id }, include: { oauthAccounts: { where: { provider: 'google' } } } });
  if (!user) throw new AppError(401, 'Not signed in.');
  return user;
}

type AccountUser = Awaited<ReturnType<typeof loadUser>>;

/** A Google-only account has no password to ask for, so a copied session must not be enough here either. */
function requireGoogleConfirmed(req: Request, user: AccountUser) {
  if (!isGoogleConfirmed(req, user)) throw new Forbidden('Confirm with Google first. If you already did, reload this page and confirm again.');
}

function view(req: Request, user: AccountUser): AccountView {
  const google = user.oauthAccounts[0];
  return {
    id: user.id,
    email: user.email,
    role: user.role,
    firstName: user.firstName,
    lastName: user.lastName,
    countryCode: user.countryCode,
    dateOfBirth: user.dateOfBirth ? user.dateOfBirth.toISOString().slice(0, 10) : null,
    city: user.city,
    favouriteTeamCode: user.favouriteTeamCode,
    marketingOptIn: user.marketingOptIn,
    roundReminders: user.roundReminders,
    hasPassword: user.passwordHash !== null,
    google: google ? { email: google.email } : null,
    googleConfirmed: user.passwordHash === null && isGoogleConfirmed(req, user),
  };
}

accountRouter.get('/', async (req, res) => {
  res.json(view(req, await loadUser(req.user!.id)));
});

accountRouter.patch('/', async (req, res) => {
  const body = parseOrThrow(profileUpdateSchema, req.body);
  if (body.favouriteTeamCode !== undefined && !(await isSeasonTeam(body.favouriteTeamCode))) {
    throw new Validation({ favouriteTeamCode: ['Pick your favourite team.'] });
  }
  const current = await loadUser(req.user!.id);
  const firstName = body.firstName ?? current.firstName;
  const lastName = body.lastName ?? current.lastName;
  const { dateOfBirth, ...rest } = body;
  await prisma.user.update({
    where: { id: current.id },
    data: {
      ...rest,
      ...(dateOfBirth !== undefined && { dateOfBirth: new Date(`${dateOfBirth}T00:00:00Z`) }),
      ...((body.firstName !== undefined || body.lastName !== undefined) && { name: [firstName, lastName].filter(Boolean).join(' ') }),
    },
  });
  res.json(view(req, await loadUser(current.id)));
});

/** Change the password (current one required) or set one for a Google-only account (after "Confirm with Google"). Ends every other session. */
accountRouter.post('/password', async (req, res) => {
  const body = parseOrThrow(changePasswordSchema, req.body);
  const user = await loadUser(req.user!.id);
  if (user.passwordHash) {
    if (!(await passwordMatches(res, user.passwordHash, body.currentPassword))) {
      throw new Validation({ currentPassword: ['Your current password is not right.'] });
    }
  } else {
    requireGoogleConfirmed(req, user);
  }
  const updated = await prisma.user.update({ where: { id: user.id }, data: { passwordHash: await hash(body.newPassword) } });
  await prisma.emailToken.deleteMany({ where: { userId: user.id, purpose: 'RESET_PASSWORD' } });
  // The refresh cookie isn't sent to /api/account, so this session can't be told apart: end all of them
  // and start a fresh one here.
  await revokeAllSessions(user.id);
  await startSession(res, updated);
  clearGoogleConfirmed(res);
  void runInBackground('Password changed notice', () =>
    sendEmail({ to: updated.email, template: 'password-changed', data: { firstName: updated.firstName ?? '' } }),
  );
  res.json(view(req, await loadUser(user.id)));
});

accountRouter.delete('/google', async (req, res) => {
  const user = await loadUser(req.user!.id);
  if (!user.passwordHash) throw new AppError(400, 'Set a password first, so you can still sign in.');
  await prisma.oAuthAccount.deleteMany({ where: { userId: user.id, provider: 'google' } });
  res.json(view(req, await loadUser(user.id)));
});

accountRouter.delete('/', async (req, res) => {
  const body = parseOrThrow(deleteAccountSchema, req.body ?? {});
  const user = await loadUser(req.user!.id);
  if (user.role === 'ADMIN') throw new Forbidden('Admin accounts are deleted in the admin panel.');
  if (user.passwordHash) {
    if (!(await passwordMatches(res, user.passwordHash, body.password))) {
      throw new Validation({ password: ['Your password is not right.'] });
    }
  } else {
    requireGoogleConfirmed(req, user);
    if (body.confirm !== 'DELETE') throw new Validation({ confirm: ['Type DELETE in capitals.'] });
  }
  // Refresh and email tokens and linked providers cascade; news and jobs keep their rows (author set null).
  // Their leagues go on with a new owner (src/leagues/members.ts).
  await prisma.$transaction(async (tx) => {
    await lockUser(tx, user.id);
    await leaveAllLeagues(tx, { userId: user.id });
    await tx.user.delete({ where: { id: user.id } });
  });
  clearAuthCookies(res);
  clearGoogleConfirmed(res);
  res.status(204).end();
});
