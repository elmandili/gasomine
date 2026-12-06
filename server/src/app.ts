import './types.js';
import express, { type ErrorRequestHandler } from 'express';
import session from 'express-session';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { prisma, serverRoot } from './db.js';
import { AppError } from './utils/errors.js';
import { SQLiteSessionStore } from './modules/auth/session-store.js';
import { requireAuth } from './middleware/auth.js';
import { securityHeaders, writeProtection } from './middleware/security.js';
import { responsePrivacy } from './middleware/privacy.js';
import { authRouter, authProtectedRouter } from './modules/auth/auth.routes.js';
import { employeesRouter } from './modules/employees/employees.routes.js';
import { attendanceRouter } from './modules/attendance/attendance.routes.js';
import { shiftsRouter } from './modules/shifts/shifts.routes.js';
import { tasksRouter } from './modules/tasks/tasks.routes.js';
import { handoversRouter } from './modules/handovers/handovers.routes.js';
import { fuelTypesRouter } from './modules/fuel-types/fuel-types.routes.js';
import { salesRouter } from './modules/sales/sales.routes.js';
import { inventoryRouter } from './modules/inventory/inventory.routes.js';
import { expensesRouter } from './modules/expenses/expenses.routes.js';
import { incidentsRouter } from './modules/incidents/incidents.routes.js';
import { dashboardRouter } from './modules/dashboard/dashboard.routes.js';
import { reportsRouter } from './modules/reports/reports.routes.js';
import { auditRouter } from './modules/audit/audit.routes.js';
import { settingsRouter } from './modules/settings/settings.routes.js';
import {
  notificationsRouter,
  announcementsRouter,
} from './modules/notifications/notifications.routes.js';
import { uploadsRouter } from './modules/uploads/uploads.routes.js';
import { searchRouter } from './modules/search/search.routes.js';
import { adminRouter } from './modules/admin/admin.routes.js';

function sessionSecret() {
  if (process.env.SESSION_SECRET) {
    if (process.env.SESSION_SECRET.length < 32)
      throw new Error('SESSION_SECRET must have at least 32 characters.');
    return process.env.SESSION_SECRET;
  }
  if (process.env.NODE_ENV === 'production')
    throw new Error('Set a random SESSION_SECRET of at least 32 characters for production.');
  const file = path.join(serverRoot, '.session-secret');
  if (!existsSync(file))
    writeFileSync(file, randomBytes(48).toString('base64url'), { flag: 'wx', mode: 0o600 });
  return readFileSync(file, 'utf8').trim();
}
export const app = express();
app.disable('x-powered-by');
app.use(securityHeaders);
app.use(express.json({ limit: '3mb' }));
app.use('/api', (_req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});
app.use('/api', writeProtection);
app.use(
  '/api',
  session({
    name: 'gsms.sid',
    secret: sessionSecret(),
    store: new SQLiteSessionStore(),
    resave: false,
    saveUninitialized: false,
    rolling: false,
    cookie: {
      httpOnly: true,
      sameSite: 'strict',
      secure: process.env.COOKIE_SECURE === 'true',
      maxAge: 12 * 3_600_000,
    },
  }),
);
app.get('/api/health', async (_req, res) => {
  await prisma.station.count();
  res.json({ status: 'ok', application: 'GSMS', version: '1.0.0' });
});
app.use('/api/auth', authRouter);
app.use('/api', requireAuth);
app.use('/api', responsePrivacy);
app.use('/api/auth', authProtectedRouter);
app.use('/api/employees', employeesRouter);
app.use('/api/attendance', attendanceRouter);
app.use('/api/shifts', shiftsRouter);
app.use('/api/tasks', tasksRouter);
app.use('/api/handovers', handoversRouter);
app.use('/api/fuel-types', fuelTypesRouter);
app.use('/api/sales', salesRouter);
app.use('/api/inventory', inventoryRouter);
app.use('/api/expenses', expensesRouter);
app.use('/api/incidents', incidentsRouter);
app.use('/api/dashboard', dashboardRouter);
app.use('/api/reports', reportsRouter);
app.use('/api/audit', auditRouter);
app.use('/api/settings', settingsRouter);
app.use('/api/notifications', notificationsRouter);
app.use('/api/announcements', announcementsRouter);
app.use('/api/uploads', uploadsRouter);
app.use('/api/search', searchRouter);
app.use('/api/admin', adminRouter);
app.use('/api', (_req, _res, next) => next(new AppError(404, 'API endpoint not found.')));

const clientDist = path.resolve(serverRoot, '../client/dist');
if (existsSync(path.join(clientDist, 'index.html'))) {
  app.use(express.static(clientDist));
  app.use((req, res, next) =>
    req.method === 'GET' && req.accepts('html')
      ? res.sendFile(path.join(clientDist, 'index.html'))
      : next(),
  );
}
app.use((_req, _res, next) => next(new AppError(404, 'Page not found.')));
const errors: ErrorRequestHandler = (err: unknown, _req, res, _next) => {
  if (err instanceof AppError) {
    res.status(err.status).json({ message: err.message });
    return;
  }
  if (err instanceof z.ZodError) {
    res.status(400).json({
      message: err.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '),
      errors: z.flattenError(err),
    });
    return;
  }
  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    const status = err.code === 'P2002' ? 409 : err.code === 'P2025' ? 404 : 400;
    res.status(status).json({
      message:
        err.code === 'P2002'
          ? 'This record conflicts with an existing record. Check unique fields or active records.'
          : err.code === 'P2025'
            ? 'Record not found.'
            : 'This change is not valid for the current database state.',
    });
    return;
  }
  if (
    err &&
    typeof err === 'object' &&
    'status' in err &&
    (err.status === 400 || err.status === 413)
  ) {
    res.status(Number(err.status)).json({
      message: err.status === 413 ? 'The uploaded request is too large.' : 'Invalid JSON request.',
    });
    return;
  }
  console.error('Unhandled application error:', err instanceof Error ? err.message : err);
  res
    .status(500)
    .json({ message: 'Something went wrong. Please retry; no changes were confirmed.' });
};
app.use(errors);
