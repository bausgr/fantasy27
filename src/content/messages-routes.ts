// /api/contact-messages: messages from the player app's Contact page (admins only).
import { Router } from 'express';
import { z } from 'zod';
import { requireAdmin, requireAuth } from '../auth/middleware.js';
import { prisma } from '../db.js';
import type { Prisma } from '../generated/prisma/client.js';
import { NotFound, parseOrThrow } from '../lib/errors.js';
import { idParam, isNotFound, listQuery, pageInfo } from '../lib/http.js';

export const contactMessagesRouter = Router();
contactMessagesRouter.use(requireAuth, requireAdmin);

export const contactTopic = z.enum(['RULES', 'ACCOUNT', 'SCORE_OR_PRICE', 'PRIZES', 'OTHER']);
export const contactStatus = z.enum(['NEW', 'HANDLED']);

const include = {
  user: { select: { id: true, name: true, email: true } },
  handler: { select: { id: true, name: true } },
} as const;

const messagesQuery = listQuery.extend({ status: contactStatus.optional(), topic: contactTopic.optional() });

contactMessagesRouter.get('/', async (req, res) => {
  const { search, status, topic, page, pageSize } = parseOrThrow(messagesQuery, req.query, 'Invalid filters.');
  const where: Prisma.ContactMessageWhereInput = {
    ...(status && { status }),
    ...(topic && { topic }),
    ...(search && {
      OR: [
        { name: { contains: search, mode: 'insensitive' } },
        { email: { contains: search, mode: 'insensitive' } },
        { message: { contains: search, mode: 'insensitive' } },
      ],
    }),
  };
  const [total, items] = await prisma.$transaction([
    prisma.contactMessage.count({ where }),
    prisma.contactMessage.findMany({
      where,
      include,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
  ]);
  res.json({ items, ...pageInfo(total, page, pageSize) });
});

/** For the nav badge: how many messages are still new. */
contactMessagesRouter.get('/new-count', async (_req, res) => {
  res.json({ count: await prisma.contactMessage.count({ where: { status: 'NEW' } }) });
});

contactMessagesRouter.get('/:id', async (req, res) => {
  const id = idParam.safeParse(req.params.id);
  const item = id.success ? await prisma.contactMessage.findUnique({ where: { id: id.data }, include }) : null;
  if (!item) throw new NotFound('Message not found.');
  res.json(item);
});

const statusBody = z.object({ status: contactStatus });

/** Mark handled (records who and when) or reopen. */
contactMessagesRouter.patch('/:id', async (req, res) => {
  const id = idParam.safeParse(req.params.id);
  if (!id.success) throw new NotFound('Message not found.');
  const { status } = parseOrThrow(statusBody, req.body);
  const data =
    status === 'HANDLED'
      ? { status, handledAt: new Date(), handledBy: req.user!.id }
      : { status, handledAt: null, handledBy: null };
  try {
    res.json(await prisma.contactMessage.update({ where: { id: id.data }, data, include }));
  } catch (err) {
    if (isNotFound(err)) throw new NotFound('Message not found.');
    throw err;
  }
});

contactMessagesRouter.delete('/:id', async (req, res) => {
  const id = idParam.safeParse(req.params.id);
  if (!id.success) throw new NotFound('Message not found.');
  try {
    await prisma.contactMessage.delete({ where: { id: id.data } });
  } catch (err) {
    if (isNotFound(err)) throw new NotFound('Message not found.');
    throw err;
  }
  res.status(204).end();
});
