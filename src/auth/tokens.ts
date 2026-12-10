import crypto from 'node:crypto';
import type { Response } from 'express';
import jwt from 'jsonwebtoken';
import { prisma } from '../db.js';

export const ACCESS_COOKIE = 'access_token';
export const REFRESH_COOKIE = 'refresh_token';

const ACCESS_TTL_SECONDS = 15 * 60; // 15 minutes
const REFRESH_TTL_DAYS = 7;
const REFRESH_TTL_DAYS_REMEMBER = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

// Refresh cookie is only sent to the auth endpoints that need it.
const REFRESH_COOKIE_PATH = '/api/auth';

const JWT_ISSUER = 'admin-panel';
const JWT_AUDIENCE = 'admin-panel-api';

function jwtSecret(): string {
  const secret = process.env.JWT_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error('JWT_SECRET is missing or shorter than 32 characters. See .env.example.');
  }
  return secret;
}

const isProduction = process.env.NODE_ENV === 'production';

export interface AccessPayload {
  sub: string; // user id
  role: string;
}

export function signAccessToken(user: { id: number; role: string }): string {
  return jwt.sign({ role: user.role }, jwtSecret(), {
    subject: String(user.id),
    expiresIn: ACCESS_TTL_SECONDS,
    algorithm: 'HS256',
    issuer: JWT_ISSUER,
    audience: JWT_AUDIENCE,
  });
}

/** Returns the payload, or null if the token is missing, expired or invalid. */
export function verifyAccessToken(token: string | undefined): AccessPayload | null {
  if (!token) return null;
  try {
    const payload = jwt.verify(token, jwtSecret(), {
      algorithms: ['HS256'],
      issuer: JWT_ISSUER,
      audience: JWT_AUDIENCE,
    });
    if (typeof payload === 'string' || !payload.sub || typeof payload.role !== 'string') return null;
    return { sub: payload.sub, role: payload.role };
  } catch {
    return null;
  }
}

/**
 * Short-lived signed values for httpOnly cookies (Google sign-in state, pending Google sign-up).
 * Each use has its own audience, so one can't be replayed as another or as an access token.
 */
export function signCookieValue(payload: Record<string, unknown>, audience: string, ttlSeconds: number): string {
  return jwt.sign(payload, jwtSecret(), { expiresIn: ttlSeconds, algorithm: 'HS256', issuer: JWT_ISSUER, audience });
}

export function verifyCookieValue(value: string | undefined, audience: string): Record<string, unknown> | null {
  if (!value) return null;
  try {
    const payload = jwt.verify(value, jwtSecret(), { algorithms: ['HS256'], issuer: JWT_ISSUER, audience });
    return typeof payload === 'string' ? null : (payload as Record<string, unknown>);
  } catch {
    return null;
  }
}

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

/** Creates a new refresh token row and returns the raw token (only ever sent in the cookie). */
export async function issueRefreshToken(userId: number, remember: boolean) {
  const token = crypto.randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + (remember ? REFRESH_TTL_DAYS_REMEMBER : REFRESH_TTL_DAYS) * DAY_MS);
  await prisma.refreshToken.create({ data: { userId, tokenHash: hashToken(token), expiresAt } });
  return { token, expiresAt };
}

export function setAuthCookies(
  res: Response,
  accessToken: string,
  refresh: { token: string; expiresAt: Date },
  remember: boolean,
) {
  const base = { httpOnly: true, secure: isProduction, sameSite: 'lax' as const };
  res.cookie(ACCESS_COOKIE, accessToken, { ...base, path: '/', maxAge: ACCESS_TTL_SECONDS * 1000 });
  // Without "remember me" the refresh cookie is a session cookie (gone when the browser closes);
  // the DB expiry still limits it to 7 days.
  res.cookie(REFRESH_COOKIE, refresh.token, {
    ...base,
    path: REFRESH_COOKIE_PATH,
    ...(remember ? { expires: refresh.expiresAt } : {}),
  });
}

export function clearAuthCookies(res: Response) {
  const base = { httpOnly: true, secure: isProduction, sameSite: 'lax' as const };
  res.clearCookie(ACCESS_COOKIE, { ...base, path: '/' });
  res.clearCookie(REFRESH_COOKIE, { ...base, path: REFRESH_COOKIE_PATH });
}

/** Remember-me is implied when the stored token lives longer than the short TTL. */
export function wasRemembered(createdAt: Date, expiresAt: Date): boolean {
  return expiresAt.getTime() - createdAt.getTime() > REFRESH_TTL_DAYS * DAY_MS + 60_000;
}
