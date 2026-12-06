import type { Role } from '@prisma/client';

export interface AuthUser {
  id: string;
  stationId: string;
  username: string;
  email: string | null;
  fullName: string;
  role: Role;
  isActive: boolean;
  mustChangePassword: boolean;
  employeeId: string | null;
  sessionVersion: number;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}
declare module 'express-session' {
  interface SessionData {
    userId: string;
    version: number;
    authenticatedAt: number;
    remember: boolean;
  }
}
