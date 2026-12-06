import type { Prisma } from '@prisma/client';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { serverRoot, type Db } from '../../db.js';
import type { AuthUser } from '../../types.js';
import { assert } from '../../utils/errors.js';
import { dateRange } from '../../utils/time.js';

// Operational records need identity, not contact details or private personnel fields.
// Keep these projections independent of responsePrivacy so direct service callers are safe too.
export const safeUserSelect = {
  id: true,
  fullName: true,
  role: true,
  isActive: true,
} satisfies Prisma.UserSelect;
export const safeEmployeeSelect = {
  id: true,
  userId: true,
  employeeCode: true,
  position: true,
  user: { select: safeUserSelect },
} satisfies Prisma.EmployeeSelect;

/** Scope sales directly: a sale no longer needs a shift to belong to a station. */
export function stationSaleScope(stationId: string) {
  return {
    employee: { stationId },
    fuelType: { stationId },
    tank: { stationId },
  } satisfies Prisma.SaleWhereInput;
}

const filterDatePattern =
  /^\d{4}-\d{2}-\d{2}(?:T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,3})?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d))?$/;
export const dateFilter = z
  .string()
  .trim()
  .max(64)
  .refine((value) => {
    if (!filterDatePattern.test(value) || Number.isNaN(Date.parse(value))) return false;
    const day = value.slice(0, 10);
    // Date.parse normalizes some impossible calendar dates; reject them instead.
    const midnight = new Date(`${day}T00:00:00.000Z`);
    return !Number.isNaN(midnight.getTime()) && midnight.toISOString().slice(0, 10) === day;
  }, 'Use a valid YYYY-MM-DD date or an ISO timestamp with a timezone.');

export async function stationDateRange(db: Db, stationId: string, from?: string, to?: string) {
  const start = from === undefined ? undefined : dateFilter.parse(from);
  const end = to === undefined ? undefined : dateFilter.parse(to);
  const station = await db.station.findUnique({
    where: { id: stationId },
    select: { timezone: true },
  });
  assert(station, 'Station not found.', 404);
  return dateRange(start, end, station.timezone);
}

export function storedInteger(value: number, label: string): number {
  assert(
    Number.isSafeInteger(value) && Math.abs(value) <= 2_147_483_647,
    `${label} exceeds the supported database limit.`,
  );
  return value;
}

export function pastTimestamp(value: string | undefined, now = new Date()): Date {
  const date = value === undefined ? now : new Date(value);
  assert(!Number.isNaN(date.getTime()), 'Enter a valid timestamp.');
  assert(date <= now, 'The timestamp cannot be in the future.');
  return date;
}

export async function actorEmployee(tx: Db, actor: AuthUser) {
  assert(actor.employeeId, 'An employee profile is required for this action.', 403);
  const employee = await tx.employee.findFirst({
    where: {
      id: actor.employeeId,
      stationId: actor.stationId,
      userId: actor.id,
      user: { isActive: true },
    },
  });
  assert(employee, 'An active employee profile is required for this action.', 403);
  return employee;
}

export async function activeAssignedShift(tx: Db, actor: AuthUser, shiftId: string, at: Date) {
  assert(actor.employeeId, 'An employee profile is required for this action.', 403);
  const shift = await tx.shift.findFirst({
    where: { id: shiftId, stationId: actor.stationId },
    include: { assignments: { where: { employeeId: actor.employeeId }, select: { id: true } } },
  });
  assert(shift, 'Shift not found.', 404);
  assert(shift.assignments.length > 0, 'You are not assigned to this shift.', 403);
  assert(
    shift.status === 'ACTIVE' && shift.openedAt && !shift.closedAt,
    'This operation requires an active, open shift.',
    409,
  );
  assert(
    at >= shift.openedAt && at >= shift.startsAt && at <= shift.endsAt,
    'The timestamp must be within the assigned shift and after it was opened.',
  );
  return shift;
}

export const internalImagePattern =
  /^\/api\/uploads\/[A-Za-z0-9][A-Za-z0-9_-]{0,127}\.(?:jpg|jpeg|png|webp)$/;

export function validInternalImage(imagePath: string | undefined, actor?: AuthUser) {
  assert(
    imagePath === undefined || internalImagePattern.test(imagePath),
    'Select an image from the secure upload service.',
  );
  if (imagePath !== undefined && actor)
    assert(
      imagePath.startsWith(`/api/uploads/${actor.stationId}--${actor.id}--`),
      'Attach an image that you uploaded to this station.',
      403,
    );
  if (imagePath !== undefined)
    assert(
      existsSync(path.join(serverRoot, 'uploads', path.basename(imagePath))),
      'The selected upload no longer exists. Upload the image again before attaching it.',
      400,
    );
}
