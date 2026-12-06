import type { IncidentStatus, Priority, Prisma } from '@prisma/client';
import { prisma, transaction } from '../../db.js';
import type { AuthUser } from '../../types.js';
import { audit, notify, notifyManagers } from '../../utils/audit.js';
import { assert } from '../../utils/errors.js';
import {
  activeAssignedShift,
  actorEmployee,
  pastTimestamp,
  safeEmployeeSelect,
  stationDateRange,
  validInternalImage,
} from '../sales/sales.shared.js';

export const incidentCategories = [
  'Fuel pump malfunction',
  'Equipment malfunction',
  'Fuel leakage',
  'Safety issue',
  'Customer complaint',
  'Cash discrepancy',
  'Other',
  'PUMP_MALFUNCTION',
  'FUEL_LEAKAGE',
  'SAFETY_ISSUE',
  'EQUIPMENT',
  'EQUIPMENT_FAILURE',
  'SAFETY',
  'SECURITY',
  'CUSTOMER',
  'CUSTOMER_COMPLAINT',
  'FUEL_SPILL',
  'FUEL_QUALITY',
  'ENVIRONMENTAL',
  'THEFT',
  'CASH_DISCREPANCY',
  'OPERATIONAL',
  'OTHER',
] as const;
export const incidentInclude = {
  employee: { select: safeEmployeeSelect },
  assignedEmployee: { select: safeEmployeeSelect },
  shift: true,
  comments: {
    include: { employee: { select: safeEmployeeSelect } },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  },
} satisfies Prisma.IncidentInclude;

export interface IncidentFilters {
  from?: string;
  to?: string;
  status?: IncidentStatus;
  priority?: Priority;
  category?: string;
  search?: string;
}
export async function listIncidents(actor: AuthUser, filters: IncidentFilters = {}) {
  if (actor.role === 'EMPLOYEE') assert(actor.employeeId, 'An employee profile is required.', 403);
  const range = await stationDateRange(prisma, actor.stationId, filters.from, filters.to);
  const incidents = await prisma.incident.findMany({
    where: {
      stationId: actor.stationId,
      status: filters.status,
      priority: filters.priority,
      category: filters.category,
      ...(Object.keys(range).length ? { occurredAt: range } : {}),
      AND: [
        ...(actor.role === 'EMPLOYEE'
          ? [{ OR: [{ employeeId: actor.employeeId! }, { assignedEmployeeId: actor.employeeId! }] }]
          : []),
        ...(filters.search
          ? [
              {
                OR: [
                  { title: { contains: filters.search } },
                  { description: { contains: filters.search } },
                ],
              },
            ]
          : []),
      ],
    },
    include: incidentInclude,
    orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
  });
  // Explicit priority remains in every response; the boolean is convenient for alert treatment.
  return incidents.map((incident) => ({
    ...incident,
    isCritical: incident.priority === 'CRITICAL',
  }));
}

export interface IncidentInput {
  category: (typeof incidentCategories)[number];
  title: string;
  description: string;
  priority: Priority;
  occurredAt: string;
  shiftId?: string;
  image?: string;
}
export function createIncident(actor: AuthUser, input: IncidentInput) {
  return transaction(async (tx) => {
    const employee = await actorEmployee(tx, actor);
    const occurredAt = pastTimestamp(input.occurredAt);
    validInternalImage(input.image, actor);
    if (input.shiftId) await activeAssignedShift(tx, actor, input.shiftId, occurredAt);
    const incident = await tx.incident.create({
      data: {
        stationId: actor.stationId,
        employeeId: employee.id,
        category: input.category,
        title: input.title,
        description: input.description,
        priority: input.priority,
        occurredAt,
        shiftId: input.shiftId,
        image: input.image,
      },
      include: incidentInclude,
    });
    await audit(tx, actor, 'REPORT', 'Incident', incident.id, undefined, incident);
    await notifyManagers(
      tx,
      actor.stationId,
      input.priority === 'CRITICAL' ? 'CRITICAL incident reported' : 'Incident reported',
      `${actor.fullName}: ${incident.title}`,
      '/incidents',
    );
    return { ...incident, isCritical: incident.priority === 'CRITICAL' };
  });
}

export interface IncidentUpdate {
  status?: IncidentStatus;
  assignedEmployeeId?: string | null;
  resolution?: string;
}
export function updateIncident(actor: AuthUser, id: string, input: IncidentUpdate) {
  return transaction(async (tx) => {
    const before = await tx.incident.findFirst({
      where: { id, stationId: actor.stationId },
      include: incidentInclude,
    });
    assert(before, 'Incident not found.', 404);
    if (input.assignedEmployeeId) {
      const assigned = await tx.employee.findFirst({
        where: {
          id: input.assignedEmployeeId,
          stationId: actor.stationId,
          user: { isActive: true },
        },
      });
      assert(assigned, 'The assignee must be an active employee of this station.', 404);
    }
    const nextStatus = input.status ?? before.status;
    const nextResolution = input.resolution ?? before.resolution;
    assert(
      !['RESOLVED', 'CLOSED'].includes(nextStatus) ||
        (nextResolution && nextResolution.trim().length >= 3),
      'Provide a resolution before resolving or closing an incident.',
    );
    const incident = await tx.incident.update({
      where: { id },
      data: {
        status: input.status,
        assignedEmployeeId: input.assignedEmployeeId,
        resolution: input.resolution,
      },
      include: incidentInclude,
    });
    await audit(tx, actor, 'UPDATE', 'Incident', id, before, incident, input.resolution);
    await notify(
      tx,
      before.employee.userId,
      'Incident updated',
      `${incident.title} — ${incident.status}`,
      '/incidents',
    );
    if (
      incident.assignedEmployee &&
      incident.assignedEmployeeId !== before.assignedEmployeeId &&
      incident.assignedEmployee.userId !== before.employee.userId
    ) {
      await notify(
        tx,
        incident.assignedEmployee.userId,
        'Incident assigned to you',
        incident.title,
        '/incidents',
      );
    }
    return { ...incident, isCritical: incident.priority === 'CRITICAL' };
  });
}

export function commentOnIncident(actor: AuthUser, id: string, comment: string) {
  return transaction(async (tx) => {
    const employee = await actorEmployee(tx, actor);
    const incident = await tx.incident.findFirst({
      where: { id, stationId: actor.stationId },
      include: incidentInclude,
    });
    assert(incident, 'Incident not found.', 404);
    assert(
      actor.role !== 'EMPLOYEE' ||
        incident.employeeId === employee.id ||
        incident.assignedEmployeeId === employee.id,
      'Only incident participants and managers can comment.',
      403,
    );
    const created = await tx.incidentComment.create({
      data: { incidentId: id, employeeId: employee.id, comment },
      include: { employee: { select: safeEmployeeSelect } },
    });
    await audit(tx, actor, 'COMMENT', 'Incident', id, undefined, created);
    if (incident.employee.userId !== actor.id)
      await notify(
        tx,
        incident.employee.userId,
        'New incident comment',
        `${incident.title}: ${comment}`,
        '/incidents',
      );
    if (
      incident.assignedEmployee &&
      incident.assignedEmployee.userId !== actor.id &&
      incident.assignedEmployee.userId !== incident.employee.userId
    ) {
      await notify(
        tx,
        incident.assignedEmployee.userId,
        'New incident comment',
        `${incident.title}: ${comment}`,
        '/incidents',
      );
    }
    if (actor.role === 'EMPLOYEE')
      await notifyManagers(
        tx,
        actor.stationId,
        'New incident comment',
        `${incident.title}: ${comment}`,
        '/incidents',
      );
    return created;
  });
}
