import { Router } from 'express';
import { z } from 'zod';
import { requireAdmin, requireAuth } from '../auth/middleware.js';
import { prisma } from '../db.js';
import type { Prisma } from '../generated/prisma/client.js';
import { startJob } from '../jobs/runner.js';
import { invalidateOnWrite } from '../lib/cache.js';
import { NotFound, parseOrThrow, Validation } from '../lib/errors.js';
import { idParam, isNotFound, isUniqueError, listQuery, optionalDateTime, optionalImageUrl, optionalText, pageInfo, requiredInt, seasonCode } from '../lib/http.js';
import { runNews } from '../news/run.js';
import { defaultSeason } from './fields.js';

// ---------------------------------------------------------------------------
// News: /api/news. The body is plain text (paragraphs split on blank lines), never HTML.
// ---------------------------------------------------------------------------

export const newsRouter = Router();
newsRouter.use(requireAuth, requireAdmin, invalidateOnWrite('public:'));

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** "Round 16: what's new!" → "round-16-what-s-new". */
export function slugify(title: string): string {
  return title
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80)
    .replace(/-+$/g, '');
}

const author = { select: { id: true, name: true } } as const;

const newsQuery = listQuery.extend({ state: z.enum(['published', 'draft']).optional() });

newsRouter.get('/', async (req, res) => {
  const { search, state, page, pageSize } = parseOrThrow(newsQuery, req.query, 'Invalid filters.');
  const where: Prisma.NewsWhereInput = {
    ...(state === 'published' && { publishedAt: { not: null } }),
    ...(state === 'draft' && { publishedAt: null }),
    ...(search && {
      OR: [{ title: { contains: search, mode: 'insensitive' } }, { slug: { contains: search, mode: 'insensitive' } }],
    }),
  };
  const [total, items] = await prisma.$transaction([
    prisma.news.count({ where }),
    prisma.news.findMany({
      where,
      include: { author },
      orderBy: [{ publishedAt: { sort: 'desc', nulls: 'first' } }, { createdAt: 'desc' }],
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
  ]);
  res.json({ items, ...pageInfo(total, page, pageSize) });
});

newsRouter.get('/:id', async (req, res) => {
  const id = idParam.safeParse(req.params.id);
  const item = id.success ? await prisma.news.findUnique({ where: { id: id.data }, include: { author } }) : null;
  if (!item) throw new NotFound('News item not found.');
  res.json(item);
});

// No defaults here: in Zod 4, .partial() keeps defaults, which would overwrite fields on PATCH.
const newsFields = z.object({
  title: z.string().trim().min(1, 'Enter a title.').max(160),
  slug: z.preprocess(
    (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
    z.string().trim().toLowerCase().max(80).regex(SLUG, 'Use lowercase letters, numbers and dashes.').optional(),
  ),
  summary: optionalText(300),
  body: z.string().trim().min(1, 'Write the text.').max(20_000),
  imageUrl: optionalImageUrl(),
  publishedAt: optionalDateTime,
});
const newsUpdate = newsFields.partial();

function slugTaken(): never {
  throw new Validation({ slug: ['Another news item uses this slug.'] });
}

newsRouter.post('/', async (req, res) => {
  const body = parseOrThrow(newsFields, req.body);
  const slug = body.slug ?? slugify(body.title);
  if (!slug) throw new Validation({ slug: ['Enter a slug (the title has no letters or numbers).'] });
  try {
    res.status(201).json(await prisma.news.create({ data: { ...body, slug, authorId: req.user!.id }, include: { author } }));
  } catch (err) {
    if (isUniqueError(err)) slugTaken();
    throw err;
  }
});

/** Adds the newest items of EuroLeague's news page that aren't here yet, as a job (src/news/run.ts). */
newsRouter.post('/fetch', async (req, res) => {
  const job = await startJob(prisma, 'news-fetch', req.user?.id, async (report) => ({ ...(await runNews(prisma, { report })) }));
  res.status(202).json(job);
});

newsRouter.patch('/:id', async (req, res) => {
  const id = idParam.safeParse(req.params.id);
  if (!id.success) throw new NotFound('News item not found.');
  const body = parseOrThrow(newsUpdate, req.body);
  try {
    res.json(await prisma.news.update({ where: { id: id.data }, data: body, include: { author } }));
  } catch (err) {
    if (isNotFound(err)) throw new NotFound('News item not found.');
    if (isUniqueError(err)) slugTaken();
    throw err;
  }
});

newsRouter.delete('/:id', async (req, res) => {
  const id = idParam.safeParse(req.params.id);
  if (!id.success) throw new NotFound('News item not found.');
  try {
    await prisma.news.delete({ where: { id: id.data } });
  } catch (err) {
    if (isNotFound(err)) throw new NotFound('News item not found.');
    throw err;
  }
  res.status(204).end();
});

// ---------------------------------------------------------------------------
// Prizes: /api/prizes, per season and rank range.
// ---------------------------------------------------------------------------

export const prizesRouter = Router();
prizesRouter.use(requireAuth, requireAdmin, invalidateOnWrite('public:'));

const prizesQuery = z.object({ season: seasonCode.optional() });

prizesRouter.get('/', async (req, res) => {
  const { season = defaultSeason() } = parseOrThrow(prizesQuery, req.query, 'Invalid filters.');
  const items = await prisma.prize.findMany({ where: { seasonCode: season }, orderBy: [{ sortOrder: 'asc' }, { rankFrom: 'asc' }] });
  res.json({ season, items });
});

const prizeFields = z.object({
  title: z.string().trim().min(1, 'Enter a title.').max(120),
  description: optionalText(2000),
  rankFrom: requiredInt(1, 1_000_000),
  rankTo: requiredInt(1, 1_000_000),
  imageUrl: optionalImageUrl(),
  sortOrder: requiredInt(0, 1000),
  seasonCode,
});
const rankOrder = { message: 'Must be the same as or after "from".', path: ['rankTo'] };
const prizeCreate = prizeFields.refine((p) => p.rankFrom <= p.rankTo, rankOrder);
const prizeUpdate = prizeFields.partial();

prizesRouter.post('/', async (req, res) => {
  const body = parseOrThrow(prizeCreate, req.body);
  res.status(201).json(await prisma.prize.create({ data: body }));
});

prizesRouter.patch('/:id', async (req, res) => {
  const id = idParam.safeParse(req.params.id);
  if (!id.success) throw new NotFound('Prize not found.');
  const body = parseOrThrow(prizeUpdate, req.body);
  const stored = await prisma.prize.findUnique({ where: { id: id.data }, select: { rankFrom: true, rankTo: true } });
  if (!stored) throw new NotFound('Prize not found.');
  if ((body.rankFrom ?? stored.rankFrom) > (body.rankTo ?? stored.rankTo)) throw new Validation({ rankTo: [rankOrder.message] });
  res.json(await prisma.prize.update({ where: { id: id.data }, data: body }));
});

prizesRouter.delete('/:id', async (req, res) => {
  const id = idParam.safeParse(req.params.id);
  if (!id.success) throw new NotFound('Prize not found.');
  try {
    await prisma.prize.delete({ where: { id: id.data } });
  } catch (err) {
    if (isNotFound(err)) throw new NotFound('Prize not found.');
    throw err;
  }
  res.status(204).end();
});
