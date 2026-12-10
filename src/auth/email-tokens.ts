import crypto from 'node:crypto';
import { prisma } from '../db.js';
import type { EmailTokenPurpose } from '../generated/prisma/client.js';
import { hashToken } from './tokens.js';

const HOUR_MS = 60 * 60 * 1000;
export const EMAIL_TOKEN_TTL_MS: Record<EmailTokenPurpose, number> = {
  VERIFY_EMAIL: 24 * HOUR_MS,
  RESET_PASSWORD: HOUR_MS,
};
/** At most one account email per address in this window (resend, forgot, repeated sign-ups). */
export const EMAIL_COOLDOWN_MS = 60_000;

/**
 * Issues a single-use link token: deletes this user's earlier tokens for the purpose (one live token per
 * user and purpose), stores only the SHA-256 hash and returns the raw token for the email link.
 */
export async function issueEmailToken(userId: number, purpose: EmailTokenPurpose): Promise<string> {
  const token = crypto.randomBytes(32).toString('base64url');
  await prisma.$transaction([
    prisma.emailToken.deleteMany({ where: { userId, purpose } }),
    prisma.emailToken.create({
      data: { userId, purpose, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + EMAIL_TOKEN_TTL_MS[purpose]) },
    }),
  ]);
  return token;
}

/**
 * Uses up a token. Returns the user id, or null if the token is unknown, of another purpose, expired or
 * already used. The conditional update makes it single-use even when two requests race.
 */
export async function consumeEmailToken(token: string, purpose: EmailTokenPurpose): Promise<number | null> {
  const row = await prisma.emailToken.findUnique({ where: { tokenHash: hashToken(token) } });
  if (!row || row.purpose !== purpose || row.usedAt || row.expiresAt <= new Date()) return null;
  const { count } = await prisma.emailToken.updateMany({
    where: { id: row.id, usedAt: null, expiresAt: { gt: new Date() } },
    data: { usedAt: new Date() },
  });
  return count === 1 ? row.userId : null;
}

/** True if this user got an account email in the last minute (any purpose). */
export async function inCooldown(userId: number): Promise<boolean> {
  const recent = await prisma.emailToken.count({
    where: { userId, createdAt: { gt: new Date(Date.now() - EMAIL_COOLDOWN_MS) } },
  });
  return recent > 0;
}
