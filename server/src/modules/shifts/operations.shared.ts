import type { Prisma } from '@prisma/client';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { serverRoot, type Db } from '../../db.js';
import type { AuthUser } from '../../types.js';
import { assert } from '../../utils/errors.js';
import { money } from '../../utils/precision.js';
import { id } from '../../utils/validation.js';

// Never use `user: true` in operational responses (or in their audit snapshots).
export const safeUserSelect = {
  id: true,
  fullName: true,
  username: true,
  email: true,
  role: true,
  isActive: true,
  mustChangePassword: true,
} as const satisfies Prisma.UserSelect;
export const employeeInclude = { user: { select: safeUserSelect } } as const;
export const publicEmployeeSelect = {
  id: true,
  position: true,
  employeeCode: true,
  user: { select: { id: true, fullName: true, role: true } },
} as const satisfies Prisma.EmployeeSelect;
export type PublicEmployee = Prisma.EmployeeGetPayload<{ select: typeof publicEmployeeSelect }>;
export const shiftInclude = {
  assignments: { include: { employee: { include: employeeInclude } } },
  responsibleEmployee: { include: employeeInclude },
} as const satisfies Prisma.ShiftInclude;

/** Keep the actor's own profile and manager/owner data; explicitly project coworkers. */
export function employeeForActor<T extends PublicEmployee>(
  employee: T,
  actor: AuthUser,
): T | PublicEmployee {
  if (actor.role !== 'EMPLOYEE' || employee.id === actor.employeeId) return employee;
  return {
    id: employee.id,
    position: employee.position,
    employeeCode: employee.employeeCode,
    user: { id: employee.user.id, fullName: employee.user.fullName, role: employee.user.role },
  };
}

export function shiftForActor(
  shift: Prisma.ShiftGetPayload<{ include: typeof shiftInclude }>,
  actor: AuthUser,
) {
  return {
    ...shift,
    assignments: shift.assignments.map((assignment) => ({
      ...assignment,
      employee: employeeForActor(assignment.employee, actor),
    })),
    responsibleEmployee: shift.responsibleEmployee
      ? employeeForActor(shift.responsibleEmployee, actor)
      : null,
  };
}

export const utcDate = z.iso
  .datetime({ offset: true })
  .refine(
    (value) => Number.isFinite(Date.parse(value)),
    'Enter a valid timestamp with a timezone.',
  );
export const employeeIdsInput = z
  .array(id)
  .min(1)
  .max(100)
  .refine(
    (values) => new Set(values).size === values.length,
    'An employee may only be assigned once.',
  );
export const checklistInput = z
  .array(z.string().trim().min(1).max(500))
  .max(100)
  .refine((values) => new Set(values).size === values.length, 'Checklist items must be unique.');
export const imageInput = z
  .string()
  .max(300)
  .regex(/^\/api\/uploads\/[a-zA-Z0-9_-]+\.(?:jpg|png|webp)$/, 'Use an uploaded image.');

export function requireManager(actor: AuthUser): void {
  assert(
    actor.role === 'OWNER' || actor.role === 'MANAGER',
    'You do not have permission for this action.',
    403,
  );
}

export function protectOwner(actor: AuthUser, target: { user: { role: string } }): void {
  assert(
    actor.role !== 'MANAGER' || target.user.role !== 'OWNER',
    'Managers cannot change the owner’s employee records.',
    403,
  );
}

export async function actorEmployee(tx: Db, actor: AuthUser) {
  assert(actor.employeeId, 'An active employee profile is required for this action.', 403);
  const employee = await tx.employee.findFirst({
    where: {
      id: actor.employeeId,
      stationId: actor.stationId,
      userId: actor.id,
      user: { isActive: true, stationId: actor.stationId },
    },
    include: employeeInclude,
  });
  assert(employee, 'An active employee profile is required for this action.', 403);
  return employee;
}

export async function activeEmployees(tx: Db, stationId: string, employeeIds: string[]) {
  assert(
    employeeIds.length > 0 && employeeIds.length <= 100,
    'Assign between 1 and 100 employees.',
  );
  assert(
    new Set(employeeIds).size === employeeIds.length,
    'An employee may only be assigned once.',
  );
  const employees = await tx.employee.findMany({
    where: { id: { in: employeeIds }, stationId, user: { isActive: true, stationId } },
    include: employeeInclude,
  });
  assert(
    employees.length === employeeIds.length,
    'Every assigned employee must be active and belong to this station.',
  );
  return employees;
}

export function requireAssignment(
  shift: { assignments: { employeeId: string }[] },
  employeeId: string,
): void {
  assert(
    shift.assignments.some((assignment) => assignment.employeeId === employeeId),
    'You are not assigned to this shift.',
    403,
  );
}

export function requireMutableShift(shift: { status: string }): void {
  assert(
    !['COMPLETED', 'CANCELLED'].includes(shift.status),
    'Completed or cancelled shifts are read-only.',
    409,
  );
}

export function orderedDates(startsAt: Date, endsAt: Date): void {
  assert(
    Number.isFinite(startsAt.getTime()) && Number.isFinite(endsAt.getTime()) && endsAt > startsAt,
    'End time must follow start time.',
  );
}

export function safeInteger(
  value: bigint,
  message = 'The calculated amount exceeds the supported limit.',
): number {
  assert(
    value <= BigInt(Number.MAX_SAFE_INTEGER) && value >= BigInt(Number.MIN_SAFE_INTEGER),
    message,
  );
  return Number(value);
}

/** Persisted Prisma Int fields must stay inside their signed 32-bit range. */
export function databaseInteger(value: number): number {
  assert(
    Number.isSafeInteger(value) && value <= 2_147_483_647 && value >= -2_147_483_648,
    'The amount exceeds the supported database limit.',
  );
  return value;
}

export function cashInput(value: string): number {
  return databaseInteger(money(value));
}

export function requireOwnImage(value: string | undefined, actor: AuthUser): void {
  if (value === undefined) return;
  imageInput.parse(value);
  assert(
    value.startsWith(`/api/uploads/${actor.stationId}--${actor.id}--`),
    'Attach an image you uploaded to this station.',
    403,
  );
  assert(
    existsSync(path.join(serverRoot, 'uploads', path.basename(value))),
    'The uploaded image does not exist. Upload it again before attaching it.',
    400,
  );
}

export function stringList(value: string): string[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    assert(false, 'The stored checklist is invalid. Ask a manager to correct it.', 409);
  }
  const result = checklistInput.safeParse(parsed);
  assert(result.success, 'The stored checklist is invalid. Ask a manager to correct it.', 409);
  return result.data;
}
