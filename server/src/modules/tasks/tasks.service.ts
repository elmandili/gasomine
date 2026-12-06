import type { Prisma, TaskStatus } from '@prisma/client';
import { z } from 'zod';
import { prisma, transaction, type Db } from '../../db.js';
import type { AuthUser } from '../../types.js';
import { audit, notify } from '../../utils/audit.js';
import { assert } from '../../utils/errors.js';
import { dayKey } from '../../utils/time.js';
import { id, priority, text } from '../../utils/validation.js';
import {
  activeEmployees,
  actorEmployee,
  checklistInput,
  employeeForActor,
  employeeIdsInput,
  employeeInclude,
  imageInput,
  requireAssignment,
  requireManager,
  requireMutableShift,
  requireOwnImage,
  stringList,
  utcDate,
} from '../shifts/operations.shared.js';

const titleInput = z.string().trim().min(1).max(200);
const recurrenceInput = z.enum(['MANUAL', 'DAILY', 'WEEKLY']);
const statusInput = z.enum(['TODO', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED', 'OVERDUE']);
export const createTaskInput = z.strictObject({
  title: titleInput,
  instructions: text.optional(),
  priority,
  dueAt: utcDate.optional(),
  employeeIds: employeeIdsInput,
  shiftId: id.optional(),
  checklist: checklistInput,
  referenceImage: imageInput.optional(),
});
export const updateTaskInput = z
  .strictObject({
    status: statusInput.optional(),
    employeeIds: employeeIdsInput.optional(),
    title: titleInput.optional(),
    instructions: text.optional(),
    priority: priority.optional(),
    dueAt: utcDate.optional(),
    shiftId: id.optional(),
  })
  .refine((value) => Object.keys(value).length > 0, 'Provide at least one change.');
export const taskListInput = z.object({ status: statusInput.optional() });
export const progressInput = z.strictObject({
  status: z.enum(['IN_PROGRESS', 'COMPLETED']),
  comment: text.optional(),
  notes: text.optional(),
  checklist: checklistInput,
  evidenceImage: imageInput.optional(),
});
export const createTemplateInput = z.strictObject({
  name: titleInput,
  instructions: text.optional(),
  checklist: checklistInput,
  recurrence: recurrenceInput,
});
export const updateTemplateInput = z
  .strictObject({
    name: titleInput.optional(),
    instructions: text.optional(),
    checklist: checklistInput.optional(),
    recurrence: recurrenceInput.optional(),
    isActive: z.boolean().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, 'Provide at least one change.');
export const assignTemplateInput = z.strictObject({
  employeeIds: employeeIdsInput,
  shiftId: id.optional(),
  dueAt: utcDate.optional(),
});

const allTaskInclude = {
  assignments: { include: { employee: { include: employeeInclude } } },
  completions: {
    include: { employee: { include: employeeInclude } },
    orderBy: { completedAt: 'asc' as const },
  },
  shift: true,
} as const satisfies Prisma.TaskInclude;

function taskInclude(actor: AuthUser) {
  return {
    ...allTaskInclude,
    assignments: {
      ...allTaskInclude.assignments,
      ...(actor.role === 'EMPLOYEE' ? { where: { employeeId: actor.employeeId ?? '' } } : {}),
    },
    completions: {
      ...allTaskInclude.completions,
      ...(actor.role === 'EMPLOYEE' ? { where: { employeeId: actor.employeeId ?? '' } } : {}),
    },
  } satisfies Prisma.TaskInclude;
}

function presentTask(
  task: Prisma.TaskGetPayload<{ include: typeof allTaskInclude }>,
  actor: AuthUser,
) {
  return {
    ...task,
    status: effectiveTaskStatus(task.status, task.dueAt),
    checklist: stringList(task.checklistJson),
    assignments: task.assignments.map((assignment) => ({
      ...assignment,
      status: effectiveTaskStatus(assignment.status, task.dueAt),
      checklist: stringList(assignment.checklistJson),
      employee: employeeForActor(assignment.employee, actor),
    })),
    completions: task.completions.map((completion) => ({
      ...completion,
      checklist: stringList(completion.checklistJson),
      employee: employeeForActor(completion.employee, actor),
    })),
  };
}

function presentTemplate<T extends { checklistJson: string }>(template: T) {
  return { ...template, checklist: stringList(template.checklistJson) };
}

export async function listTasks(actor: AuthUser, filters: z.infer<typeof taskListInput> = {}) {
  const now = new Date();
  const statusWhere: Prisma.TaskWhereInput =
    filters.status === 'OVERDUE'
      ? { status: { in: ['TODO', 'IN_PROGRESS', 'OVERDUE'] }, dueAt: { lt: now } }
      : filters.status === 'TODO' || filters.status === 'IN_PROGRESS'
        ? { status: filters.status, OR: [{ dueAt: null }, { dueAt: { gte: now } }] }
        : filters.status
          ? { status: filters.status }
          : {};
  const tasks = await prisma.task.findMany({
    where: {
      stationId: actor.stationId,
      ...statusWhere,
      ...(actor.role === 'EMPLOYEE'
        ? { assignments: { some: { employeeId: actor.employeeId ?? '' } } }
        : {}),
    },
    include: taskInclude(actor),
    orderBy: [{ dueAt: 'asc' }, { createdAt: 'desc' }],
  });
  return tasks.map((task) => presentTask(task, actor));
}

async function taskEmployees(tx: Db, stationId: string, employeeIds: string[], shiftId?: string) {
  const employees = await activeEmployees(tx, stationId, employeeIds);
  if (shiftId) {
    const shift = await tx.shift.findFirst({
      where: { id: shiftId, stationId },
      include: { assignments: true },
    });
    assert(shift, 'Shift not found.', 404);
    requireMutableShift(shift);
    for (const employee of employees) requireAssignment(shift, employee.id);
  }
  return employees;
}

type CreateTaskData = z.infer<typeof createTaskInput> & { templateId?: string };

async function createTaskInTransaction(tx: Db, actor: AuthUser, input: CreateTaskData) {
  const employees = await taskEmployees(tx, actor.stationId, input.employeeIds, input.shiftId);
  requireOwnImage(input.referenceImage, actor);
  const task = await tx.task.create({
    data: {
      stationId: actor.stationId,
      title: input.title,
      instructions: input.instructions ?? '',
      priority: input.priority,
      dueAt: input.dueAt ? new Date(input.dueAt) : undefined,
      shiftId: input.shiftId,
      templateId: input.templateId,
      status: input.dueAt && new Date(input.dueAt) < new Date() ? 'OVERDUE' : 'TODO',
      checklistJson: JSON.stringify(input.checklist),
      referenceImage: input.referenceImage,
      createdById: actor.id,
      assignments: { create: input.employeeIds.map((employeeId) => ({ employeeId })) },
    },
    include: allTaskInclude,
  });
  await audit(tx, actor, 'TASK_CREATE', 'Task', task.id, undefined, task);
  for (const employee of employees)
    await notify(tx, employee.userId, 'New task assigned', task.title, '/tasks');
  return task;
}

export async function createTask(actor: AuthUser, input: z.infer<typeof createTaskInput>) {
  requireManager(actor);
  return transaction(async (tx) =>
    presentTask(await createTaskInTransaction(tx, actor, input), actor),
  );
}

function unfinishedTask(task: { status: TaskStatus; shift: { status: string } | null }) {
  if (task.shift) requireMutableShift(task.shift);
  assert(
    task.status !== 'COMPLETED' && task.status !== 'CANCELLED',
    'Completed or cancelled tasks are read-only.',
    409,
  );
}

export function aggregateTaskStatus(
  statuses: TaskStatus[],
  dueAt: Date | null,
  now = new Date(),
): TaskStatus {
  assert(statuses.length > 0, 'A task must have at least one assignment.');
  const active = statuses.filter((status) => status !== 'CANCELLED');
  if (!active.length) return 'CANCELLED';
  if (active.every((status) => status === 'COMPLETED')) return 'COMPLETED';
  if (dueAt && dueAt < now) return 'OVERDUE';
  return active.some((status) => status === 'IN_PROGRESS' || status === 'COMPLETED')
    ? 'IN_PROGRESS'
    : 'TODO';
}

export function effectiveTaskStatus(
  status: TaskStatus,
  dueAt: Date | null,
  now = new Date(),
): TaskStatus {
  return dueAt && dueAt < now && !['COMPLETED', 'CANCELLED'].includes(status) ? 'OVERDUE' : status;
}

export async function updateTask(
  actor: AuthUser,
  taskId: string,
  input: z.infer<typeof updateTaskInput>,
) {
  requireManager(actor);
  return transaction(async (tx) => {
    const before = await tx.task.findFirst({
      where: { id: taskId, stationId: actor.stationId },
      include: allTaskInclude,
    });
    assert(before, 'Task not found.', 404);
    assert(
      before.status !== 'COMPLETED' && before.status !== 'CANCELLED',
      'Completed or cancelled tasks are read-only.',
      409,
    );
    const transferring = input.shiftId !== undefined && input.shiftId !== before.shiftId;
    const historical = !!before.shift && ['COMPLETED', 'CANCELLED'].includes(before.shift.status);
    if (historical && !transferring)
      assert(
        input.status === 'CANCELLED' && Object.keys(input).every((key) => key === 'status'),
        'Tasks on completed shifts may only be explicitly transferred or cancelled by management.',
        409,
      );
    assert(
      !transferring || !input.status || !['COMPLETED', 'CANCELLED'].includes(input.status),
      'A transfer cannot also complete or cancel the task.',
    );
    const targetShiftId = input.shiftId ?? before.shiftId ?? undefined;
    if (transferring) {
      const target = await tx.shift.findFirst({
        where: { id: input.shiftId, stationId: actor.stationId },
        select: { status: true },
      });
      assert(target, 'Target shift not found.', 404);
      assert(
        target.status === 'SCHEDULED' || target.status === 'ACTIVE',
        'Transfer tasks only to scheduled or active shifts.',
        409,
      );
    }
    if (input.employeeIds || transferring) {
      const requestedIds =
        input.employeeIds ??
        before.assignments
          .filter((assignment) => assignment.status !== 'CANCELLED')
          .map((assignment) => assignment.employeeId);
      const unfinishedIds = requestedIds.filter(
        (employeeId) =>
          !before.completions.some((completion) => completion.employeeId === employeeId),
      );
      assert(
        !transferring || unfinishedIds.length > 0,
        'A transfer must assign unfinished work to an employee.',
      );
      const employees = unfinishedIds.length
        ? await taskEmployees(tx, actor.stationId, unfinishedIds, targetShiftId)
        : [];
      const removed = before.assignments.filter(
        (assignment) =>
          !requestedIds.includes(assignment.employeeId) &&
          !['COMPLETED', 'CANCELLED'].includes(assignment.status),
      );
      assert(
        transferring ||
          removed.every(
            (assignment) => assignment.status === 'TODO' || assignment.status === 'OVERDUE',
          ),
        'Employees who have started a task cannot be unassigned without an explicit transfer.',
        409,
      );
      // Archive outgoing work rather than deleting its checklist/comment history.
      // Completed assignments and evidence are never changed by reassignment.
      for (const assignment of removed) {
        const archived = await tx.taskAssignment.update({
          where: { id: assignment.id },
          data: { status: 'CANCELLED' },
        });
        await audit(
          tx,
          actor,
          'TASK_ASSIGNMENT_ARCHIVE',
          'TaskAssignment',
          assignment.id,
          assignment,
          archived,
          transferring
            ? 'Task transferred to another shift/team.'
            : 'Task reassigned before work began.',
        );
        await notify(
          tx,
          assignment.employee.userId,
          'Task assignment removed',
          before.title,
          '/tasks',
        );
      }
      for (const employee of employees) {
        const existing = before.assignments.find(
          (assignment) => assignment.employeeId === employee.id,
        );
        if (existing && existing.status !== 'CANCELLED') continue;
        const assignment = existing
          ? await tx.taskAssignment.update({
              where: { id: existing.id },
              data: { status: stringList(existing.checklistJson).length ? 'IN_PROGRESS' : 'TODO' },
            })
          : await tx.taskAssignment.create({ data: { taskId, employeeId: employee.id } });
        await audit(
          tx,
          actor,
          'TASK_ASSIGNMENT_ASSIGN',
          'TaskAssignment',
          assignment.id,
          existing,
          assignment,
        );
        await notify(
          tx,
          employee.userId,
          'New task assigned',
          input.title ?? before.title,
          '/tasks',
        );
      }
    }
    const assignments = await tx.taskAssignment.findMany({ where: { taskId } });
    const dueAt = input.dueAt ? new Date(input.dueAt) : before.dueAt;
    const aggregate = aggregateTaskStatus(
      assignments.map((assignment) => assignment.status),
      dueAt,
    );
    if (input.status === 'COMPLETED') {
      const activeAssignments = assignments.filter(
        (assignment) => assignment.status !== 'CANCELLED',
      );
      assert(
        activeAssignments.length > 0 &&
          activeAssignments.every((assignment) => assignment.status === 'COMPLETED') &&
          activeAssignments.every((assignment) =>
            before.completions.some(
              (completion) => completion.employeeId === assignment.employeeId,
            ),
          ),
        'Every assignee must complete the required checklist before the task can be completed.',
        409,
      );
    }
    if (input.status === 'TODO')
      assert(
        assignments
          .filter((assignment) => assignment.status !== 'CANCELLED')
          .every((assignment) => assignment.status === 'TODO' || assignment.status === 'OVERDUE'),
        'A started task cannot return to TODO.',
        409,
      );
    if (input.status === 'OVERDUE')
      assert(dueAt && dueAt < new Date(), 'Only tasks past their due time can be marked overdue.');
    const status = input.status ?? aggregate;
    if (status === 'CANCELLED')
      await tx.taskAssignment.updateMany({
        where: { taskId, status: { not: 'COMPLETED' } },
        data: { status: 'CANCELLED' },
      });
    const after = await tx.task.update({
      where: { id: taskId },
      data: {
        title: input.title,
        instructions: input.instructions,
        priority: input.priority,
        dueAt,
        status,
        shiftId: input.shiftId,
      },
      include: allTaskInclude,
    });
    await audit(
      tx,
      actor,
      transferring ? 'TASK_TRANSFER' : 'TASK_UPDATE',
      'Task',
      taskId,
      before,
      after,
    );
    if (transferring)
      for (const assignment of after.assignments.filter(
        (assignment) => !['COMPLETED', 'CANCELLED'].includes(assignment.status),
      ))
        await notify(
          tx,
          assignment.employee.userId,
          'Task transferred',
          `${after.title} was moved to ${after.shift!.name}.`,
          '/tasks',
        );
    if (input.status === 'CANCELLED')
      for (const assignment of after.assignments)
        await notify(tx, assignment.employee.userId, 'Task cancelled', after.title, '/tasks');
    return presentTask(after, actor);
  });
}

export async function progressTask(
  actor: AuthUser,
  taskId: string,
  input: z.infer<typeof progressInput>,
) {
  return transaction(async (tx) => {
    const employee = await actorEmployee(tx, actor);
    const before = await tx.task.findFirst({
      where: { id: taskId, stationId: actor.stationId },
      include: allTaskInclude,
    });
    assert(before, 'Task not found.', 404);
    const assignment = before.assignments.find((item) => item.employeeId === employee.id);
    assert(assignment, 'You are not assigned to this task.', 403);
    unfinishedTask(before);
    if (before.shift) {
      assert(
        before.shift.status === 'ACTIVE' || before.shift.status === 'HANDOVER_PENDING',
        'Tasks on a scheduled shift cannot be started.',
        409,
      );
      const shiftAssignment = await tx.shiftAssignment.findUnique({
        where: { shiftId_employeeId: { shiftId: before.shift.id, employeeId: employee.id } },
      });
      assert(shiftAssignment, 'You are no longer assigned to this task’s shift.', 403);
    }
    assert(
      assignment.status !== 'COMPLETED' && assignment.status !== 'CANCELLED',
      'Your completed or cancelled assignment is read-only.',
      409,
    );
    const required = stringList(before.checklistJson);
    requireOwnImage(input.evidenceImage, actor);
    assert(
      input.status === 'COMPLETED' || input.evidenceImage === undefined,
      'Evidence images can only be submitted with a completed checklist.',
    );
    assert(
      input.checklist.every((item) => required.includes(item)),
      'The checklist contains an item that is not part of this task.',
    );
    if (input.status === 'COMPLETED') {
      assert(
        required.every((item) => input.checklist.includes(item)),
        'Complete every required checklist item before submitting.',
      );
      const completion = await tx.taskCompletion.create({
        data: {
          taskId,
          employeeId: employee.id,
          notes: input.notes ?? input.comment ?? '',
          checklistJson: JSON.stringify(input.checklist),
          evidenceImage: input.evidenceImage,
        },
      });
      await audit(
        tx,
        actor,
        'TASK_COMPLETION_CREATE',
        'TaskCompletion',
        completion.id,
        undefined,
        completion,
      );
    }
    const updatedAssignment = await tx.taskAssignment.update({
      where: { id: assignment.id },
      data: {
        status: input.status,
        comment: input.comment ?? input.notes ?? assignment.comment,
        checklistJson: JSON.stringify(input.checklist),
      },
    });
    await audit(
      tx,
      actor,
      'TASK_ASSIGNMENT_PROGRESS',
      'TaskAssignment',
      assignment.id,
      assignment,
      { ...updatedAssignment, checklist: input.checklist },
    );
    const assignments = await tx.taskAssignment.findMany({ where: { taskId } });
    const status = aggregateTaskStatus(
      assignments.map((item) => item.status),
      before.dueAt,
    );
    const after = await tx.task.update({
      where: { id: taskId },
      data: { status },
      include: allTaskInclude,
    });
    await audit(
      tx,
      actor,
      'TASK_PROGRESS',
      'Task',
      taskId,
      { status: before.status },
      { status: after.status },
    );
    if (input.status === 'COMPLETED')
      await notify(
        tx,
        before.createdById,
        'Task completed by assignee',
        `${employee.user.fullName} completed ${before.title}.`,
        '/tasks',
      );
    // Employee responses, including mutations, must not expose other assignees’ evidence.
    return presentTask(
      await tx.task.findUniqueOrThrow({ where: { id: taskId }, include: taskInclude(actor) }),
      actor,
    );
  });
}

export async function listTemplates(actor: AuthUser) {
  requireManager(actor);
  return (
    await prisma.taskTemplate.findMany({
      where: { stationId: actor.stationId },
      orderBy: { name: 'asc' },
    })
  ).map(presentTemplate);
}

export async function createTemplate(actor: AuthUser, input: z.infer<typeof createTemplateInput>) {
  requireManager(actor);
  return transaction(async (tx) => {
    const template = await tx.taskTemplate.create({
      data: {
        stationId: actor.stationId,
        name: input.name,
        instructions: input.instructions,
        checklistJson: JSON.stringify(input.checklist),
        recurrence: input.recurrence,
      },
    });
    await audit(
      tx,
      actor,
      'TASK_TEMPLATE_CREATE',
      'TaskTemplate',
      template.id,
      undefined,
      template,
    );
    return presentTemplate(template);
  });
}

export async function updateTemplate(
  actor: AuthUser,
  templateId: string,
  input: z.infer<typeof updateTemplateInput>,
) {
  requireManager(actor);
  return transaction(async (tx) => {
    const before = await tx.taskTemplate.findFirst({
      where: { id: templateId, stationId: actor.stationId },
    });
    assert(before, 'Task template not found.', 404);
    const after = await tx.taskTemplate.update({
      where: { id: templateId },
      data: {
        name: input.name,
        instructions: input.instructions,
        recurrence: input.recurrence,
        isActive: input.isActive,
        checklistJson: input.checklist ? JSON.stringify(input.checklist) : undefined,
      },
    });
    await audit(tx, actor, 'TASK_TEMPLATE_UPDATE', 'TaskTemplate', templateId, before, after);
    return presentTemplate(after);
  });
}

export async function assignTemplate(
  actor: AuthUser,
  templateId: string,
  input: z.infer<typeof assignTemplateInput>,
) {
  requireManager(actor);
  return transaction(async (tx) => {
    const template = await tx.taskTemplate.findFirst({
      where: { id: templateId, stationId: actor.stationId },
    });
    assert(template, 'Task template not found.', 404);
    assert(template.isActive, 'Inactive task templates cannot be assigned.', 409);
    return presentTask(
      await createTaskInTransaction(tx, actor, {
        title: template.name,
        instructions: template.instructions,
        checklist: stringList(template.checklistJson),
        priority: 'MEDIUM',
        templateId,
        ...input,
      }),
      actor,
    );
  });
}

export function recurrencePeriod(
  at: Date,
  timezone: string,
  recurrence: 'DAILY' | 'WEEKLY',
): string {
  const key = dayKey(at, timezone);
  if (recurrence === 'DAILY') return key;
  const day = new Date(`${key}T00:00:00.000Z`);
  day.setUTCDate(day.getUTCDate() - ((day.getUTCDay() + 6) % 7));
  return day.toISOString().slice(0, 10);
}

/** Called inside shift opening's serialized transaction; at most once per station-local recurrence period. */
export async function generateRecurringTasksForShift(
  tx: Db,
  actor: AuthUser,
  shiftId: string,
  at = new Date(),
) {
  const shift = await tx.shift.findFirst({
    where: { id: shiftId, stationId: actor.stationId },
    include: { assignments: true },
  });
  assert(shift && shift.status === 'ACTIVE', 'Recurring tasks require an active shift.', 409);
  const station = await tx.station.findUniqueOrThrow({ where: { id: actor.stationId } });
  const employeeIds = shift.assignments.map((assignment) => assignment.employeeId);
  const templates = await tx.taskTemplate.findMany({
    where: { stationId: actor.stationId, isActive: true, recurrence: { in: ['DAILY', 'WEEKLY'] } },
  });
  const generated = [];
  for (const template of templates) {
    const recurrence = template.recurrence as 'DAILY' | 'WEEKLY';
    if (
      template.lastGeneratedAt &&
      recurrencePeriod(template.lastGeneratedAt, station.timezone, recurrence) >=
        recurrencePeriod(at, station.timezone, recurrence)
    )
      continue;
    const task = await createTaskInTransaction(tx, actor, {
      title: template.name,
      instructions: template.instructions,
      checklist: stringList(template.checklistJson),
      priority: 'MEDIUM',
      employeeIds,
      shiftId,
      templateId: template.id,
      dueAt: shift.endsAt.toISOString(),
    });
    const after = await tx.taskTemplate.update({
      where: { id: template.id },
      data: { lastGeneratedAt: at },
    });
    await audit(tx, actor, 'TASK_TEMPLATE_GENERATE', 'TaskTemplate', template.id, template, after);
    generated.push(presentTask(task, actor));
  }
  return generated;
}

/** Optional job entry point. No unauthenticated HTTP/job endpoint is exposed. */
export async function generateRecurringTasks(actor: AuthUser, shiftId: string, at = new Date()) {
  requireManager(actor);
  return transaction((tx) => generateRecurringTasksForShift(tx, actor, shiftId, at));
}
