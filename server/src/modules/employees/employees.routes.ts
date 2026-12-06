import { Router } from 'express';
import bcrypt from 'bcrypt';
import { z } from 'zod';
import { prisma, transaction } from '../../db.js';
import { requireRole } from '../../middleware/auth.js';
import { passwordSchema } from '../auth/auth.routes.js';
import { assert } from '../../utils/errors.js';
import { audit, notify } from '../../utils/audit.js';
import { isoDate, text } from '../../utils/validation.js';

export const userSelect = {
  id: true,
  username: true,
  fullName: true,
  email: true,
  role: true,
  isActive: true,
  mustChangePassword: true,
} as const;
const employeeInput = z.object({
  fullName: z.string().trim().min(2).max(100),
  username: z
    .string()
    .trim()
    .toLowerCase()
    .min(3)
    .max(60)
    .regex(/^[a-z0-9._-]+$/),
  email: z.union([z.email().toLowerCase(), z.literal('')]).optional(),
  role: z.enum(['OWNER', 'MANAGER', 'EMPLOYEE']),
  employeeCode: z.string().trim().min(1).max(30),
  phone: z.string().trim().max(40).optional(),
  position: z.string().trim().min(1).max(100),
  startDate: isoDate,
  notes: text.optional(),
  isActive: z.boolean().optional(),
});
export const employeesRouter = Router();
employeesRouter.get('/directory', async (req, res) => {
  const rows = await prisma.employee.findMany({
    where: { stationId: req.user!.stationId, user: { isActive: true } },
    include: { user: { select: { fullName: true } } },
    orderBy: { employeeCode: 'asc' },
  });
  res.json(rows.map((e) => ({ id: e.id, fullName: e.user.fullName, position: e.position })));
});
employeesRouter.get('/me', async (req, res) => {
  res.json(
    await prisma.employee.findFirstOrThrow({
      where: { userId: req.user!.id },
      include: { user: { select: userSelect } },
    }),
  );
});
employeesRouter.patch('/me', async (req, res) => {
  const input = z
    .object({
      phone: z.string().trim().max(40).optional(),
      email: z.union([z.email().toLowerCase(), z.literal('')]).optional(),
    })
    .parse(req.body);
  const result = await transaction(async (tx) => {
    const employee = await tx.employee.update({
      where: { userId: req.user!.id },
      data: {
        phone: input.phone,
        ...(input.email !== undefined ? { user: { update: { email: input.email || null } } } : {}),
      },
      include: { user: { select: userSelect } },
    });
    await audit(tx, req.user!, 'PROFILE_UPDATED', 'Employee', employee.id, undefined, input);
    return employee;
  });
  res.json(result);
});
employeesRouter.use(requireRole('OWNER', 'MANAGER'));
employeesRouter.get('/', async (req, res) => {
  res.json(
    await prisma.employee.findMany({
      where: {
        stationId: req.user!.stationId,
        ...(req.user!.role === 'MANAGER' ? { user: { role: { not: 'OWNER' as const } } } : {}),
      },
      include: {
        user: { select: userSelect },
        _count: { select: { sales: true, taskAssignments: true, completions: true } },
      },
      orderBy: { employeeCode: 'asc' },
    }),
  );
});
employeesRouter.post('/', async (req, res) => {
  const { password, ...input } = employeeInput.extend({ password: passwordSchema }).parse(req.body);
  assert(
    req.user!.role === 'OWNER' || input.role === 'EMPLOYEE',
    'Only the owner can create managers or owners.',
    403,
  );
  const passwordHash = await bcrypt.hash(password, 12);
  const created = await transaction(async (tx) => {
    const row = await tx.employee.create({
      data: {
        station: { connect: { id: req.user!.stationId } },
        employeeCode: input.employeeCode,
        phone: input.phone,
        position: input.position,
        startDate: new Date(input.startDate),
        notes: input.notes,
        user: {
          create: {
            stationId: req.user!.stationId,
            username: input.username,
            email: input.email || null,
            fullName: input.fullName,
            role: input.role,
            passwordHash,
            mustChangePassword: true,
          },
        },
      },
      include: { user: { select: userSelect } },
    });
    await audit(tx, req.user!, 'EMPLOYEE_CREATED', 'Employee', row.id, undefined, row);
    return row;
  });
  res.status(201).json(created);
});
employeesRouter.get('/:id', async (req, res) => {
  const employee = await prisma.employee.findFirst({
    where: { id: String(req.params.id), stationId: req.user!.stationId },
    include: { user: { select: userSelect } },
  });
  assert(employee, 'Employee not found.', 404);
  assert(
    req.user!.role === 'OWNER' || employee.user.role !== 'OWNER',
    'Owner details are restricted.',
    403,
  );
  const [attendance, shifts, sales, incidents, tasks] = await Promise.all([
    prisma.attendance.findMany({
      where: { employeeId: employee.id },
      include: { breaks: true },
      orderBy: { clockIn: 'desc' },
    }),
    prisma.shift.findMany({
      where: { assignments: { some: { employeeId: employee.id } } },
      orderBy: { startsAt: 'desc' },
      take: 50,
    }),
    prisma.sale.findMany({
      where: { employeeId: employee.id },
      include: { fuelType: true, reversal: true },
      orderBy: { occurredAt: 'desc' },
      take: 100,
    }),
    prisma.incident.findMany({
      where: { employeeId: employee.id },
      orderBy: { occurredAt: 'desc' },
      take: 50,
    }),
    prisma.taskAssignment.findMany({
      where: { employeeId: employee.id },
      include: { task: true },
      orderBy: { createdAt: 'desc' },
      take: 100,
    }),
  ]);
  const totalSales = await prisma.sale.aggregate({
    where: { employeeId: employee.id, reversal: null },
    _sum: { totalMinor: true, volumeMl: true },
    _count: true,
  });
  const missed = await prisma.shift.count({
    where: {
      assignments: { some: { employeeId: employee.id } },
      endsAt: { lt: new Date() },
      status: { not: 'CANCELLED' },
      attendances: { none: { employeeId: employee.id } },
    },
  });
  const [assignedTasks, completedTasks] = await Promise.all([
    prisma.taskAssignment.count({ where: { employeeId: employee.id } }),
    prisma.taskCompletion.count({ where: { employeeId: employee.id } }),
  ]);
  res.json({
    employee,
    attendance,
    shifts,
    sales,
    incidents,
    tasks,
    stats: {
      totalWorkMinutes: attendance.reduce((s, a) => s + a.workMinutes, 0),
      overtimeMinutes: attendance.reduce((s, a) => s + a.overtimeMinutes, 0),
      lateArrivals: attendance.filter((a) => a.isLate).length,
      absences: missed,
      completedTasks,
      assignedTasks,
      totalSalesMinor: totalSales._sum.totalMinor || 0,
      totalVolumeMl: totalSales._sum.volumeMl || 0,
      recordedSales: totalSales._count,
    },
  });
});
employeesRouter.patch('/:id', async (req, res) => {
  const input = employeeInput.partial().parse(req.body);
  const row = await transaction(async (tx) => {
    const existing = await tx.employee.findFirst({
      where: { id: String(req.params.id), stationId: req.user!.stationId },
      include: { user: { select: userSelect } },
    });
    assert(existing, 'Employee not found.', 404);
    assert(
      req.user!.role === 'OWNER' ||
        (existing.user.role === 'EMPLOYEE' && (!input.role || input.role === 'EMPLOYEE')),
      'Only owners can modify privileged accounts.',
      403,
    );
    assert(
      existing.userId !== req.user!.id ||
        (input.isActive !== false && (!input.role || input.role === req.user!.role)),
      'You cannot deactivate or change your own role.',
    );
    if (
      existing.user.role === 'OWNER' &&
      (input.isActive === false || (input.role && input.role !== 'OWNER'))
    ) {
      assert(
        (await tx.user.count({
          where: { stationId: req.user!.stationId, role: 'OWNER', isActive: true },
        })) > 1,
        'Keep at least one active owner.',
      );
    }
    if (input.isActive === false) {
      const pendingHandover = await tx.handover.findFirst({
        where: {
          incomingEmployeeId: existing.id,
          status: 'PENDING',
          shift: { stationId: req.user!.stationId },
        },
        select: { id: true },
      });
      assert(
        !pendingHandover,
        'Resolve the employee’s pending incoming handovers before deactivating their account.',
        409,
      );
    }
    const employee = await tx.employee.update({
      where: { id: existing.id },
      data: {
        employeeCode: input.employeeCode,
        phone: input.phone,
        position: input.position,
        notes: input.notes,
        startDate: input.startDate ? new Date(input.startDate) : undefined,
        user: {
          update: {
            fullName: input.fullName,
            username: input.username,
            email: input.email !== undefined ? input.email || null : undefined,
            role: input.role,
            isActive: input.isActive,
            ...((input.role && input.role !== existing.user.role) || input.isActive === false
              ? { sessionVersion: { increment: 1 } }
              : {}),
          },
        },
      },
      include: { user: { select: userSelect } },
    });
    await audit(
      tx,
      req.user!,
      input.role && input.role !== existing.user.role ? 'ROLE_CHANGED' : 'EMPLOYEE_UPDATED',
      'Employee',
      employee.id,
      existing,
      employee,
    );
    return employee;
  });
  res.json(row);
});
employeesRouter.post('/:id/reset-password', async (req, res) => {
  const { password } = z.object({ password: passwordSchema }).parse(req.body);
  const passwordHash = await bcrypt.hash(password, 12);
  await transaction(async (tx) => {
    const employee = await tx.employee.findFirst({
      where: { id: String(req.params.id), stationId: req.user!.stationId },
      include: { user: true },
    });
    assert(employee, 'Employee not found.', 404);
    assert(
      req.user!.role === 'OWNER' || employee.user.role === 'EMPLOYEE',
      'Only owners can reset privileged accounts.',
      403,
    );
    assert(employee.userId !== req.user!.id, 'Use Change password for your own account.');
    await tx.user.update({
      where: { id: employee.userId },
      data: { passwordHash, mustChangePassword: true, sessionVersion: { increment: 1 } },
    });
    await audit(tx, req.user!, 'PASSWORD_RESET', 'Employee', employee.id);
    await notify(
      tx,
      employee.userId,
      'Your password was reset',
      'Change the temporary password at your next sign-in.',
      '/profile',
    );
  });
  res.json({ message: 'Password reset. The employee must change it at next login.' });
});
