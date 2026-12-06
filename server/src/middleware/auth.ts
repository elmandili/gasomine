import type { RequestHandler } from 'express';
import type { Role } from '@prisma/client';
import { prisma } from '../db.js';
import { AppError } from '../utils/errors.js';
import type { AuthUser } from '../types.js';

export const requireAuth: RequestHandler = async (req, _res, next) => {
  if (!req.session.userId) return next(new AppError(401, 'Please sign in to continue.'));
  const user = await prisma.user.findUnique({
    where: { id: req.session.userId },
    include: { employee: true },
  });
  const duration = req.session.remember ? 30 * 86_400_000 : 12 * 3_600_000;
  if (
    !user ||
    !user.isActive ||
    user.sessionVersion !== req.session.version ||
    !req.session.authenticatedAt ||
    Date.now() - req.session.authenticatedAt > duration
  ) {
    req.session.destroy(() => {});
    return next(new AppError(401, 'Your session has expired. Please sign in again.'));
  }
  req.user = publicUser(user);
  if (
    user.mustChangePassword &&
    !['/auth/me', '/auth/change-password', '/auth/logout', '/settings/public'].includes(req.path)
  ) {
    return next(new AppError(403, 'Change your temporary password before continuing.'));
  }
  next();
};
export function publicUser(user: {
  id: string;
  stationId: string;
  username: string;
  email: string | null;
  fullName: string;
  role: Role;
  isActive: boolean;
  mustChangePassword: boolean;
  sessionVersion: number;
  employee?: { id: string } | null;
}): AuthUser {
  return {
    id: user.id,
    stationId: user.stationId,
    username: user.username,
    email: user.email,
    fullName: user.fullName,
    role: user.role,
    isActive: user.isActive,
    mustChangePassword: user.mustChangePassword,
    employeeId: user.employee?.id ?? null,
    sessionVersion: user.sessionVersion,
  };
}
export function requireRole(...roles: Role[]): RequestHandler {
  return (req, _res, next) =>
    roles.includes(req.user!.role)
      ? next()
      : next(new AppError(403, 'You do not have permission for this action.'));
}
