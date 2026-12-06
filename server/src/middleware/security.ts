import type { RequestHandler } from 'express';
import { AppError } from '../utils/errors.js';

export const securityHeaders: RequestHandler = (_req, res, next) => {
  const allowedHosts = new Set(['127.0.0.1', 'localhost', '[::1]']);
  if (process.env.APP_ORIGIN) {
    try {
      allowedHosts.add(new URL(process.env.APP_ORIGIN).hostname);
    } catch {
      /* Invalid configured origin grants no access. */
    }
  }
  if (!allowedHosts.has(_req.hostname))
    return next(
      new AppError(403, 'Unrecognized host. Use the configured local application address.'),
    );
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'same-origin',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
    'Cross-Origin-Resource-Policy': 'same-origin',
  });
  next();
};
export const writeProtection: RequestHandler = (req, _res, next) => {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  if (req.get('X-GSMS-Request') !== '1')
    return next(
      new AppError(403, 'Request verification failed. Reload the application and try again.'),
    );
  const origin = req.get('origin');
  if (origin) {
    try {
      const url = new URL(origin);
      const allowed = new Set([
        `${req.protocol}://${req.get('host')}`,
        'http://127.0.0.1:5180',
        'http://localhost:5180',
        'http://127.0.0.1:3001',
        'http://localhost:3001',
        ...(process.env.APP_ORIGIN ? [process.env.APP_ORIGIN] : []),
      ]);
      if (!allowed.has(url.origin))
        return next(new AppError(403, 'Cross-origin requests are not allowed.'));
    } catch {
      return next(new AppError(403, 'Invalid request origin.'));
    }
  }
  if (!req.is('application/json'))
    return next(new AppError(415, 'Send this request as application/json.'));
  next();
};

const attempts = new Map<string, { count: number; reset: number }>();
export const loginRateLimit: RequestHandler = (req, _res, next) => {
  const key = req.ip || 'local';
  const now = Date.now();
  if (attempts.size > 5000)
    for (const [ip, item] of attempts) if (item.reset < now) attempts.delete(ip);
  const entry = attempts.get(key);
  if (!entry || entry.reset < now) attempts.set(key, { count: 1, reset: now + 15 * 60_000 });
  else if (++entry.count > (process.env.NODE_ENV === 'test' ? 1000 : 40))
    return next(new AppError(429, 'Too many sign-in attempts. Try again in 15 minutes.'));
  next();
};
