import { prisma } from '../../db.js';
import type { AuthUser } from '../../types.js';
import { dayKey, zonedMidnight } from '../../utils/time.js';
import { inventorySnapshot } from '../inventory/inventory.service.js';
import { stationSaleScope } from '../sales/sales.shared.js';

export async function dashboard(
  user: AuthUser,
  date: string | undefined,
  period: 'week' | 'month',
) {
  const station = await prisma.station.findUniqueOrThrow({ where: { id: user.stationId } });
  const selected = date || dayKey(new Date(), station.timezone);
  const day = new Date(`${selected}T12:00:00Z`);
  const keyAt = (offset: number) =>
    new Date(day.getTime() + offset * 86_400_000).toISOString().slice(0, 10);
  const start = zonedMidnight(selected, station.timezone);
  const end = zonedMidnight(keyAt(1), station.timezone);
  const prior = zonedMidnight(keyAt(-1), station.timezone);
  const days = period === 'month' ? 30 : 7;
  const trendStart = zonedMidnight(keyAt(1 - days), station.timezone);
  const base = { ...stationSaleScope(user.stationId), reversal: null } as const;
  const [
    sales,
    previousSales,
    expenses,
    activeEmployees,
    onDuty,
    pendingTasks,
    pendingExpenses,
    incidents,
    closedShifts,
    inventory,
    recentActivity,
    upcomingShifts,
  ] = await Promise.all([
    prisma.sale.findMany({
      where: { ...base, occurredAt: { gte: trendStart, lt: end } },
      include: {
        fuelType: true,
        employee: { include: { user: { select: { id: true, fullName: true } } } },
        shift: { select: { id: true, name: true } },
      },
      orderBy: { occurredAt: 'desc' },
    }),
    prisma.sale.findMany({
      where: { ...base, occurredAt: { gte: prior, lt: start } },
      select: { totalMinor: true, volumeMl: true },
    }),
    prisma.expense.findMany({
      where: {
        stationId: user.stationId,
        status: 'APPROVED',
        spentAt: { gte: trendStart, lt: end },
      },
      select: { spentAt: true, amountMinor: true },
    }),
    prisma.employee.count({
      where: { stationId: user.stationId, user: { isActive: true, role: { not: 'OWNER' } } },
    }),
    prisma.attendance.findMany({
      where: { employee: { stationId: user.stationId }, clockOut: null },
      include: {
        employee: { include: { user: { select: { id: true, fullName: true, role: true } } } },
        shift: true,
        breaks: true,
      },
      orderBy: { clockIn: 'asc' },
    }),
    prisma.task.count({
      where: { stationId: user.stationId, status: { notIn: ['COMPLETED', 'CANCELLED'] } },
    }),
    prisma.expense.count({ where: { stationId: user.stationId, status: 'PENDING' } }),
    prisma.incident.findMany({
      where: { stationId: user.stationId, status: { in: ['OPEN', 'IN_PROGRESS'] } },
      orderBy: { createdAt: 'desc' },
    }),
    prisma.shift.findMany({
      where: { stationId: user.stationId, closedAt: { gte: start, lt: end } },
      select: { discrepancyMinor: true, discrepancyExplanation: true },
    }),
    inventorySnapshot(prisma, user.stationId),
    prisma.auditLog.findMany({
      where: { stationId: user.stationId },
      select: {
        id: true,
        action: true,
        entityType: true,
        entityId: true,
        createdAt: true,
        user: { select: { fullName: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 8,
    }),
    prisma.shift.findMany({
      where: { stationId: user.stationId, status: 'SCHEDULED', endsAt: { gte: new Date() } },
      include: {
        assignments: {
          include: { employee: { include: { user: { select: { fullName: true } } } } },
        },
      },
      orderBy: { startsAt: 'asc' },
      take: 3,
    }),
  ]);
  const daily = sales.filter((s) => s.occurredAt >= start && s.occurredAt < end);
  const payments = (['CASH', 'CARD', 'CREDIT', 'OTHER'] as const).map((name) => ({
    name,
    valueMinor: daily
      .filter((s) => s.paymentMethod === name)
      .reduce((sum, s) => sum + s.totalMinor, 0),
    count: daily.filter((s) => s.paymentMethod === name).length,
  }));
  const revenueMinor = daily.reduce((sum, s) => sum + s.totalMinor, 0);
  const fuelTypes = await prisma.fuelType.findMany({
    where: { stationId: user.stationId },
    orderBy: { name: 'asc' },
  });
  const fuelSales = fuelTypes.map((f) => {
    const matching = daily.filter((s) => s.fuelTypeId === f.id);
    const total = matching.reduce((sum, s) => sum + s.totalMinor, 0);
    return {
      id: f.id,
      name: f.name,
      color: f.color,
      revenueMinor: total,
      volumeMl: matching.reduce((sum, s) => sum + s.volumeMl, 0),
      percentage: revenueMinor ? Math.round((total / revenueMinor) * 1000) / 10 : 0,
    };
  });
  const revenueTrend = Array.from({ length: days }, (_, index) => {
    const key = keyAt(index + 1 - days);
    const matching = sales.filter((s) => dayKey(s.occurredAt, station.timezone) === key);
    return {
      date: key,
      label: new Intl.DateTimeFormat('en', {
        timeZone: 'UTC',
        ...(period === 'week'
          ? { weekday: 'short' as const }
          : { month: 'short' as const, day: 'numeric' as const }),
      }).format(new Date(`${key}T12:00:00Z`)),
      revenueMinor: matching.reduce((sum, s) => sum + s.totalMinor, 0),
      volumeMl: matching.reduce((sum, s) => sum + s.volumeMl, 0),
      expensesMinor: expenses
        .filter((e) => dayKey(e.spentAt, station.timezone) === key)
        .reduce((sum, e) => sum + e.amountMinor, 0),
    };
  });
  const discrepancyMinor = closedShifts.reduce((sum, s) => sum + (s.discrepancyMinor || 0), 0);
  const alerts: { title: string; message: string; priority: string; link: string }[] = [];
  for (const tank of inventory)
    if (tank.theoreticalStockMl <= tank.minimumStockMl)
      alerts.push({
        title: `${tank.fuelType.name} running low`,
        message: `${tank.name} is below its estimated stock threshold. Arrange a delivery and verify the physical level.`,
        priority: 'HIGH',
        link: '/inventory',
      });
  for (const incident of incidents
    .filter((i) => i.priority === 'CRITICAL' || i.priority === 'HIGH')
    .slice(0, 2))
    alerts.push({
      title: incident.title,
      message:
        incident.priority === 'CRITICAL'
          ? 'Critical safety issue — immediate attention required.'
          : 'An operational incident needs your attention.',
      priority: incident.priority,
      link: '/incidents',
    });
  if (pendingExpenses)
    alerts.push({
      title: `${pendingExpenses} expenses awaiting approval`,
      message: 'Review submitted expenses and approve or reject each claim.',
      priority: 'MEDIUM',
      link: '/expenses',
    });
  if (
    closedShifts.some(
      (s) => Math.abs(s.discrepancyMinor || 0) > station.cashDiscrepancyThresholdMinor,
    )
  )
    alerts.push({
      title: 'Cash discrepancy requires review',
      message: 'A closed shift exceeded the configured discrepancy threshold.',
      priority: 'HIGH',
      link: '/shifts',
    });
  return {
    station,
    date: selected,
    stats: {
      revenueMinor,
      volumeMl: daily.reduce((sum, s) => sum + s.volumeMl, 0),
      transactions: daily.length,
      activeEmployees,
      onShift: onDuty.length,
      pendingTasks,
      pendingExpenses,
      openIncidents: incidents.length,
      discrepancyMinor,
      cashMinor: payments[0].valueMinor,
      cardMinor: payments[1].valueMinor,
      creditMinor: payments[2].valueMinor,
      otherMinor: payments[3].valueMinor,
      expensesMinor: expenses
        .filter((e) => e.spentAt >= start)
        .reduce((sum, e) => sum + e.amountMinor, 0),
    },
    previous: {
      revenueMinor: previousSales.reduce((s, r) => s + r.totalMinor, 0),
      volumeMl: previousSales.reduce((s, r) => s + r.volumeMl, 0),
      transactions: previousSales.length,
    },
    revenueTrend,
    fuelSales,
    payments,
    inventory,
    recentSales: daily.slice(0, 6),
    onDuty,
    recentActivity,
    alerts,
    upcomingShifts,
  };
}
