import type { Db } from '../db.js';
import type { AuthUser } from '../types.js';

function safeJson(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  return JSON.stringify(value, (key, val) =>
    /password|secret|cookie/i.test(key) ? '[REDACTED]' : val,
  );
}
export async function audit(
  tx: Db,
  actor: Pick<AuthUser, 'id' | 'stationId'>,
  action: string,
  entityType: string,
  entityId: string,
  before?: unknown,
  after?: unknown,
  reason?: string,
) {
  return tx.auditLog.create({
    data: {
      stationId: actor.stationId,
      userId: actor.id,
      action,
      entityType,
      entityId,
      previousValues: safeJson(before),
      newValues: safeJson(after),
      reason,
    },
  });
}
export async function notify(tx: Db, userId: string, title: string, message: string, link = '/') {
  return tx.notification.create({ data: { userId, title, message, link } });
}
export async function notifyManagers(
  tx: Db,
  stationId: string,
  title: string,
  message: string,
  link = '/',
) {
  const users = await tx.user.findMany({
    where: { stationId, isActive: true, role: { in: ['OWNER', 'MANAGER'] } },
    select: { id: true },
  });
  for (const user of users) await notify(tx, user.id, title, message, link);
}
