import session, { type SessionData } from 'express-session';
import { prisma } from '../../db.js';

export class SQLiteSessionStore extends session.Store {
  get(sid: string, callback: (err: unknown, session?: SessionData | null) => void) {
    prisma.session
      .findUnique({ where: { id: sid } })
      .then(async (row) => {
        if (!row) return callback(null, null);
        if (row.expiresAt.getTime() <= Date.now()) {
          await prisma.session.deleteMany({ where: { id: sid } });
          return callback(null, null);
        }
        callback(null, JSON.parse(row.data) as SessionData);
      })
      .catch(callback);
  }
  set(sid: string, data: SessionData, callback: (err?: unknown) => void = () => {}) {
    const expiresAt = data.cookie.expires
      ? new Date(data.cookie.expires)
      : new Date(Date.now() + 12 * 3_600_000);
    prisma.session
      .upsert({
        where: { id: sid },
        create: { id: sid, data: JSON.stringify(data), expiresAt },
        update: { data: JSON.stringify(data), expiresAt },
      })
      .then(() => callback())
      .catch(callback);
  }
  destroy(sid: string, callback: (err?: unknown) => void = () => {}) {
    prisma.session
      .deleteMany({ where: { id: sid } })
      .then(() => callback())
      .catch(callback);
  }
  touch(sid: string, data: SessionData, callback: (err?: unknown) => void = () => {}) {
    this.set(sid, data, callback);
  }
}
