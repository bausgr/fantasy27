// /api/content-sections: the editable page text (the Rules page). Admins only. Saving clears the cached page.
import { Router } from 'express';
import { z } from 'zod';
import { requireAdmin, requireAuth } from '../auth/middleware.js';
import { prisma } from '../db.js';
import { invalidate } from '../lib/cache.js';
import { NotFound, parseOrThrow, Validation } from '../lib/errors.js';
import { idParam, isNotFound, isUniqueError } from '../lib/http.js';

export const contentSectionsRouter = Router();
contentSectionsRouter.use(requireAuth, requireAdmin);

export const contentPage = z.enum(['rules']);
const ANCHOR = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

const pageQuery = z.object({ page: contentPage.default('rules') });

/** Which public cache key shows a page. */
const clearPage = (page: string) => invalidate(`public:${page}`);

contentSectionsRouter.get('/', async (req, res) => {
  const { page } = parseOrThrow(pageQuery, req.query, 'Invalid page.');
  const items = await prisma.contentSection.findMany({
    where: { page },
    orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
    include: { editor: { select: { id: true, name: true } } },
  });
  res.json({ page, items });
});

// No defaults here: in Zod 4, .partial() keeps defaults, which would overwrite fields on PATCH.
const sectionFields = z.object({
  anchor: z
    .string({ error: 'Enter an anchor.' })
    .trim()
    .toLowerCase()
    .min(1, 'Enter an anchor.')
    .max(40, 'Use at most 40 characters.')
    .regex(ANCHOR, 'Use lowercase letters, numbers and dashes.'),
  heading: z.string({ error: 'Enter a heading.' }).trim().min(1, 'Enter a heading.').max(120, 'Use at most 120 characters.'),
  body: z.string({ error: 'Write the text.' }).trim().min(1, 'Write the text.').max(10_000, 'Use at most 10,000 characters.'),
});
const sectionCreate = sectionFields.extend({ page: contentPage });
const sectionUpdate = sectionFields.partial();

function anchorTaken(): never {
  throw new Validation({ anchor: ['Another section on this page uses this anchor.'] });
}

contentSectionsRouter.post('/', async (req, res) => {
  const body = parseOrThrow(sectionCreate, req.body);
  const last = await prisma.contentSection.aggregate({ where: { page: body.page }, _max: { sortOrder: true } });
  try {
    const created = await prisma.contentSection.create({
      data: { ...body, sortOrder: (last._max.sortOrder ?? 0) + 1, updatedBy: req.user!.id },
    });
    await clearPage(body.page);
    res.status(201).json(created);
  } catch (err) {
    if (isUniqueError(err)) anchorTaken();
    throw err;
  }
});

const orderBody = z.object({
  page: contentPage,
  ids: z.array(idParam).min(1).max(200),
});

/** Saves a new order: `ids` must list every section of the page exactly once. */
contentSectionsRouter.put('/order', async (req, res) => {
  const { page, ids } = parseOrThrow(orderBody, req.body);
  const stored = await prisma.contentSection.findMany({ where: { page }, select: { id: true } });
  const known = new Set(stored.map((s) => s.id));
  if (ids.length !== known.size || new Set(ids).size !== ids.length || ids.some((id) => !known.has(id))) {
    throw new Validation({ ids: ['The list changed meanwhile. Reload the page and try again.'] });
  }
  await prisma.$transaction(ids.map((id, index) => prisma.contentSection.update({ where: { id }, data: { sortOrder: index + 1 } })));
  await clearPage(page);
  res.status(204).end();
});

contentSectionsRouter.patch('/:id', async (req, res) => {
  const id = idParam.safeParse(req.params.id);
  if (!id.success) throw new NotFound('Section not found.');
  const body = parseOrThrow(sectionUpdate, req.body);
  try {
    const updated = await prisma.contentSection.update({ where: { id: id.data }, data: { ...body, updatedBy: req.user!.id } });
    await clearPage(updated.page);
    res.json(updated);
  } catch (err) {
    if (isNotFound(err)) throw new NotFound('Section not found.');
    if (isUniqueError(err)) anchorTaken();
    throw err;
  }
});

contentSectionsRouter.delete('/:id', async (req, res) => {
  const id = idParam.safeParse(req.params.id);
  if (!id.success) throw new NotFound('Section not found.');
  try {
    const deleted = await prisma.contentSection.delete({ where: { id: id.data } });
    await clearPage(deleted.page);
  } catch (err) {
    if (isNotFound(err)) throw new NotFound('Section not found.');
    throw err;
  }
  res.status(204).end();
});
