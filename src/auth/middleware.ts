import type { NextFunction, Request, Response } from 'express';
import { prisma } from '../db.js';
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
 * exists and is active. The DB check means deactivating a user takes effect immediately,
 * not only when their 15-minute access token expires. Role comes from the DB, not the token.
 */
export async function requireAuth(req: Request, res: Response, next: NextFunction) {
  const payload = verifyAccessToken(req.cookies?.[ACCESS_COOKIE]);
  const user = payload
    ? await prisma.user.findUnique({ where: { id: Number(payload.sub) }, select: { id: true, role: true, status: true } })
    : null;
  if (!user || user.status !== 'ACTIVE') {
    res.status(401).json({ error: 'Not signed in.' });
    return;
  }
  req.user = { id: user.id, role: user.role };
  next();
}

/** Use after requireAuth: only admins may continue. */
export function requireAdmin(req: Request, res: Response, next: NextFunction) {
  if (req.user?.role !== 'ADMIN') {
    res.status(403).json({ error: 'Admins only.' });
    return;
  }
  next();
}
