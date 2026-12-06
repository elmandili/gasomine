import { Router } from 'express';
import bcrypt from 'bcrypt';
import { z } from 'zod';
import { prisma, transaction } from '../../db.js';
import { assert } from '../../utils/errors.js';
import { audit } from '../../utils/audit.js';
import { publicUser } from '../../middleware/auth.js';
import { loginRateLimit } from '../../middleware/security.js';

export const passwordSchema = z
  .string()
  .min(10, 'Use at least 10 characters.')
  .max(72)
  .refine((v) => Buffer.byteLength(v, 'utf8') <= 72, 'Password must fit within 72 UTF-8 bytes.')
  .regex(/[a-z]/, 'Include a lowercase letter.')
  .regex(/[A-Z]/, 'Include an uppercase letter.')
  .regex(/[0-9]/, 'Include a number.')
  .regex(/[^a-zA-Z0-9]/, 'Include a symbol.');
export const authRouter = Router();
export const authProtectedRouter = Router();
authRouter.post('/login', loginRateLimit, async (req, res) => {
  const input = z
    .object({
      login: z.string().trim().min(1).max(150),
      password: z.string().min(1).max(200),
      remember: z.boolean().default(false),
    })
    .parse(req.body);
  const login = input.login.toLowerCase();
  const user = await prisma.user.findFirst({
    where: { OR: [{ username: login }, { email: login }] },
    include: { employee: true },
  });
  // An actual dummy hash makes unknown usernames follow the same expensive verification path.
  const valid = await bcrypt.compare(
    input.password,
    user?.passwordHash || '$2b$12$N9qo8uLOickgx2ZMRZoMyeIjZAgcfl7p92ldGxad68LJZdL17lhWy',
  );
  assert(user && user.isActive && valid, 'Invalid username or password.', 401);
  await new Promise<void>((resolve, reject) =>
    req.session.regenerate((err) => (err ? reject(err) : resolve())),
  );
  req.session.userId = user.id;
  req.session.version = user.sessionVersion;
  req.session.authenticatedAt = Date.now();
  req.session.remember = input.remember;
  req.session.cookie.maxAge = input.remember ? 30 * 86_400_000 : 12 * 3_600_000;
  await transaction((tx) => audit(tx, user, 'LOGIN', 'User', user.id));
  await new Promise<void>((resolve, reject) =>
    req.session.save((err) => (err ? reject(err) : resolve())),
  );
  res.json(publicUser(user));
});
authProtectedRouter.get('/me', (req, res) => res.json(req.user));
authProtectedRouter.post('/logout', async (req, res) => {
  await transaction((tx) => audit(tx, req.user!, 'LOGOUT', 'User', req.user!.id));
  await new Promise<void>((resolve, reject) =>
    req.session.destroy((err) => (err ? reject(err) : resolve())),
  );
  res.clearCookie('gsms.sid');
  res.json({ message: 'Signed out.' });
});
authProtectedRouter.post('/change-password', async (req, res) => {
  const input = z
    .object({ currentPassword: z.string().min(1).max(200), newPassword: passwordSchema })
    .parse(req.body);
  const user = await prisma.user.findUniqueOrThrow({ where: { id: req.user!.id } });
  assert(
    await bcrypt.compare(input.currentPassword, user.passwordHash),
    'Current password is incorrect.',
    400,
  );
  assert(input.currentPassword !== input.newPassword, 'Choose a different password.');
  const hash = await bcrypt.hash(input.newPassword, 12);
  const updated = await transaction(async (tx) => {
    const changed = await tx.user.update({
      where: { id: user.id },
      data: { passwordHash: hash, mustChangePassword: false, sessionVersion: { increment: 1 } },
      include: { employee: true },
    });
    await audit(tx, req.user!, 'PASSWORD_CHANGED', 'User', user.id);
    return changed;
  });
  req.session.version = updated.sessionVersion;
  await new Promise<void>((resolve, reject) =>
    req.session.save((err) => (err ? reject(err) : resolve())),
  );
  res.json(publicUser(updated));
});
