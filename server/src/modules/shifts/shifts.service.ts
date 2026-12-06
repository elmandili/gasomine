import { z } from 'zod';
import { prisma, transaction, type Db } from '../../db.js';
import type { AuthUser } from '../../types.js';
import { audit, notify, notifyManagers } from '../../utils/audit.js';
import { assert } from '../../utils/errors.js';
import { decimalInput, reason, text } from '../../utils/validation.js';
import { attendanceInclude, finishAttendance } from '../attendance/attendance.service.js';
import { generateRecurringTasksForShift } from '../tasks/tasks.service.js';
import {
  activeEmployees,
  actorEmployee,
  cashInput,
  databaseInteger,
  employeeIdsInput,
  employeeInclude,
  employeeForActor,
  orderedDates,
  protectOwner,
  requireAssignment,
  requireManager,
  safeInteger,
  shiftForActor,
  shiftInclude,
  utcDate,
} from './operations.shared.js';

const shiftFields = {
  name: z.string().trim().min(1).max(200),
  startsAt: utcDate,
  endsAt: utcDate,
  employeeIds: employeeIdsInput,
  notes: text.optional(),
};
export const createShiftInput = z.strictObject(shiftFields);
export const updateShiftInput = z
  .strictObject({
    name: shiftFields.name.optional(),
    startsAt: utcDate.optional(),
    endsAt: utcDate.optional(),
    employeeIds: employeeIdsInput.optional(),
    notes: text.optional(),
  })
  .refine((value) => Object.keys(value).length > 0, 'Provide at least one change.');
export const cancelShiftInput = z.strictObject({ reason });
export const openShiftInput = z.strictObject({ openingCash: decimalInput });
export const closeShiftInput = z.strictObject({
  actualCash: decimalInput,
  explanation: reason.optional(),
  confirm: z.literal(true),
});
export const withdrawalInput = z.strictObject({ amount: decimalInput, reason });
export const explanationInput = z.strictObject({ reason });

async function findShift(db: Db, actor: AuthUser, shiftId: string) {
  const shift = await db.shift.findFirst({
    where: { id: shiftId, stationId: actor.stationId },
    include: shiftInclude,
  });
  assert(shift, 'Shift not found.', 404);
  if (actor.role === 'EMPLOYEE') requireAssignment(shift, actor.employeeId ?? '');
  return shift;
}

export async function listShifts(actor: AuthUser) {
  const shifts = await prisma.shift.findMany({
    where: {
      stationId: actor.stationId,
      ...(actor.role === 'EMPLOYEE'
        ? { assignments: { some: { employeeId: actor.employeeId ?? '' } } }
        : {}),
    },
    include: shiftInclude,
    orderBy: { startsAt: 'desc' },
  });
  return shifts.map((shift) => shiftForActor(shift, actor));
}

async function validateSchedule(
  tx: Db,
  stationId: string,
  employeeIds: string[],
  startsAt: Date,
  endsAt: Date,
  exceptShiftId?: string,
) {
  orderedDates(startsAt, endsAt);
  assert(endsAt > new Date(), 'A scheduled shift must end in the future.');
  const employees = await activeEmployees(tx, stationId, employeeIds);
  const overlap = await tx.shift.findFirst({
    where: {
      stationId,
      ...(exceptShiftId ? { id: { not: exceptShiftId } } : {}),
      status: { in: ['SCHEDULED', 'ACTIVE', 'HANDOVER_PENDING'] },
      startsAt: { lt: endsAt },
      endsAt: { gt: startsAt },
      assignments: { some: { employeeId: { in: employeeIds } } },
    },
    select: { name: true },
  });
  assert(
    !overlap,
    `An assigned employee already has an overlapping shift${overlap ? ` (${overlap.name})` : ''}.`,
    409,
  );
  const absence = await tx.attendanceRequest.findFirst({
    where: {
      employeeId: { in: employeeIds },
      type: 'ABSENCE',
      status: 'APPROVED',
      startsAt: { lt: endsAt },
      endsAt: { gt: startsAt },
      employee: { stationId },
    },
    select: { id: true },
  });
  assert(!absence, 'An assigned employee has an approved absence during this shift.', 409);
  return employees;
}

export async function createShift(actor: AuthUser, input: z.infer<typeof createShiftInput>) {
  requireManager(actor);
  return transaction(async (tx) => {
    const startsAt = new Date(input.startsAt);
    const endsAt = new Date(input.endsAt);
    const employees = await validateSchedule(
      tx,
      actor.stationId,
      input.employeeIds,
      startsAt,
      endsAt,
    );
    const shift = await tx.shift.create({
      data: {
        stationId: actor.stationId,
        name: input.name,
        startsAt,
        endsAt,
        notes: input.notes,
        assignments: { create: input.employeeIds.map((employeeId) => ({ employeeId })) },
      },
      include: shiftInclude,
    });
    await audit(tx, actor, 'SHIFT_CREATE', 'Shift', shift.id, undefined, shift);
    for (const employee of employees)
      await notify(
        tx,
        employee.userId,
        'Shift assigned',
        `You are assigned to ${shift.name}.`,
        '/shifts',
      );
    return shiftForActor(shift, actor);
  });
}

export async function updateShift(
  actor: AuthUser,
  shiftId: string,
  input: z.infer<typeof updateShiftInput>,
) {
  requireManager(actor);
  return transaction(async (tx) => {
    const before = await findShift(tx, actor, shiftId);
    assert(before.status === 'SCHEDULED', 'Only scheduled shifts can be edited.', 409);
    const startsAt = input.startsAt ? new Date(input.startsAt) : before.startsAt;
    const endsAt = input.endsAt ? new Date(input.endsAt) : before.endsAt;
    const employeeIds =
      input.employeeIds ?? before.assignments.map((assignment) => assignment.employeeId);
    const employees = await validateSchedule(
      tx,
      actor.stationId,
      employeeIds,
      startsAt,
      endsAt,
      shiftId,
    );
    if (input.employeeIds) {
      const removed = before.assignments.filter(
        (assignment) => !employeeIds.includes(assignment.employeeId),
      );
      if (removed.length) {
        const task = await tx.task.findFirst({
          where: {
            shiftId,
            status: { not: 'CANCELLED' },
            assignments: {
              some: { employeeId: { in: removed.map((assignment) => assignment.employeeId) } },
            },
          },
          select: { id: true },
        });
        assert(
          !task,
          'Reassign or cancel linked task assignments before removing employees from this shift.',
          409,
        );
        await tx.shiftAssignment.deleteMany({
          where: { id: { in: removed.map((assignment) => assignment.id) } },
        });
        for (const assignment of removed)
          await notify(
            tx,
            assignment.employee.userId,
            'Shift assignment removed',
            before.name,
            '/shifts',
          );
      }
      for (const employeeId of employeeIds.filter(
        (value) => !before.assignments.some((assignment) => assignment.employeeId === value),
      )) {
        await tx.shiftAssignment.create({ data: { shiftId, employeeId } });
      }
    }
    const after = await tx.shift.update({
      where: { id: shiftId },
      data: { name: input.name, startsAt, endsAt, notes: input.notes },
      include: shiftInclude,
    });
    await audit(tx, actor, 'SHIFT_UPDATE', 'Shift', shiftId, before, after);
    for (const employee of employees)
      await notify(
        tx,
        employee.userId,
        'Shift updated',
        `${after.name} has been updated.`,
        '/shifts',
      );
    return shiftForActor(after, actor);
  });
}

export async function cancelShift(
  actor: AuthUser,
  shiftId: string,
  input: z.infer<typeof cancelShiftInput>,
) {
  requireManager(actor);
  return transaction(async (tx) => {
    const before = await findShift(tx, actor, shiftId);
    assert(before.status === 'SCHEDULED', 'Only scheduled shifts can be cancelled.', 409);
    const tasks = await tx.task.findMany({
      where: { shiftId, status: { notIn: ['COMPLETED', 'CANCELLED'] } },
      include: { assignments: true },
    });
    for (const task of tasks) {
      await tx.taskAssignment.updateMany({
        where: { taskId: task.id, status: { not: 'COMPLETED' } },
        data: { status: 'CANCELLED' },
      });
      const cancelled = await tx.task.update({
        where: { id: task.id },
        data: { status: 'CANCELLED' },
        include: { assignments: true },
      });
      await audit(
        tx,
        actor,
        'TASK_CANCEL_WITH_SHIFT',
        'Task',
        task.id,
        task,
        cancelled,
        input.reason,
      );
    }
    const after = await tx.shift.update({
      where: { id: shiftId },
      data: { status: 'CANCELLED' },
      include: shiftInclude,
    });
    await audit(tx, actor, 'SHIFT_CANCEL', 'Shift', shiftId, before, after, input.reason);
    for (const assignment of before.assignments)
      await notify(
        tx,
        assignment.employee.userId,
        'Shift cancelled',
        `${before.name}: ${input.reason}`,
        '/shifts',
      );
    return shiftForActor(after, actor);
  });
}

export async function openShift(
  actor: AuthUser,
  shiftId: string,
  input: z.infer<typeof openShiftInput>,
) {
  return transaction(async (tx) => {
    const employee = await actorEmployee(tx, actor);
    const before = await findShift(tx, actor, shiftId);
    requireAssignment(before, employee.id);
    assert(
      before.status === 'SCHEDULED',
      'Only a scheduled shift can be opened. Closed shifts cannot be reopened.',
      409,
    );
    const now = new Date();
    assert(
      now >= before.startsAt && now < before.endsAt,
      'Open this shift during its scheduled period.',
      409,
    );
    await activeEmployees(
      tx,
      actor.stationId,
      before.assignments.map((assignment) => assignment.employeeId),
    );
    const otherActive = await tx.shift.findFirst({
      where: {
        stationId: actor.stationId,
        id: { not: shiftId },
        status: { in: ['ACTIVE', 'HANDOVER_PENDING'] },
        assignments: {
          some: {
            employeeId: { in: before.assignments.map((assignment) => assignment.employeeId) },
          },
        },
      },
      select: { id: true },
    });
    assert(
      !otherActive,
      'An assigned employee still has another active shift. Close it first.',
      409,
    );
    const attendance = await tx.attendance.findFirst({
      where: {
        employeeId: employee.id,
        clockOut: null,
        OR: [{ shiftId: null }, { shiftId: { not: shiftId } }],
      },
      select: { id: true },
    });
    assert(!attendance, 'Clock out of your current attendance before opening another shift.', 409);
    const absence = await tx.attendanceRequest.findFirst({
      where: {
        employeeId: { in: before.assignments.map((assignment) => assignment.employeeId) },
        type: 'ABSENCE',
        status: 'APPROVED',
        startsAt: { lt: before.endsAt },
        endsAt: { gt: before.startsAt },
      },
      select: { id: true },
    });
    assert(
      !absence,
      'An assigned employee has an approved absence. Update the scheduled assignments before opening.',
      409,
    );
    const after = await tx.shift.update({
      where: { id: shiftId },
      data: {
        status: 'ACTIVE',
        responsibleEmployeeId: employee.id,
        openingCashMinor: cashInput(input.openingCash),
        openedAt: now,
      },
      include: shiftInclude,
    });
    await audit(tx, actor, 'SHIFT_OPEN', 'Shift', shiftId, before, after);
    await generateRecurringTasksForShift(tx, actor, shiftId, now);
    for (const assignment of after.assignments)
      await notify(
        tx,
        assignment.employee.userId,
        'Shift opened',
        `${after.name} is now active.`,
        '/shifts',
      );
    return shiftForActor(after, actor);
  });
}

/**
 * Shared by API, close/withdrawal transactions and management reports.
 * Cash sales are GROSS. Revenue (salesMinor) is NET of all reversals.
 * A cash refund is charged only to its original shift, never another till.
 */
export async function shiftSummary(db: Db, shiftId: string, user: AuthUser) {
  const shift = await findShift(db, user, shiftId);
  const sales = await db.sale.findMany({
    where: { shiftId, shift: { stationId: user.stationId } },
    select: {
      totalMinor: true,
      paymentMethod: true,
      reversal: { select: { refundFromShiftId: true } },
    },
  });
  const expenses = await db.expense.findMany({
    where: {
      stationId: user.stationId,
      shiftId,
      paidFromTill: true,
      paymentMethod: 'CASH',
      status: 'APPROVED',
    },
    select: { amountMinor: true },
  });
  const withdrawals = await db.cashMovement.findMany({
    where: { shiftId, shift: { stationId: user.stationId } },
    select: { amountMinor: true },
  });
  const pendingExpenseWhere = {
    stationId: user.stationId,
    shiftId,
    paidFromTill: true,
    status: 'PENDING',
  } as const;
  const pendingExpenseCount = await db.expense.count({ where: pendingExpenseWhere });
  const pendingExpenses = await db.expense.findMany({
    where: {
      ...pendingExpenseWhere,
      ...(user.role === 'EMPLOYEE' ? { employeeId: user.employeeId ?? '' } : {}),
    },
    include: { employee: { include: employeeInclude }, approval: true },
    orderBy: { spentAt: 'asc' },
  });
  let grossCash = 0n;
  let cashRefunds = 0n;
  let netSales = 0n;
  let card = 0n;
  let credit = 0n;
  let other = 0n;
  for (const sale of sales) {
    assert(
      Number.isSafeInteger(sale.totalMinor) && sale.totalMinor >= 0,
      'The shift contains an invalid sale amount.',
      409,
    );
    const amount = BigInt(sale.totalMinor);
    if (sale.paymentMethod === 'CASH') {
      grossCash += amount;
      if (sale.reversal) {
        assert(
          sale.reversal.refundFromShiftId === shiftId,
          'A cash reversal is not attributed to its original shift. Resolve the refund before reconciliation.',
          409,
        );
        cashRefunds += amount;
      }
    }
    if (sale.reversal) continue;
    netSales += amount;
    if (sale.paymentMethod === 'CARD') card += amount;
    else if (sale.paymentMethod === 'CREDIT') credit += amount;
    else if (sale.paymentMethod === 'OTHER') other += amount;
  }
  const cashExpenses = expenses.reduce((total, expense) => total + BigInt(expense.amountMinor), 0n);
  const cashWithdrawals = withdrawals.reduce(
    (total, movement) => total + BigInt(movement.amountMinor),
    0n,
  );
  const expected =
    BigInt(shift.openingCashMinor) + grossCash - cashRefunds - cashExpenses - cashWithdrawals;
  return {
    shift: shiftForActor(shift, user),
    salesMinor: safeInteger(netSales),
    cashSalesMinor: safeInteger(grossCash),
    cardSalesMinor: safeInteger(card),
    creditSalesMinor: safeInteger(credit),
    otherSalesMinor: safeInteger(other),
    cashRefundsMinor: safeInteger(cashRefunds),
    cashExpensesMinor: safeInteger(cashExpenses),
    cashWithdrawalsMinor: safeInteger(cashWithdrawals),
    expectedCashMinor: safeInteger(expected),
    pendingExpenseCount,
    pendingExpenses: pendingExpenses.map((expense) => ({
      ...expense,
      employee: employeeForActor(expense.employee, user),
    })),
  };
}

export async function getShiftSummary(actor: AuthUser, shiftId: string) {
  // Use one read snapshot rather than combining a stale shift with newer financial rows.
  return prisma.$transaction((tx) => shiftSummary(tx, shiftId, actor));
}

export async function closeShift(
  actor: AuthUser,
  shiftId: string,
  input: z.infer<typeof closeShiftInput>,
) {
  return transaction(async (tx) => {
    const employee = await actorEmployee(tx, actor);
    const before = await findShift(tx, actor, shiftId);
    requireAssignment(before, employee.id);
    assert(
      before.status === 'ACTIVE' || before.status === 'HANDOVER_PENDING',
      'Only an active shift can be closed. Completed shifts cannot be reopened.',
      409,
    );
    assert(
      actor.role !== 'EMPLOYEE' || before.responsibleEmployeeId === employee.id,
      'Only the responsible employee or an assigned manager can close this shift.',
      403,
    );
    if (before.responsibleEmployee) protectOwner(actor, before.responsibleEmployee);
    assert(input.confirm === true, 'Explicit confirmation is required to close the shift.');
    const summary = await shiftSummary(tx, shiftId, actor);
    assert(
      summary.pendingExpenseCount === 0,
      'Review every pending expense paid from this till before closing the shift.',
      409,
    );
    const handovers = await tx.handover.findMany({
      where: { shiftId },
      include: { confirmations: true },
    });
    assert(
      !handovers.some((handover) => handover.status === 'PENDING'),
      'The incoming employee must accept or reject the pending handover before this shift can close.',
      409,
    );
    assert(
      before.status !== 'HANDOVER_PENDING' ||
        handovers.some((handover) => handover.status === 'ACCEPTED'),
      'This shift is awaiting an accepted handover.',
      409,
    );
    const actualCashMinor = cashInput(input.actualCash);
    const expectedCashMinor = databaseInteger(summary.expectedCashMinor);
    assert(
      expectedCashMinor >= 0,
      'The expected till cash is negative. Resolve the cash records before closing.',
      409,
    );
    const discrepancyMinor = databaseInteger(
      safeInteger(BigInt(actualCashMinor) - BigInt(expectedCashMinor)),
    );
    assert(
      discrepancyMinor === 0 || (input.explanation?.trim().length ?? 0) >= 3,
      'Explain the cash discrepancy before closing the shift.',
    );
    const accepted = handovers.filter((handover) => handover.status === 'ACCEPTED');
    for (const handover of accepted) {
      const incoming = handover.confirmations.find(
        (confirmation) =>
          confirmation.employeeId === handover.incomingEmployeeId && confirmation.accepted,
      );
      assert(
        incoming &&
          incoming.cashMinor === handover.cashMinor &&
          incoming.cashMinor === actualCashMinor,
        'The closing count must match the immutable accepted handover cash count.',
        409,
      );
    }
    const now = new Date();
    const station = await tx.station.findUniqueOrThrow({ where: { id: actor.stationId } });
    const attendances = await tx.attendance.findMany({
      where: { shiftId, clockOut: null },
      include: attendanceInclude,
    });
    for (const attendance of attendances) {
      protectOwner(actor, attendance.employee);
      await finishAttendance(tx, actor, attendance, now, station, true);
    }
    for (const handover of accepted) {
      const completed = await tx.handover.update({
        where: { id: handover.id },
        data: { status: 'COMPLETED' },
      });
      await audit(
        tx,
        actor,
        'HANDOVER_COMPLETE',
        'Handover',
        handover.id,
        handover,
        completed,
        'Original shift closed.',
      );
    }
    const after = await tx.shift.update({
      where: { id: shiftId },
      data: {
        status: 'COMPLETED',
        closedAt: now,
        actualCashMinor,
        expectedCashMinor,
        discrepancyMinor,
        discrepancyExplanation: input.explanation ?? null,
      },
      include: shiftInclude,
    });
    await audit(tx, actor, 'SHIFT_CLOSE', 'Shift', shiftId, before, after, input.explanation);
    if (discrepancyMinor !== 0)
      await notifyManagers(
        tx,
        actor.stationId,
        Math.abs(discrepancyMinor) >= station.cashDiscrepancyThresholdMinor
          ? 'Cash discrepancy requires attention'
          : 'Cash discrepancy recorded',
        `${before.name} closed with a discrepancy of ${discrepancyMinor} minor currency units. ${input.explanation ?? ''}`,
        '/shifts',
      );
    for (const assignment of before.assignments)
      await notify(
        tx,
        assignment.employee.userId,
        'Shift completed',
        `${before.name} has closed. Its cash snapshot is locked; attendance corrections require management review.`,
        '/shifts',
      );
    return shiftForActor(after, actor);
  });
}

export async function cashWithdrawal(
  actor: AuthUser,
  shiftId: string,
  input: z.infer<typeof withdrawalInput>,
) {
  requireManager(actor);
  return transaction(async (tx) => {
    const before = await findShift(tx, actor, shiftId);
    assert(
      before.status === 'ACTIVE',
      'Withdrawals require an active shift without a pending handover.',
      409,
    );
    const amountMinor = cashInput(input.amount);
    assert(amountMinor > 0, 'Withdrawal amount must be positive.');
    const summary = await shiftSummary(tx, shiftId, actor);
    // Pending till claims reserve cash too; withdrawing it would make approval impossible.
    const pendingMinor = summary.pendingExpenses.reduce(
      (total, expense) => total + BigInt(expense.amountMinor),
      0n,
    );
    assert(
      BigInt(amountMinor) <= BigInt(summary.expectedCashMinor) - pendingMinor,
      'The withdrawal exceeds available till cash after pending expenses.',
      409,
    );
    const movement = await tx.cashMovement.create({
      data: { shiftId, amountMinor, reason: input.reason, recordedById: actor.id },
    });
    await audit(
      tx,
      actor,
      'SHIFT_CASH_WITHDRAWAL',
      'CashMovement',
      movement.id,
      undefined,
      movement,
      input.reason,
    );
    if (before.responsibleEmployee)
      await notify(
        tx,
        before.responsibleEmployee.userId,
        'Till cash withdrawn',
        `${input.amount}: ${input.reason}`,
        '/shifts',
      );
    return movement;
  });
}

export async function explainDiscrepancy(
  actor: AuthUser,
  shiftId: string,
  input: z.infer<typeof explanationInput>,
) {
  requireManager(actor);
  return transaction(async (tx) => {
    const before = await findShift(tx, actor, shiftId);
    assert(
      before.status === 'COMPLETED' &&
        before.discrepancyMinor !== null &&
        before.discrepancyMinor !== 0,
      'This completed shift has no recorded discrepancy to explain.',
      409,
    );
    // Deliberate API exception: only explanation text can change, never the closed financial snapshot.
    const after = await tx.shift.update({
      where: { id: shiftId },
      data: { discrepancyExplanation: input.reason },
      include: shiftInclude,
    });
    await audit(
      tx,
      actor,
      'SHIFT_DISCREPANCY_EXPLANATION',
      'Shift',
      shiftId,
      before,
      after,
      input.reason,
    );
    return shiftForActor(after, actor);
  });
}
