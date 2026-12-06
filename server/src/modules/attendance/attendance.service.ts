import type { Attendance, Break, Shift } from '@prisma/client';
import { z } from 'zod';
import { prisma, transaction, type Db } from '../../db.js';
import type { AuthUser } from '../../types.js';
import { audit, notify, notifyManagers } from '../../utils/audit.js';
import { assert } from '../../utils/errors.js';
import { id, reason, text } from '../../utils/validation.js';
import {
  actorEmployee,
  employeeInclude,
  orderedDates,
  protectOwner,
  requireAssignment,
  requireManager,
  utcDate,
} from '../shifts/operations.shared.js';
import { recomputeDailyOvertime, type AttendanceDaySettings } from './attendance.overtime.js';

export const clockInInput = z.strictObject({ shiftId: id.optional() });
export const correctionInput = z.strictObject({
  clockIn: utcDate,
  clockOut: utcDate.optional(),
  reason,
});
export const attendanceRequestInput = z.strictObject({
  type: z.enum(['ABSENCE', 'CORRECTION']),
  startsAt: utcDate,
  endsAt: utcDate,
  reason,
});
export const requestReviewInput = z.strictObject({
  status: z.enum(['APPROVED', 'REJECTED']),
  reviewNote: text.optional(),
});
export const emptyAttendanceInput = z.strictObject({});

export const attendanceInclude = {
  employee: { include: employeeInclude },
  shift: true,
  breaks: { orderBy: { startsAt: 'asc' as const } },
} as const;

type AttendanceWithBreaks = Attendance & { breaks: Break[]; shift: Shift | null };

export function attendanceTotals(
  clockIn: Date,
  clockOut: Date,
  breaks: { startsAt: Date; endsAt: Date | null }[],
) {
  assert(clockOut >= clockIn, 'Clock-out cannot be before clock-in.');
  let breakMs = 0;
  let previousEnd = clockIn.getTime();
  for (const pause of [...breaks].sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime())) {
    assert(pause.endsAt, 'End the active break before correcting this attendance.', 409);
    assert(
      pause.startsAt >= clockIn && pause.endsAt <= clockOut && pause.endsAt >= pause.startsAt,
      'Breaks must remain inside the attendance period.',
    );
    assert(pause.startsAt.getTime() >= previousEnd, 'Attendance breaks cannot overlap.');
    breakMs += pause.endsAt.getTime() - pause.startsAt.getTime();
    previousEnd = pause.endsAt.getTime();
  }
  const workMinutes = Math.floor((clockOut.getTime() - clockIn.getTime() - breakMs) / 60_000);
  const breakMinutes = Math.floor(breakMs / 60_000);
  return {
    workMinutes,
    breakMinutes,
  };
}

export async function listAttendance(actor: AuthUser) {
  return prisma.attendance.findMany({
    where: {
      employee: { stationId: actor.stationId },
      ...(actor.role === 'EMPLOYEE' ? { employeeId: actor.employeeId ?? '' } : {}),
    },
    include: attendanceInclude,
    orderBy: { clockIn: 'desc' },
  });
}

async function ownOpenAttendance(tx: Db, actor: AuthUser) {
  const employee = await actorEmployee(tx, actor);
  const attendance = await tx.attendance.findFirst({
    where: { employeeId: employee.id, clockOut: null },
    include: attendanceInclude,
  });
  assert(attendance, 'You are not clocked in.', 409);
  // Leaving work must never depend on a handover or a legacy cash-shift status.
  return attendance;
}

export async function clockIn(actor: AuthUser, input: z.infer<typeof clockInInput>) {
  return transaction(async (tx) => {
    const employee = await actorEmployee(tx, actor);
    const existing = await tx.attendance.findFirst({
      where: { employeeId: employee.id, clockOut: null },
      select: { id: true },
    });
    assert(!existing, 'You are already clocked in.', 409);
    const station = await tx.station.findUniqueOrThrow({ where: { id: actor.stationId } });
    const now = new Date();
    const shift = input.shiftId
      ? await tx.shift.findFirst({
          where: { id: input.shiftId, stationId: actor.stationId },
          include: { assignments: true },
        })
      : null;
    if (input.shiftId) {
      assert(shift, 'Shift not found.', 404);
      assert(shift.status === 'ACTIVE', 'Clock-in requires an active shift.', 409);
      requireAssignment(shift, employee.id);
    }
    const overlap = await tx.attendance.findFirst({
      where: { employeeId: employee.id, clockOut: { gt: now } },
      select: { id: true },
    });
    assert(
      !overlap,
      'Another attendance session overlaps the current time. Ask a manager to correct its timestamps.',
      409,
    );
    const isLate =
      !!shift && now.getTime() > shift.startsAt.getTime() + station.lateGraceMinutes * 60_000;
    const attendance = await tx.attendance.create({
      data: { employeeId: employee.id, shiftId: shift?.id, clockIn: now, isLate },
      include: attendanceInclude,
    });
    await audit(
      tx,
      actor,
      'ATTENDANCE_CLOCK_IN',
      'Attendance',
      attendance.id,
      undefined,
      attendance,
    );
    if (isLate)
      await notifyManagers(
        tx,
        actor.stationId,
        'Late clock-in',
        `${employee.user.fullName} clocked in late for ${shift!.name}.`,
        '/attendance',
      );
    return attendance;
  });
}

/** Also used by shift closing: end breaks and attendance together, with individual audit records. */
export async function finishAttendance(
  tx: Db,
  actor: AuthUser,
  attendance: AttendanceWithBreaks,
  at: Date,
  station: AttendanceDaySettings,
  closingShift = false,
) {
  assert(!attendance.clockOut, 'This attendance is already clocked out.', 409);
  const breaks = [];
  for (const pause of attendance.breaks) {
    if (pause.endsAt) {
      breaks.push(pause);
      continue;
    }
    assert(at >= pause.startsAt, 'The active break starts after the requested clock-out.');
    const ended = await tx.break.update({ where: { id: pause.id }, data: { endsAt: at } });
    breaks.push(ended);
    await audit(
      tx,
      actor,
      'ATTENDANCE_BREAK_END',
      'Break',
      ended.id,
      pause,
      ended,
      closingShift
        ? 'Shift closed; active break ended automatically.'
        : 'Clock-out ended the active break.',
    );
  }
  const totals = attendanceTotals(attendance.clockIn, at, breaks);
  await tx.attendance.update({
    where: { id: attendance.id },
    data: { clockOut: at, ...totals },
  });
  await recomputeDailyOvertime(
    tx,
    actor,
    attendance.employeeId,
    [attendance.clockIn],
    station,
    closingShift ? `Shift ${attendance.shiftId} closed.` : 'Attendance clocked out.',
  );
  const updated = await tx.attendance.findUniqueOrThrow({
    where: { id: attendance.id },
    include: attendanceInclude,
  });
  await audit(
    tx,
    actor,
    'ATTENDANCE_CLOCK_OUT',
    'Attendance',
    attendance.id,
    attendance,
    updated,
    closingShift ? 'Attendance ended when its shift closed.' : undefined,
  );
  return updated;
}

export async function clockOut(actor: AuthUser) {
  return transaction(async (tx) => {
    const attendance = await ownOpenAttendance(tx, actor);
    const station = await tx.station.findUniqueOrThrow({ where: { id: actor.stationId } });
    return finishAttendance(tx, actor, attendance, new Date(), station);
  });
}

export async function startBreak(actor: AuthUser) {
  return transaction(async (tx) => {
    const attendance = await ownOpenAttendance(tx, actor);
    assert(
      !attendance.breaks.some((pause) => !pause.endsAt),
      'A break is already in progress.',
      409,
    );
    const pause = await tx.break.create({
      data: { attendanceId: attendance.id, startsAt: new Date() },
    });
    await audit(tx, actor, 'ATTENDANCE_BREAK_START', 'Break', pause.id, undefined, pause);
    return tx.attendance.findUniqueOrThrow({
      where: { id: attendance.id },
      include: attendanceInclude,
    });
  });
}

export async function endBreak(actor: AuthUser) {
  return transaction(async (tx) => {
    const attendance = await ownOpenAttendance(tx, actor);
    const active = attendance.breaks.filter((pause) => !pause.endsAt);
    assert(
      active.length === 1,
      active.length
        ? 'Attendance has multiple active breaks. Ask a manager to review it.'
        : 'There is no active break.',
      409,
    );
    const pause = await tx.break.update({
      where: { id: active[0].id },
      data: { endsAt: new Date() },
    });
    await audit(tx, actor, 'ATTENDANCE_BREAK_END', 'Break', pause.id, active[0], pause);
    return tx.attendance.findUniqueOrThrow({
      where: { id: attendance.id },
      include: attendanceInclude,
    });
  });
}

export async function correctAttendance(
  actor: AuthUser,
  attendanceId: string,
  input: z.infer<typeof correctionInput>,
) {
  requireManager(actor);
  const correctionReason = reason.parse(input.reason);
  return transaction(async (tx) => {
    const before = await tx.attendance.findFirst({
      where: { id: attendanceId, employee: { stationId: actor.stationId } },
      include: attendanceInclude,
    });
    assert(before, 'Attendance not found.', 404);
    protectOwner(actor, before.employee);
    // Attendance is personnel history, not the locked shift cash snapshot. An
    // authorized, reasoned correction remains possible after financial closing.
    const clockIn = new Date(input.clockIn);
    const clockOut = input.clockOut ? new Date(input.clockOut) : before.clockOut;
    const now = new Date();
    assert(
      clockIn <= now && (!clockOut || clockOut <= now),
      'Attendance timestamps cannot be in the future.',
    );
    if (clockOut) orderedDates(clockIn, clockOut);
    assert(
      before.breaks.every((pause) => pause.startsAt >= clockIn),
      'Clock-in must be before all recorded breaks.',
    );
    const overlap = await tx.attendance.findFirst({
      where: {
        id: { not: before.id },
        employeeId: before.employeeId,
        clockIn: { lt: clockOut ?? now },
        OR: [{ clockOut: null }, { clockOut: { gt: clockIn } }],
      },
      select: { id: true },
    });
    assert(!overlap, 'The corrected times overlap another attendance record.', 409);
    const station = await tx.station.findUniqueOrThrow({ where: { id: actor.stationId } });
    const totals = clockOut ? attendanceTotals(clockIn, clockOut, before.breaks) : {};
    const isLate =
      !!before.shift &&
      clockIn.getTime() > before.shift.startsAt.getTime() + station.lateGraceMinutes * 60_000;
    await tx.attendance.update({
      where: { id: before.id },
      data: { clockIn, clockOut, isLate, ...totals, correctionReason },
    });
    await recomputeDailyOvertime(
      tx,
      actor,
      before.employeeId,
      [before.clockIn, clockIn],
      station,
      `Attendance ${before.id} corrected: ${correctionReason}`,
    );
    const after = await tx.attendance.findUniqueOrThrow({
      where: { id: before.id },
      include: attendanceInclude,
    });
    await audit(
      tx,
      actor,
      'ATTENDANCE_CORRECT',
      'Attendance',
      after.id,
      before,
      after,
      correctionReason,
    );
    await notify(
      tx,
      before.employee.userId,
      'Attendance corrected',
      `Your attendance was corrected: ${correctionReason}`,
      '/attendance',
    );
    return after;
  });
}

export async function listAttendanceRequests(actor: AuthUser) {
  return prisma.attendanceRequest.findMany({
    where: {
      employee: { stationId: actor.stationId },
      ...(actor.role === 'EMPLOYEE' ? { employeeId: actor.employeeId ?? '' } : {}),
    },
    include: { employee: { include: employeeInclude } },
    orderBy: { createdAt: 'desc' },
  });
}

export async function createAttendanceRequest(
  actor: AuthUser,
  input: z.infer<typeof attendanceRequestInput>,
) {
  return transaction(async (tx) => {
    const employee = await actorEmployee(tx, actor);
    const startsAt = new Date(input.startsAt);
    const endsAt = new Date(input.endsAt);
    orderedDates(startsAt, endsAt);
    if (input.type === 'CORRECTION')
      assert(endsAt <= new Date(), 'A correction request cannot describe future attendance.');
    const duplicate = await tx.attendanceRequest.findFirst({
      where: {
        employeeId: employee.id,
        type: input.type,
        status: { in: ['PENDING', 'APPROVED'] },
        startsAt: { lt: endsAt },
        endsAt: { gt: startsAt },
      },
      select: { id: true },
    });
    assert(!duplicate, 'An overlapping pending or approved request already exists.', 409);
    const request = await tx.attendanceRequest.create({
      data: { employeeId: employee.id, type: input.type, startsAt, endsAt, reason: input.reason },
      include: { employee: { include: employeeInclude } },
    });
    await audit(
      tx,
      actor,
      'ATTENDANCE_REQUEST_CREATE',
      'AttendanceRequest',
      request.id,
      undefined,
      request,
    );
    await notifyManagers(
      tx,
      actor.stationId,
      'Attendance request',
      `${employee.user.fullName} submitted an ${input.type.toLowerCase()} request.`,
      '/attendance',
    );
    return request;
  });
}

export async function reviewAttendanceRequest(
  actor: AuthUser,
  requestId: string,
  input: z.infer<typeof requestReviewInput>,
) {
  requireManager(actor);
  return transaction(async (tx) => {
    const before = await tx.attendanceRequest.findFirst({
      where: { id: requestId, employee: { stationId: actor.stationId } },
      include: { employee: { include: employeeInclude } },
    });
    assert(before, 'Attendance request not found.', 404);
    protectOwner(actor, before.employee);
    assert(
      before.employee.userId !== actor.id,
      'You cannot review your own attendance request.',
      403,
    );
    assert(before.status === 'PENDING', 'This request has already been reviewed.', 409);
    if (input.status === 'APPROVED' && before.type === 'ABSENCE') {
      const assignedShift = await tx.shift.findFirst({
        where: {
          stationId: actor.stationId,
          status: { in: ['SCHEDULED', 'ACTIVE', 'HANDOVER_PENDING'] },
          startsAt: { lt: before.endsAt },
          endsAt: { gt: before.startsAt },
          assignments: { some: { employeeId: before.employeeId } },
        },
        select: { id: true },
      });
      assert(
        !assignedShift,
        'Reassign the employee’s overlapping shifts before approving this absence.',
        409,
      );
    }
    const after = await tx.attendanceRequest.update({
      where: { id: before.id },
      data: { status: input.status, reviewNote: input.reviewNote, reviewedById: actor.id },
      include: { employee: { include: employeeInclude } },
    });
    // Approval records a decision; it does not silently rewrite any clock-in/out record.
    await audit(
      tx,
      actor,
      'ATTENDANCE_REQUEST_REVIEW',
      'AttendanceRequest',
      after.id,
      before,
      after,
      input.reviewNote,
    );
    await notify(
      tx,
      before.employee.userId,
      'Attendance request reviewed',
      `Your ${before.type.toLowerCase()} request was ${input.status.toLowerCase()}.${input.reviewNote ? ` ${input.reviewNote}` : ''}`,
      '/attendance',
    );
    return after;
  });
}
