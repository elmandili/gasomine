import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import { prisma, transaction, type Db } from '../../db.js';
import type { AuthUser } from '../../types.js';
import { audit, notify, notifyManagers } from '../../utils/audit.js';
import { assert } from '../../utils/errors.js';
import { decimalInput, id, reason, text } from '../../utils/validation.js';
import {
  activeEmployees,
  actorEmployee,
  cashInput,
  employeeForActor,
  employeeInclude,
  publicEmployeeSelect,
  requireAssignment,
  requireManager,
} from '../shifts/operations.shared.js';

export const createHandoverInput = z.strictObject({
  shiftId: id,
  incomingEmployeeId: id,
  cash: decimalInput,
  notes: reason,
  pendingTasks: text.optional(),
  unresolvedIssues: text.optional(),
  equipmentProblems: text.optional(),
});
export const confirmHandoverInput = z.strictObject({
  accepted: z.boolean(),
  cash: decimalInput,
  notes: text.optional(),
});
export const retireHandoverInput = z.strictObject({ reason });

const handoverInclude = {
  shift: true,
  outgoingEmployee: { include: employeeInclude },
  incomingEmployee: { include: employeeInclude },
  confirmations: {
    include: { employee: { include: employeeInclude } },
    orderBy: { confirmedAt: 'asc' as const },
  },
} as const;

function handoverForActor(
  handover: Prisma.HandoverGetPayload<{ include: typeof handoverInclude }>,
  actor: AuthUser,
) {
  return {
    ...handover,
    outgoingEmployee: employeeForActor(handover.outgoingEmployee, actor),
    incomingEmployee: employeeForActor(handover.incomingEmployee, actor),
    confirmations: handover.confirmations.map((confirmation) => ({
      ...confirmation,
      employee: employeeForActor(confirmation.employee, actor),
    })),
  };
}

async function requireNotOnBreak(tx: Db, employeeId: string) {
  const pause = await tx.break.findFirst({
    where: { endsAt: null, attendance: { employeeId, clockOut: null } },
    select: { id: true },
  });
  assert(!pause, 'End your active break before confirming a cash handover.', 409);
}

/** Eligible staff belong to this shift or a successor starting within 12 hours of its end. */
export async function eligibleHandoverEmployees(db: Db, actor: AuthUser, shiftId: string) {
  const outgoing = await db.shift.findFirst({ where: { id: shiftId, stationId: actor.stationId } });
  assert(outgoing, 'Shift not found.', 404);
  assert(
    outgoing.status === 'ACTIVE' || outgoing.status === 'HANDOVER_PENDING',
    'Handover eligibility requires an open shift.',
    409,
  );
  assert(
    actor.role !== 'EMPLOYEE' || actor.employeeId === outgoing.responsibleEmployeeId,
    'Only the responsible employee may choose the incoming handover employee.',
    403,
  );
  const shifts = await db.shift.findMany({
    where: {
      stationId: actor.stationId,
      OR: [
        { id: shiftId },
        {
          status: { in: ['SCHEDULED', 'ACTIVE'] },
          startsAt: {
            gte: outgoing.endsAt,
            lte: new Date(outgoing.endsAt.getTime() + 12 * 3_600_000),
          },
          endsAt: { gt: new Date() },
        },
      ],
    },
    include: {
      assignments: {
        where: {
          employeeId: { not: outgoing.responsibleEmployeeId ?? '' },
          employee: {
            stationId: actor.stationId,
            user: { isActive: true, stationId: actor.stationId },
          },
        },
        include: { employee: { select: publicEmployeeSelect } },
      },
    },
    orderBy: { startsAt: 'asc' },
  });
  const seen = new Set<string>();
  return shifts.flatMap((shift) =>
    shift.assignments
      .filter((assignment) => {
        if (seen.has(assignment.employeeId)) return false;
        seen.add(assignment.employeeId);
        return true;
      })
      .map((assignment) => ({
        employee: assignment.employee,
        sameShift: shift.id === shiftId,
        shift: {
          id: shift.id,
          name: shift.name,
          startsAt: shift.startsAt,
          endsAt: shift.endsAt,
          status: shift.status,
        },
      })),
  );
}

export async function listEligibleHandoverEmployees(actor: AuthUser, shiftId: string) {
  return prisma.$transaction((tx) => eligibleHandoverEmployees(tx, actor, shiftId));
}

async function incomingShift(
  tx: Db,
  actor: AuthUser,
  outgoing: { id: string; endsAt: Date },
  employeeId: string,
) {
  const shift = await tx.shift.findFirst({
    where: {
      stationId: actor.stationId,
      assignments: { some: { employeeId } },
      OR: [
        { id: outgoing.id },
        {
          status: { in: ['SCHEDULED', 'ACTIVE'] },
          startsAt: {
            gte: outgoing.endsAt,
            lte: new Date(outgoing.endsAt.getTime() + 12 * 3_600_000),
          },
          endsAt: { gt: new Date() },
        },
      ],
    },
    orderBy: { startsAt: 'asc' },
    select: { id: true, name: true, startsAt: true, endsAt: true, status: true },
  });
  assert(
    shift,
    'The incoming employee is not assigned to this shift or an adjacent successor starting within 12 hours of its end.',
    403,
  );
  return shift;
}

export async function listHandovers(actor: AuthUser) {
  const handovers = await prisma.handover.findMany({
    where: {
      shift: { stationId: actor.stationId },
      ...(actor.role === 'EMPLOYEE'
        ? {
            OR: [
              { outgoingEmployeeId: actor.employeeId ?? '' },
              { incomingEmployeeId: actor.employeeId ?? '' },
            ],
          }
        : {}),
    },
    include: handoverInclude,
    orderBy: { submittedAt: 'desc' },
  });
  return handovers.map((handover) => handoverForActor(handover, actor));
}

export async function createHandover(actor: AuthUser, input: z.infer<typeof createHandoverInput>) {
  return transaction(async (tx) => {
    const outgoing = await actorEmployee(tx, actor);
    const shift = await tx.shift.findFirst({
      where: { id: input.shiftId, stationId: actor.stationId },
      include: { assignments: true },
    });
    assert(shift, 'Shift not found.', 404);
    requireAssignment(shift, outgoing.id);
    assert(
      shift.status === 'ACTIVE',
      'Handovers require an active shift. Completed shifts are read-only.',
      409,
    );
    assert(
      shift.responsibleEmployeeId === outgoing.id,
      'Only this shift’s responsible employee may submit its handover.',
      403,
    );
    assert(
      input.incomingEmployeeId !== outgoing.id,
      'The incoming and outgoing employees must be different.',
    );
    const [incoming] = await activeEmployees(tx, actor.stationId, [input.incomingEmployeeId]);
    const eligibleShift = await incomingShift(tx, actor, shift, incoming.id);
    await requireNotOnBreak(tx, outgoing.id);
    // Submission freezes till operations, including expense approval. Resolve these
    // first so an accepted handover cannot strand an unapprovable pending claim.
    const pendingExpense = await tx.expense.findFirst({
      where: {
        stationId: actor.stationId,
        shiftId: shift.id,
        paidFromTill: true,
        status: 'PENDING',
      },
      select: { id: true },
    });
    assert(!pendingExpense, 'Review every pending till expense before submitting a handover.', 409);
    const existing = await tx.handover.findFirst({
      where: { shiftId: shift.id, status: { in: ['PENDING', 'ACCEPTED', 'COMPLETED'] } },
      select: { id: true },
    });
    assert(!existing, 'This shift already has a pending or accepted handover.', 409);
    const cashMinor = cashInput(input.cash);
    const handover = await tx.handover.create({
      data: {
        shiftId: shift.id,
        outgoingEmployeeId: outgoing.id,
        incomingEmployeeId: incoming.id,
        cashMinor,
        notes: input.notes,
        pendingTasks: input.pendingTasks,
        unresolvedIssues: input.unresolvedIssues,
        equipmentProblems: input.equipmentProblems,
        confirmations: {
          create: { employeeId: outgoing.id, accepted: true, cashMinor, notes: input.notes },
        },
      },
      include: handoverInclude,
    });
    const updatedShift = await tx.shift.update({
      where: { id: shift.id },
      data: { status: 'HANDOVER_PENDING' },
    });
    await audit(tx, actor, 'HANDOVER_CREATE', 'Handover', handover.id, undefined, {
      ...handover,
      incomingShift: eligibleShift,
    });
    await audit(
      tx,
      actor,
      'HANDOVER_OUTGOING_CONFIRM',
      'HandoverConfirmation',
      handover.confirmations[0].id,
      undefined,
      handover.confirmations[0],
    );
    await audit(tx, actor, 'SHIFT_HANDOVER_PENDING', 'Shift', shift.id, shift, updatedShift);
    await notify(
      tx,
      incoming.userId,
      'Handover awaiting your confirmation',
      `${outgoing.user.fullName} submitted the handover for ${shift.name}. Count the cash and review all notes.`,
      '/handovers',
    );
    return handoverForActor(handover, actor);
  });
}

export async function confirmHandover(
  actor: AuthUser,
  handoverId: string,
  input: z.infer<typeof confirmHandoverInput>,
) {
  return transaction(async (tx) => {
    const incoming = await actorEmployee(tx, actor);
    const before = await tx.handover.findFirst({
      where: { id: handoverId, shift: { stationId: actor.stationId } },
      include: handoverInclude,
    });
    assert(before, 'Handover not found.', 404);
    assert(
      before.incomingEmployeeId === incoming.id,
      'Only the designated incoming employee may confirm this handover.',
      403,
    );
    assert(
      before.status === 'PENDING',
      'This handover has already been confirmed. Accepted handovers are immutable.',
      409,
    );
    assert(
      before.shift.status === 'HANDOVER_PENDING',
      'The shift is no longer awaiting this handover.',
      409,
    );
    // A removed/cancelled incoming assignment may reject, but may never accept cash.
    const eligibleShift = input.accepted
      ? await incomingShift(tx, actor, before.shift, incoming.id)
      : null;
    await requireNotOnBreak(tx, incoming.id);
    const cashMinor = cashInput(input.cash);
    if (input.accepted)
      assert(
        cashMinor === before.cashMinor,
        'Your cash count differs from the outgoing count. Reject the handover with an explanation instead.',
        409,
      );
    else
      assert((input.notes?.trim().length ?? 0) >= 3, 'Explain why the handover is being rejected.');
    const confirmation = await tx.handoverConfirmation.create({
      data: {
        handoverId,
        employeeId: incoming.id,
        accepted: input.accepted,
        cashMinor,
        notes: input.notes,
      },
    });
    const after = await tx.handover.update({
      where: { id: handoverId },
      data: {
        status: input.accepted ? 'ACCEPTED' : 'REJECTED',
        acceptedAt: input.accepted ? new Date() : null,
      },
      include: handoverInclude,
    });
    await audit(
      tx,
      actor,
      'HANDOVER_INCOMING_CONFIRM',
      'HandoverConfirmation',
      confirmation.id,
      undefined,
      { ...confirmation, incomingShift: eligibleShift },
      input.notes,
    );
    await audit(
      tx,
      actor,
      input.accepted ? 'HANDOVER_ACCEPT' : 'HANDOVER_REJECT',
      'Handover',
      handoverId,
      before,
      after,
      input.notes,
    );
    if (!input.accepted) {
      const shift = await tx.shift.update({
        where: { id: before.shiftId },
        data: { status: 'ACTIVE' },
      });
      await audit(
        tx,
        actor,
        'SHIFT_HANDOVER_REJECTED',
        'Shift',
        shift.id,
        before.shift,
        shift,
        input.notes,
      );
      await notifyManagers(
        tx,
        actor.stationId,
        'Handover rejected',
        `${before.shift.name}: ${input.notes}`,
        '/handovers',
      );
    }
    // Accepted stays HANDOVER_PENDING, freezing till activity until its original shift is closed.
    await notify(
      tx,
      before.outgoingEmployee.userId,
      input.accepted ? 'Handover accepted' : 'Handover rejected',
      `${incoming.user.fullName} ${input.accepted ? 'accepted' : 'rejected'} the handover for ${before.shift.name}.${input.notes ? ` ${input.notes}` : ''}`,
      '/handovers',
    );
    return handoverForActor(after, actor);
  });
}

/** Retire an obsolete pending handoff without impersonating an employee cash confirmation. */
export async function retireHandover(
  actor: AuthUser,
  handoverId: string,
  input: z.infer<typeof retireHandoverInput>,
) {
  requireManager(actor);
  const retirementReason = reason.parse(input.reason);
  return transaction(async (tx) => {
    const before = await tx.handover.findFirst({
      where: { id: handoverId, shift: { stationId: actor.stationId } },
      include: handoverInclude,
    });
    assert(before, 'Handover not found.', 404);
    assert(
      before.status === 'PENDING',
      'Only an unconfirmed historical handover can be retired.',
      409,
    );
    assert(
      before.shift.status === 'HANDOVER_PENDING',
      'The historical shift is not awaiting this handover. Completed financial records cannot be changed.',
      409,
    );
    const after = await tx.handover.update({
      where: { id: handoverId },
      data: { status: 'REJECTED' },
      include: handoverInclude,
    });
    const shift = await tx.shift.update({
      where: { id: before.shiftId },
      data: { status: 'ACTIVE' },
    });
    const retired = { ...after, shift };
    await audit(
      tx,
      actor,
      'HANDOVER_RETIRE',
      'Handover',
      handoverId,
      before,
      retired,
      retirementReason,
    );
    await audit(
      tx,
      actor,
      'SHIFT_HANDOVER_RETIRED',
      'Shift',
      shift.id,
      before.shift,
      shift,
      retirementReason,
    );
    for (const userId of new Set([before.outgoingEmployee.userId, before.incomingEmployee.userId]))
      await notify(
        tx,
        userId,
        'Historical handover retired',
        `${before.shift.name}: ${retirementReason}. No cash acceptance was recorded. Use clock-in/out for attendance.`,
        '/attendance',
      );
    return handoverForActor(retired, actor);
  });
}
