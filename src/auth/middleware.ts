import type { NextFunction, Request, Response } from 'express';
import { prisma } from '../db.js';
import { canSignIn } from './session.js';
import { ACCESS_COOKIE, verifyAccessToken } from './tokens.js';

export interface AuthUser {
  id: number;
  role: string;
}

declare module 'express-serve-static-core' {
  interface Request {
    user?: AuthUser;
  }
}

/**
 * Rejects the request with 401 unless it carries a valid access token cookie AND the user still
 * exists, is active and has a verified email. The DB check means deactivating a user takes effect immediately,
 * not only when their 15-minute access token expires. Role comes from the DB, not the token, and a token issued for
 * another role is refused: a player promoted to admin must sign in again (their session may have come from Google).
 */
export async function requireAuth(req: Request, res: Response, next: NextFunction) {
  const payload = verifyAccessToken(req.cookies?.[ACCESS_COOKIE]);
  const user = payload
    ? await prisma.user.findUnique({ where: { id: Number(payload.sub) }, select: { id: true, role: true, status: true, emailVerifiedAt: true } })
    : null;
  if (!user || !canSignIn(user) || payload?.role !== user.role) {
    res.status(401).json({ error: 'Not signed in.' });
    return;
  }
  req.user = { id: user.id, role: user.role };
  next();
}

/** Rate-limit key for routes behind requireAuth: the user id in a valid access token, else empty (requireAuth answers 401). */
export function sessionUserKey(req: Request): string {
  return verifyAccessToken(req.cookies?.[ACCESS_COOKIE])?.sub ?? '';
}

/** Use after requireAuth: only admins may continue. */
export function requireAdmin(req: Request, res: Response, next: NextFunction) {
  if (req.user?.role !== 'ADMIN') {
    res.status(403).json({ error: 'Admins only.' });
    return;
  }
  next();
}

/**
 * For public routes that do more for a signed-in player: the user behind a valid access token (active and
 * verified), else null. Never answers the request itself.
 */
export async function optionalUser(req: Request): Promise<{ id: number; name: string; email: string } | null> {
  const payload = verifyAccessToken(req.cookies?.[ACCESS_COOKIE]);
  if (!payload) return null;
  const user = await prisma.user.findUnique({
    where: { id: Number(payload.sub) },
    select: { id: true, name: true, email: true, status: true, emailVerifiedAt: true },
  });
  return user && canSignIn(user) ? { id: user.id, name: user.name, email: user.email } : null;
}
