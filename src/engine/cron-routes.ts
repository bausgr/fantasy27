// GET /api/cron/tick: the tick for hosts without a background ticker (Vercel Cron calls this path with GET and
// `Authorization: Bearer <CRON_SECRET>`). Refused without a configured secret; the header is compared in
// constant time. GET, so the CSRF check (state-changing methods only) doesn't apply; the secret is the guard.
import { createHash, timingSafeEqual } from 'node:crypto';
import { Router } from 'express';
import { AppError } from '../lib/errors.js';
import { runTick } from './tick.js';
import { prisma } from '../db.js';
import { engineApi, hourlyAfterTick } from './ticker.js';

export const cronRouter = Router();

/** Constant-time comparison of the Authorization header with `Bearer <secret>` (hashed, so lengths don't leak). */
export function cronAuthorized(header: string | undefined, secret: string | undefined): boolean {
  if (!secret || secret.length < 16 || !header) return false;
  const digest = (value: string) => createHash('sha256').update(value).digest();
  return timingSafeEqual(digest(header), digest(`Bearer ${secret}`));
}

cronRouter.get('/tick', async (req, res) => {
  if (!cronAuthorized(req.get('authorization'), process.env.CRON_SECRET)) throw new AppError(401, 'Unauthorized.');
  const result = await runTick(prisma, engineApi());
  await hourlyAfterTick(result);
  res.json({
    skipped: result.skipped ?? null,
    locked: result.locked ?? null,
    live: result.live ? { games: result.live.games, finals: result.live.finals.length, finalStats: result.live.finalStats.length } : null,
    checkLiveScores: result.checkLiveScores ?? false,
    reminders: result.reminders ?? 0,
    errors: result.errors.length,
  });
});
