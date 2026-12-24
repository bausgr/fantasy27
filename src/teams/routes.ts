import { Router } from 'express';
import { z } from 'zod';
import type { Prisma } from '../generated/prisma/client.js';
import { prisma } from '../db.js';
import { requireAdmin, requireAuth } from '../auth/middleware.js';
import {
  formError,
  isForeignKeyError,
  isNotFound,
  isUniqueError,
  listQuery,
  optionalText,
  optionalUrl,
  pageInfo,
  queryBool,
} from '../lib/http.js';

export const teamsRouter = Router();
teamsRouter.use(requireAuth, requireAdmin);

const codeParam = z.string().trim().min(1).max(10);

// No defaults: Zod 4's .partial() would keep them and overwrite fields on PATCH.
const teamFields = z.object({
  name: z.string().trim().min(1, 'Enter a name.').max(200),
  abbreviatedName: optionalText(),
  editorialName: optionalText(),
  tvCode: optionalText(10),
  countryCode: optionalText(10),
  countryName: optionalText(),
  city: optionalText(),
  venueCode: optionalText(20),
  address: optionalText(500),
  website: optionalUrl(),
  ticketsUrl: optionalUrl(),
  twitterAccount: optionalText(),
  president: optionalText(),
  phone: optionalText(50),
  crestUrl: optionalUrl(),
});
const createSchema = teamFields.extend({
  code: z.string().trim().toUpperCase().min(2, 'Use 2–10 letters.').max(10).regex(/^[A-Z0-9]+$/, 'Letters and digits only.'),
});
const updateSchema = teamFields.partial();

const teamQuery = listQuery.extend({ locked: queryBool });

teamsRouter.get('/', async (req, res) => {
  const q = teamQuery.safeParse(req.query);
  if (!q.success) {
    res.status(400).json({ error: 'Invalid filters.' });
    return;
  }
  const { search, locked, page, pageSize } = q.data;
  const where: Prisma.ElgTeamWhereInput = {
    locked,
    ...(search && {
      OR: [
        { code: { contains: search, mode: 'insensitive' } },
        { tvCode: { contains: search, mode: 'insensitive' } },
        { name: { contains: search, mode: 'insensitive' } },
        { city: { contains: search, mode: 'insensitive' } },
      ],
    }),
  };
  const [total, items] = await prisma.$transaction([
    prisma.elgTeam.count({ where }),
    prisma.elgTeam.findMany({ where, orderBy: { name: 'asc' }, skip: (page - 1) * pageSize, take: pageSize }),
  ]);
  res.json({ items, ...pageInfo(total, page, pageSize) });
});

teamsRouter.get('/:code', async (req, res) => {
  const code = codeParam.safeParse(req.params.code);
  const team = code.success ? await prisma.elgTeam.findUnique({ where: { code: code.data } }) : null;
  if (!team) {
    res.status(404).json({ error: 'Team not found.' });
    return;
  }
  res.json(team);
});

teamsRouter.post('/', async (req, res) => {
  const body = createSchema.safeParse(req.body);
  if (!body.success) {
    res.status(400).json(formError(body.error));
    return;
  }
  try {
    res.status(201).json(await prisma.elgTeam.create({ data: { ...body.data, locked: true } }));
  } catch (err) {
    if (isUniqueError(err)) {
      res.status(409).json({ error: 'A team with this code already exists.', fields: { code: ['Already in use.'] } });
      return;
    }
    throw err;
  }
});

teamsRouter.patch('/:code', async (req, res) => {
  const code = codeParam.safeParse(req.params.code);
  const body = updateSchema.safeParse(req.body);
  if (!code.success || !body.success) {
    res.status(400).json(body.success ? { error: 'Invalid team code.' } : formError(body.error));
    return;
  }
  try {
    res.json(await prisma.elgTeam.update({ where: { code: code.data }, data: { ...body.data, locked: true } }));
  } catch (err) {
    if (isNotFound(err)) {
      res.status(404).json({ error: 'Team not found.' });
      return;
    }
    throw err;
  }
});

teamsRouter.post('/:code/unlock', async (req, res) => {
  const code = codeParam.safeParse(req.params.code);
  const { count } = code.success
    ? await prisma.elgTeam.updateMany({ where: { code: code.data }, data: { locked: false } })
    : { count: 0 };
  if (!code.success || count === 0) {
    res.status(404).json({ error: 'Team not found.' });
    return;
  }
  res.json(await prisma.elgTeam.findUnique({ where: { code: code.data } }));
});

teamsRouter.delete('/:code', async (req, res) => {
  const code = codeParam.safeParse(req.params.code);
  if (!code.success) {
    res.status(404).json({ error: 'Team not found.' });
    return;
  }
  try {
    await prisma.elgTeam.delete({ where: { code: code.data } });
    res.status(204).end();
  } catch (err) {
    if (isNotFound(err)) {
      res.status(404).json({ error: 'Team not found.' });
      return;
    }
    if (isForeignKeyError(err)) {
      res.status(409).json({ error: 'This team still has roster stints, games or stats. Remove those first.' });
      return;
    }
    throw err;
  }
});
