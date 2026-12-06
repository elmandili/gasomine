import type { RequestHandler } from 'express';

/** Defense in depth for nested operational projections; own profile data is preserved. */
export const responsePrivacy: RequestHandler = (req, res, next) => {
  const json = res.json.bind(res);
  res.json = (body: unknown) => {
    const clean = (value: unknown): unknown => {
      if (
        value === null ||
        typeof value !== 'object' ||
        value instanceof Date ||
        Buffer.isBuffer(value)
      )
        return value;
      if (Array.isArray(value)) return value.map(clean);
      const object = value as Record<string, unknown>;
      const result: Record<string, unknown> = {};
      const otherEmployee =
        req.user?.role === 'EMPLOYEE' &&
        typeof object.employeeCode === 'string' &&
        typeof object.userId === 'string' &&
        object.id !== req.user.employeeId;
      const otherUser =
        req.user?.role === 'EMPLOYEE' &&
        typeof object.fullName === 'string' &&
        typeof object.role === 'string' &&
        object.id !== req.user.id;
      for (const [key, item] of Object.entries(object)) {
        if (['passwordHash', 'password', 'secret'].includes(key)) continue;
        if (
          otherEmployee &&
          ['phone', 'notes', 'startDate', 'userId', 'createdAt', 'updatedAt'].includes(key)
        )
          continue;
        if (
          otherUser &&
          ['username', 'email', 'mustChangePassword', 'sessionVersion'].includes(key)
        )
          continue;
        result[key] = clean(item);
      }
      return result;
    };
    return json(clean(body));
  };
  next();
};
