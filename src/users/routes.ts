import { hash } from '@node-rs/argon2';
import { Router } from 'express';
import { z } from 'zod';
import { Prisma } from '../generated/prisma/client.js';
import { prisma } from '../db.js';
import { requireAdmin, requireAuth } from '../auth/middleware.js';
import { startSession } from '../auth/session.js';
import { passwordField } from '../shared/accounts.js';
import { leaveAllLeagues, lockUser } from '../leagues/members.js';
import { idParam, isNotFound, isUniqueError, listQuery, pageInfo } from '../lib/http.js';

export const usersRouter = Router();
usersRouter.use(requireAuth, requireAdmin);

// Never select passwordHash into API responses.
const publicFields = {
  id: true,
  name: true,
  email: true,
  role: true,
  status: true,
  emailVerifiedAt: true,
  createdAt: true,
  oauthAccounts: { select: { provider: true } },
} satisfies Prisma.UserSelect;

const roleEnum = z.enum(['ADMIN', 'USER']);
const statusEnum = z.enum(['ACTIVE', 'INACTIVE']);

const userQuery = listQuery.extend({
  role: roleEnum.optional(),
  status: statusEnum.optional(),
});

// No defaults here: in Zod 4, .partial() keeps defaults, which would overwrite fields on PATCH.
const userFields = z.object({
  name: z.string().trim().min(1, 'Enter a name.').max(100),
  email: z.string().trim().toLowerCase().email('Enter a valid email address.').max(254),
  role: roleEnum,
  status: statusEnum,
  // Optional on edit; only active admins with a password can sign in. The players' rules, plus 10+ characters.
  password: z.string().min(10, 'Use at least 10 characters.').pipe(passwordField).optional(),
});
const createSchema = userFields.extend({
  role: roleEnum.default('USER'),
  status: statusEnum.default('ACTIVE'),
});
const updateSchema = userFields.partial();

usersRouter.get('/', async (req, res) => {
  const q = userQuery.safeParse(req.query);
  if (!q.success) {
    res.status(400).json({ error: 'Invalid filters.' });
    return;
  }
  const { search, role, status, page, pageSize } = q.data;
  const where: Prisma.UserWhereInput = {
    role,
    status,
    ...(search && {
      OR: [
        { name: { contains: search, mode: 'insensitive' } },
        { email: { contains: search, mode: 'insensitive' } },
      ],
    }),
  };
  const [total, items] = await prisma.$transaction([
    prisma.user.count({ where }),
    prisma.user.findMany({
      where,
      select: publicFields,
      orderBy: { createdAt: 'desc' },
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
  ]);
  res.json({ items, ...pageInfo(total, page, pageSize) });
});

usersRouter.get('/:id', async (req, res) => {
  const id = idParam.safeParse(req.params.id);
  const user = id.success ? await prisma.user.findUnique({ where: { id: id.data }, select: publicFields }) : null;
  if (!user) {
    res.status(404).json({ error: 'User not found.' });
    return;
  }
  res.json(user);
});

usersRouter.post('/', async (req, res) => {
  const body = createSchema.safeParse(req.body);
  if (!body.success) {
    res.status(400).json({ error: 'Please check the form.', fields: z.flattenError(body.error).fieldErrors });
    return;
  }
  const { password, ...data } = body.data;
  try {
    const user = await prisma.user.create({
      // Users created by an admin count as verified.
      data: { ...data, passwordHash: password ? await hash(password) : null, emailVerifiedAt: new Date() },
      select: publicFields,
    });
    res.status(201).json(user);
  } catch (err) {
    if (isUniqueError(err)) {
      res.status(409).json({ error: 'A user with this email already exists.', fields: { email: ['Already in use.'] } });
      return;
    }
    throw err;
  }
});

usersRouter.patch('/:id', async (req, res) => {
  const id = idParam.safeParse(req.params.id);
  const body = updateSchema.safeParse(req.body);
  if (!id.success || !body.success) {
    res.status(400).json({
      error: 'Please check the form.',
      fields: body.success ? undefined : z.flattenError(body.error).fieldErrors,
    });
    return;
  }
  // Admins can't lock themselves out.
  if (id.data === req.user!.id && (body.data.role !== undefined && body.data.role !== 'ADMIN' || body.data.status === 'INACTIVE')) {
    res.status(400).json({ error: "You can't remove your own admin access or deactivate yourself." });
    return;
  }
  const removesAdmin = (body.data.role !== undefined && body.data.role !== 'ADMIN') || body.data.status === 'INACTIVE';
  if (removesAdmin && (await isLastActiveAdmin(id.data))) {
    res.status(400).json({ error: 'At least one active admin must remain.' });
    return;
  }
  const { password, ...data } = body.data;
  const before = await prisma.user.findUnique({ where: { id: id.data }, select: { email: true, role: true, status: true } });
  if (!before) {
    res.status(404).json({ error: 'User not found.' });
    return;
  }
  // The panel sends every field on each save, so compare: only a real change counts.
  const changed = (field: 'email' | 'role' | 'status') => data[field] !== undefined && data[field] !== before[field];
  // Who may sign in, or how, has changed: old sessions and emailed links (maybe sent to the old address) must stop working.
  const endsAccess = Boolean(password) || changed('email') || changed('role') || changed('status');
  // The Google link belongs to the old address, and admins never sign in with Google.
  const unlinksGoogle = changed('email') || (changed('role') && data.role === 'ADMIN');
  const passwordHash = password ? await hash(password) : undefined;
  try {
    const user = await prisma.$transaction(async (tx) => {
      if (unlinksGoogle) await tx.oAuthAccount.deleteMany({ where: { userId: id.data } });
      const updated = await tx.user.update({
        where: { id: id.data },
        data: { ...data, ...(passwordHash && { passwordHash }) },
        select: publicFields,
      });
      if (endsAccess) {
        await tx.emailToken.deleteMany({ where: { userId: id.data } });
        await tx.refreshToken.deleteMany({ where: { userId: id.data } });
      }
      return updated;
    });
    // Admins who change their own email or password stay signed in here (their other devices don't).
    if (endsAccess && user.id === req.user!.id) await startSession(res, user);
    res.json(user);
  } catch (err) {
    if (isNotFound(err)) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }
    if (isUniqueError(err)) {
      res.status(409).json({ error: 'A user with this email already exists.', fields: { email: ['Already in use.'] } });
      return;
    }
    throw err;
  }
});

usersRouter.delete('/:id', async (req, res) => {
  const id = idParam.safeParse(req.params.id);
  if (!id.success) {
    res.status(404).json({ error: 'User not found.' });
    return;
  }
  if (id.data === req.user!.id) {
    res.status(400).json({ error: "You can't delete your own account." });
    return;
  }
  if (await isLastActiveAdmin(id.data)) {
    res.status(400).json({ error: 'At least one active admin must remain.' });
    return;
  }
  try {
    await prisma.$transaction(async (tx) => {
      await lockUser(tx, id.data);
      await leaveAllLeagues(tx, { userId: id.data });
      await tx.user.delete({ where: { id: id.data } });
    });
    res.status(204).end();
  } catch (err) {
    if (isNotFound(err)) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }
    throw err;
  }
});

/** True if this user is an active admin and no other active admin exists. */
async function isLastActiveAdmin(userId: number) {
  const target = await prisma.user.findUnique({ where: { id: userId }, select: { role: true, status: true } });
  if (target?.role !== 'ADMIN' || target.status !== 'ACTIVE') return false;
  const others = await prisma.user.count({ where: { role: 'ADMIN', status: 'ACTIVE', id: { not: userId } } });
  return others === 0;
}
