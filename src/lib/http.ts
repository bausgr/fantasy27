import { z } from 'zod';
import { Prisma } from '../generated/prisma/client.js';
import { IMAGE_HOSTS, isAllowedImageUrl } from '../shared/images.js';

/** Prisma: unique constraint violated (e.g. duplicate email or SKU). */
export function isUniqueError(err: unknown) {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002';
}

/** Prisma: record to update/delete does not exist. */
export function isNotFound(err: unknown) {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2025';
}

/** For z.preprocess: treat '' / null as missing so z.coerce.number() doesn't turn it into 0. */
export const blankToUndefined = (v: unknown) => (v === '' || v === null ? undefined : v);

/** Largest PostgreSQL INTEGER: a bigger id would make the query fail with a 500 instead of a 404. */
export const MAX_INT4 = 2_147_483_647;

/** Route param `:id` → positive integer. */
export const idParam = z.coerce.number().int().positive().max(MAX_INT4);

/** Common list query: ?search=&page=&pageSize= (entity routers extend it with their filters). */
export const listQuery = z.object({
  search: z.string().trim().max(100).optional().transform((s) => s || undefined),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(10),
});

export function pageInfo(total: number, page: number, pageSize: number) {
  return { total, page, pageSize, pages: Math.max(1, Math.ceil(total / pageSize)) };
}

/** Prisma: foreign key constraint failed (the row is still referenced, or points at a missing row). */
export function isForeignKeyError(err: unknown) {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2003';
}

/** 400 with field errors in the shape the front end shows next to each field. */
export function formError(error: z.ZodError) {
  return { error: 'Please check the form.', fields: z.flattenError(error).fieldErrors };
}

/** Optional text field: trimmed; '' or null stores null. */
export const optionalText = (max = 200) =>
  z.preprocess((v) => (typeof v === 'string' && v.trim() === '' ? null : v), z.string().trim().max(max).nullable().optional());

/**
 * Optional link: like optionalText, but a value with a scheme must be http(s), so `javascript:` and the like
 * are never stored. Scheme-less values ("www.club.com", as the API sometimes sends) stay allowed, but not
 * ones starting with a slash or backslash (`//evil.example` would be a link to another host).
 */
export const optionalUrl = (max = 500) =>
  optionalText(max).refine(
    (v) => v == null || (/^https?:\/\/[^/\\\s]/i.test(v) ? true : !/^[a-z][a-z0-9+.-]*:/i.test(v) && !/^[/\\]/.test(v)),
    'Use an http:// or https:// link.',
  );

/** Optional link that must be a full http(s) URL with a host (for links shown to game users). */
export const optionalHttpUrl = (max = 500) =>
  optionalText(max).refine((v) => v == null || /^https?:\/\/[^/\\\s]+/i.test(v), 'Use a full link starting with https://.');

/** Optional image link: https on one of the hosts the player app's CSP allows (src/shared/images.ts). */
export const optionalImageUrl = (max = 500) =>
  optionalText(max).refine((v) => v == null || isAllowedImageUrl(v), `Use an https link on ${IMAGE_HOSTS.join(' or ')}.`);

/** Required count: '' or null is an error, never a silent 0. */
export const requiredInt = (min: number, max: number) =>
  z.preprocess(blankToUndefined, z.coerce.number({ error: 'Enter a number.' }).int().min(min).max(max));

/** Optional integer field: '' or null stores null. */
export const optionalInt = (min = 0, max = 1_000_000) =>
  z.preprocess((v) => (v === '' || v === null ? null : v), z.coerce.number().int().min(min).max(max).nullable().optional());

/** 'YYYY-MM-DD' → Date at UTC midnight (for DATE columns). */
export const dateOnly = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use the format YYYY-MM-DD.')
  // A real calendar date only: 2026-02-31 would otherwise roll over to 2026-03-03.
  .refine((s) => {
    const d = new Date(`${s}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
  }, 'Not a valid date.')
  .transform((s) => new Date(`${s}T00:00:00Z`));

/** A YYYY-MM-DD prefix that is not a real calendar date (e.g. 2026-02-31). */
function impossibleDatePrefix(v: unknown): boolean {
  if (typeof v !== 'string') return false;
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(v);
  if (!match) return false;
  const d = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return d.toISOString().slice(0, 10) !== match[0];
}

/** ISO date-time string (or YYYY-MM-DD) → Date; '' or null stores null. */
export const optionalDateTime = z.preprocess(
  (v) => (v === '' || v === null ? null : impossibleDatePrefix(v) ? 'invalid' : v),
  z.coerce.date().nullable().optional().refine((d) => d == null || !Number.isNaN(d.getTime()), 'Not a valid date.'),
);

/** Season code such as E2026. */
export const seasonCode = z.string().regex(/^E\d{4}$/, 'Season code looks like E2026.');

/** Query flag: "true" / "false" → boolean, anything else → undefined. */
export const queryBool = z
  .enum(['true', 'false'])
  .optional()
  .transform((v) => (v === undefined ? undefined : v === 'true'));
