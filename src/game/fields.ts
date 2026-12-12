import { z } from 'zod';
import type { Prisma } from '../generated/prisma/client.js';
import { MAX_INT4, seasonCode } from '../lib/http.js';
import { AVAILABILITY_STATUSES } from './rules.js';

/** Prisma Decimal (numeric(4,1)) → number for the client. */
export function num(value: Prisma.Decimal | null): number | null {
  return value === null ? null : value.toNumber();
}

/** Default season for the game: SEASON_CODE (the sync's setting), else E2026. */
export function defaultSeason(env: NodeJS.ProcessEnv = process.env): string {
  const parsed = seasonCode.safeParse(env.SEASON_CODE);
  return parsed.success ? parsed.data : 'E2026';
}

const blankToNull = (v: unknown) => (v === '' || v === null ? null : v);

/** Optional row id: '' or null stores null. */
export const optionalId = z.preprocess(blankToNull, z.coerce.number().int().positive().max(MAX_INT4).nullable().optional());

/** A required row id in a body. */
export const requiredId = z.coerce.number({ error: 'Choose one.' }).int().positive().max(MAX_INT4);

const oneDecimal = (n: number) => Math.abs(Math.round(n * 10) - n * 10) < 1e-9;

/** numeric(4,1) value between min and max with at most one decimal. Accepts a decimal comma. */
export const decimal41 = (min: number, max: number) =>
  z.preprocess(
    (v) => (typeof v === 'string' ? v.trim().replace(',', '.') : v),
    z.coerce
      .number({ error: 'Enter a number.' })
      .min(min, `Must be at least ${min}.`)
      .max(max, `Must be at most ${max}.`)
      .refine(oneDecimal, 'Use at most one decimal.'),
  );

/** Optional numeric(4,1): '' or null stores null. */
export const optionalDecimal41 = (min: number, max: number) =>
  z.preprocess(blankToNull, decimal41(min, max).nullable().optional());

export const gameStatus = z.enum(['TRADES_OPEN', 'GAME_LOCKED', 'CHECK_LIVE_SCORES', 'SUBS_OPEN']);
export const availabilityStatus = z.enum(AVAILABILITY_STATUSES);
export const gamePosition = z.enum(['G', 'F', 'C', 'HC']);
export const roundStatus = z.enum(['UPCOMING', 'IN_PROGRESS', 'COMPLETED']);
export const turnStatus = z.enum(['UPCOMING', 'LOCKED', 'COMPLETED']);
export const teamCode = z.string().trim().toUpperCase().regex(/^[A-Z0-9]{2,5}$/, 'Choose a team.');
export const playerCode = z.string().trim().toUpperCase().regex(/^[A-Z0-9]{1,20}$/, 'Enter a player code.');

/** Body of the Build buttons: { season }. */
export const buildBody = z.object({ season: seasonCode });
