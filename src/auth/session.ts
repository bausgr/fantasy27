import type { Response } from 'express';
import { prisma } from '../db.js';
import { issueRefreshToken, setAuthCookies, signAccessToken } from './tokens.js';

export interface SessionUser {
  id: number;
  name: string;
  email: string;
  role: string;
}

/** Signs the user in: a new refresh token row plus both cookies. Returns the public user for the response body. */
export async function startSession(res: Response, user: SessionUser, remember = false) {
  const refresh = await issueRefreshToken(user.id, remember);
  setAuthCookies(res, signAccessToken(user), refresh, remember);
  return { id: user.id, name: user.name, email: user.email, role: user.role };
}

/**
 * Ends every session of a user (password changed or reset, account taken over, deactivated, …).
 * The rows are deleted, not marked revoked: /refresh treats a revoked token as stolen and would then end
 * the user's new session too when an old device next refreshes. A deleted token is simply unknown (401).
 * Call it before startSession, so the new session survives.
 */
export async function revokeAllSessions(userId: number) {
  await prisma.refreshToken.deleteMany({ where: { userId } });
}

/** May this user hold a session in the player app? Active and email verified. */
export function canSignIn(user: { status: string; emailVerifiedAt: Date | null }): boolean {
  return user.status === 'ACTIVE' && user.emailVerifiedAt !== null;
}
