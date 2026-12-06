import { Router } from 'express';
import { prisma } from '../../db.js';
import { stationSaleScope } from '../sales/sales.shared.js';

export const searchRouter = Router();
searchRouter.get('/', async (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 100) : '';
  if (q.length < 2) {
    res.json([]);
    return;
  }
  const user = req.user!;
  const [tasks, incidents, shifts, employees, sales] = await Promise.all([
    prisma.task.findMany({
      where: {
        stationId: user.stationId,
        title: { contains: q },
        ...(user.role === 'EMPLOYEE'
          ? { assignments: { some: { employeeId: user.employeeId || '' } } }
          : {}),
      },
      take: 4,
    }),
    prisma.incident.findMany({
      where: {
        stationId: user.stationId,
        title: { contains: q },
        ...(user.role === 'EMPLOYEE'
          ? {
              OR: [
                { employeeId: user.employeeId || '' },
                { assignedEmployeeId: user.employeeId || '' },
              ],
            }
          : {}),
      },
      take: 4,
    }),
    user.role === 'EMPLOYEE'
      ? []
      : prisma.shift.findMany({
          where: {
            stationId: user.stationId,
            name: { contains: q },
          },
          orderBy: { startsAt: 'desc' },
          take: 4,
        }),
    user.role === 'EMPLOYEE'
      ? []
      : prisma.employee.findMany({
          where: {
            stationId: user.stationId,
            user: {
              fullName: { contains: q },
              ...(user.role === 'MANAGER' ? { role: { not: 'OWNER' as const } } : {}),
            },
          },
          include: { user: { select: { fullName: true } } },
          take: 4,
        }),
    prisma.sale.findMany({
      where: {
        ...stationSaleScope(user.stationId),
        reference: { contains: q },
        ...(user.role === 'EMPLOYEE' ? { employeeId: user.employeeId || '' } : {}),
      },
      take: 4,
    }),
  ]);
  res.json([
    ...tasks.map((t) => ({
      label: t.title,
      description: `Task · ${t.status.toLowerCase().replaceAll('_', ' ')}`,
      link: '/tasks',
    })),
    ...incidents.map((i) => ({
      label: i.title,
      description: `Incident · ${i.status.toLowerCase()}`,
      link: '/incidents',
    })),
    ...shifts.map((s) => ({
      label: s.name,
      description: `Shift archive · ${s.startsAt.toISOString().slice(0, 10)}`,
      link: '/shifts',
    })),
    ...employees.map((e) => ({
      label: e.user.fullName,
      description: e.position,
      link: '/employees',
    })),
    ...sales.map((s) => ({ label: s.reference, description: 'Fuel transaction', link: '/sales' })),
  ]);
});
