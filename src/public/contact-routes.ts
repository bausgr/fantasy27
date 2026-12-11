// POST /api/public/contact: the player app's Contact form. Rate-limited in createApp() (5 per hour per IP).
import { Router } from 'express';
import { optionalUser } from '../auth/middleware.js';
import { prisma } from '../db.js';
import { parseOrThrow } from '../lib/errors.js';
import { contactMessageFields, contactVisitorFields, type ContactTopicValue } from '../shared/contact.js';

export const publicContactRouter = Router();

/**
 * Saves the message for the admin panel's Messages page and answers 202. A signed-in player's name and email
 * come from the account, never from the body. A filled-in honeypot (`leaveEmpty`) is dropped (logged, without the message) but answered the same way.
 */
publicContactRouter.post('/contact', async (req, res) => {
  const user = await optionalUser(req);
  let data: { userId: number | null; name: string; email: string; topic: ContactTopicValue; message: string; leaveEmpty?: string };
  if (user) {
    const body = parseOrThrow(contactMessageFields, req.body);
    data = { ...body, userId: user.id, name: user.name.slice(0, 80), email: user.email };
  } else {
    data = { ...parseOrThrow(contactVisitorFields, req.body), userId: null };
  }
  if (data.leaveEmpty?.trim()) {
    console.warn('Contact message dropped: the honeypot field was filled in.');
  } else {
    const { userId, name, email, topic, message } = data;
    await prisma.contactMessage.create({ data: { userId, name, email, topic, message } });
  }
  res.status(202).json({ ok: true });
});
