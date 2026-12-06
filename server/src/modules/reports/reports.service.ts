import { prisma } from '../../db.js';
import type { AuthUser } from '../../types.js';
import { dateRange, dayKey } from '../../utils/time.js';
import { decimal } from '../../utils/precision.js';
import type { ReportColumn } from '../../utils/csv.js';
import { inventorySnapshot } from '../inventory/inventory.service.js';
import { stationSaleScope } from '../sales/sales.shared.js';

export const reportTypes = [
  'daily',
  'weekly',
  'monthly',
  'fuel',
  'attendance',
  'shifts',
  'cash',
  'expenses',
  'inventory',
  'incidents',
  'tasks',
] as const;
export type ReportType = (typeof reportTypes)[number];
const titles: Record<ReportType, string> = {
  daily: 'Daily sales report',
  weekly: 'Weekly sales report',
  monthly: 'Monthly sales report',
  fuel: 'Fuel sales report',
  attendance: 'Employee attendance report',
  shifts: 'Historical shift report',
  cash: 'Historical shift cash report',
  expenses: 'Operating expense report',
  inventory: 'Fuel inventory report',
  incidents: 'Incident report',
  tasks: 'Task completion report',
};
export async function report(user: AuthUser, type: ReportType, from?: string, to?: string) {
  const station = await prisma.station.findUniqueOrThrow({ where: { id: user.stationId } });
  const range = dateRange(from, to, station.timezone);
  const saleWhere = {
    ...stationSaleScope(user.stationId),
    occurredAt: range,
    reversal: null,
  } as const;
  const [sales, expensesSum, deliveriesSum] = await Promise.all([
    prisma.sale.findMany({
      where: saleWhere,
      include: { fuelType: true },
      orderBy: { occurredAt: 'asc' },
    }),
    prisma.expense.aggregate({
      where: { stationId: user.stationId, status: 'APPROVED', spentAt: range },
      _sum: { amountMinor: true },
    }),
    prisma.fuelDelivery.aggregate({
      where: { tank: { stationId: user.stationId }, deliveredAt: range },
      _sum: { costMinor: true },
    }),
  ]);
  const summary = {
    revenueMinor: sales.reduce((sum, s) => sum + s.totalMinor, 0),
    operatingExpensesMinor: expensesSum._sum.amountMinor || 0,
    fuelPurchasesMinor: deliveriesSum._sum.costMinor || 0,
    grossProfitMinor: null,
    netProfitMinor: null,
  };
  let columns: ReportColumn[] = [];
  let rows: Record<string, string | number>[] = [];
  const formatDate = (d: Date | null) =>
    d
      ? new Intl.DateTimeFormat('en-GB', {
          timeZone: station.timezone,
          dateStyle: 'medium',
          timeStyle: 'short',
        }).format(d)
      : '—';
  let note =
    'Revenue is not profit. Fuel purchases are cash outlays, not cost of fuel sold. Gross and net profit are unavailable without opening-inventory valuation, fuel cost allocation, and all operating costs.';
  if (['daily', 'weekly', 'monthly'].includes(type)) {
    columns = [
      { key: 'period', label: 'Period' },
      { key: 'transactions', label: 'Transactions' },
      { key: 'liters', label: 'Volume (L)' },
      { key: 'revenue', label: `Revenue (${station.currency})` },
      { key: 'cash', label: 'Cash' },
      { key: 'card', label: 'Card' },
      { key: 'credit', label: 'Credit' },
      { key: 'other', label: 'Other' },
    ];
    const groups = new Map<string, typeof sales>();
    for (const s of sales) {
      let key = dayKey(s.occurredAt, station.timezone);
      if (type === 'monthly') key = key.slice(0, 7);
      if (type === 'weekly') {
        const d = new Date(`${key}T12:00:00Z`);
        d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
        key = `Week of ${d.toISOString().slice(0, 10)}`;
      }
      groups.set(key, [...(groups.get(key) || []), s]);
    }
    rows = [...groups].map(([period, records]) => ({
      period,
      transactions: records.length,
      liters: decimal(
        records.reduce((n, s) => n + s.volumeMl, 0),
        3,
      ),
      revenue: decimal(
        records.reduce((n, s) => n + s.totalMinor, 0),
        2,
      ),
      ...Object.fromEntries(
        ['CASH', 'CARD', 'CREDIT', 'OTHER'].map((method) => [
          method.toLowerCase(),
          decimal(
            records.filter((s) => s.paymentMethod === method).reduce((n, s) => n + s.totalMinor, 0),
            2,
          ),
        ]),
      ),
    }));
  } else if (type === 'fuel') {
    columns = [
      { key: 'fuel', label: 'Fuel type' },
      { key: 'transactions', label: 'Transactions' },
      { key: 'liters', label: 'Volume (L)' },
      { key: 'revenue', label: `Revenue (${station.currency})` },
    ];
    const fuels = await prisma.fuelType.findMany({ where: { stationId: user.stationId } });
    rows = fuels.map((f) => {
      const records = sales.filter((s) => s.fuelTypeId === f.id);
      return {
        fuel: f.name,
        transactions: records.length,
        liters: decimal(
          records.reduce((n, s) => n + s.volumeMl, 0),
          3,
        ),
        revenue: decimal(
          records.reduce((n, s) => n + s.totalMinor, 0),
          2,
        ),
      };
    });
  } else if (type === 'attendance') {
    columns = [
      { key: 'employee', label: 'Employee' },
      { key: 'clockIn', label: 'Clock in' },
      { key: 'clockOut', label: 'Clock out' },
      { key: 'workMinutes', label: 'Work minutes' },
      { key: 'breakMinutes', label: 'Break minutes' },
      { key: 'overtime', label: 'Overtime minutes' },
      { key: 'late', label: 'Late' },
    ];
    const records = await prisma.attendance.findMany({
      where: { employee: { stationId: user.stationId }, clockIn: range },
      include: { employee: { include: { user: { select: { fullName: true } } } } },
      orderBy: { clockIn: 'desc' },
    });
    rows = records.map((a) => ({
      employee: a.employee.user.fullName,
      clockIn: formatDate(a.clockIn),
      clockOut: formatDate(a.clockOut),
      workMinutes: a.workMinutes,
      breakMinutes: a.breakMinutes,
      overtime: a.overtimeMinutes,
      late: a.isLate ? 'Yes' : 'No',
    }));
    note =
      'Work minutes exclude recorded breaks. Active records are not finalized. Operational statistics are objective records, not employee performance scores.';
  } else if (type === 'shifts' || type === 'cash') {
    const records = await prisma.shift.findMany({
      where: { stationId: user.stationId, startsAt: range },
      include: {
        responsibleEmployee: { include: { user: { select: { fullName: true } } } },
        sales: { include: { reversal: true } },
        expenses: true,
        cashMovements: true,
      },
      orderBy: { startsAt: 'desc' },
    });
    columns =
      type === 'cash'
        ? [
            { key: 'shift', label: 'Shift' },
            { key: 'date', label: 'Opened / scheduled' },
            { key: 'status', label: 'Status' },
            { key: 'openingCash', label: 'Opening cash' },
            { key: 'cashSales', label: 'Cash sales' },
            { key: 'refunds', label: 'Cash refunds' },
            { key: 'expenses', label: 'Till expenses' },
            { key: 'withdrawals', label: 'Withdrawals' },
            { key: 'expectedCash', label: 'Expected cash' },
            { key: 'actualCash', label: 'Counted cash' },
            { key: 'discrepancy', label: 'Discrepancy' },
            { key: 'explanation', label: 'Explanation' },
          ]
        : [
            { key: 'shift', label: 'Shift' },
            { key: 'date', label: 'Scheduled start' },
            { key: 'employee', label: 'Responsible employee' },
            { key: 'status', label: 'Status' },
            { key: 'transactions', label: 'Net transactions' },
            { key: 'revenue', label: `Revenue (${station.currency})` },
            { key: 'liters', label: 'Volume (L)' },
            { key: 'discrepancy', label: 'Cash discrepancy' },
          ];
    rows = records.map((s) => {
      const net = s.sales.filter((sale) => !sale.reversal);
      const cashSales = s.sales
        .filter((sale) => sale.paymentMethod === 'CASH')
        .reduce((n, sale) => n + sale.totalMinor, 0);
      const refunds = s.sales
        .filter((sale) => sale.paymentMethod === 'CASH' && sale.reversal)
        .reduce((n, sale) => n + sale.totalMinor, 0);
      const expenses = s.expenses
        .filter((e) => e.status === 'APPROVED' && e.paymentMethod === 'CASH' && e.paidFromTill)
        .reduce((n, e) => n + e.amountMinor, 0);
      const withdrawals = s.cashMovements.reduce((n, c) => n + c.amountMinor, 0);
      const expected =
        s.expectedCashMinor ?? s.openingCashMinor + cashSales - refunds - expenses - withdrawals;
      return {
        shift: s.name,
        date: formatDate(s.openedAt || s.startsAt),
        employee: s.responsibleEmployee?.user.fullName || '—',
        status: s.status,
        transactions: net.length,
        revenue: decimal(
          net.reduce((n, sale) => n + sale.totalMinor, 0),
          2,
        ),
        liters: decimal(
          net.reduce((n, sale) => n + sale.volumeMl, 0),
          3,
        ),
        openingCash: decimal(s.openingCashMinor, 2),
        cashSales: decimal(cashSales, 2),
        refunds: decimal(refunds, 2),
        expenses: decimal(expenses, 2),
        withdrawals: decimal(withdrawals, 2),
        expectedCash: decimal(expected, 2),
        actualCash: s.actualCashMinor === null ? '—' : decimal(s.actualCashMinor, 2),
        discrepancy: s.discrepancyMinor === null ? '—' : decimal(s.discrepancyMinor, 2),
        explanation: s.discrepancyExplanation || '—',
      };
    });
    note = `Historical shift records only; independent sales are included in sales reports, not this legacy cash ledger. Amounts in ${station.currency}. Expected cash = opening cash + cash sales − cash refunds − approved till-paid cash expenses − withdrawals. Card payments never enter the physical cash calculation. Completed shifts use their persisted closing snapshots.`;
  } else if (type === 'expenses') {
    columns = [
      { key: 'date', label: 'Expense date' },
      { key: 'employee', label: 'Submitted by' },
      { key: 'category', label: 'Category' },
      { key: 'description', label: 'Description' },
      { key: 'amount', label: `Amount (${station.currency})` },
      { key: 'method', label: 'Payment' },
      { key: 'till', label: 'Paid from till' },
      { key: 'status', label: 'Status' },
    ];
    const records = await prisma.expense.findMany({
      where: { stationId: user.stationId, spentAt: range },
      include: { employee: { include: { user: { select: { fullName: true } } } } },
      orderBy: { spentAt: 'desc' },
    });
    rows = records.map((e) => ({
      date: formatDate(e.spentAt),
      employee: e.employee.user.fullName,
      category: e.category,
      description: e.description,
      amount: decimal(e.amountMinor, 2),
      method: e.paymentMethod,
      till: e.paidFromTill ? 'Yes' : 'No',
      status: e.status,
    }));
    note += ' Summary operating expenses include approved records only.';
  } else if (type === 'inventory') {
    columns = [
      { key: 'tank', label: 'Tank' },
      { key: 'fuel', label: 'Fuel' },
      { key: 'capacity', label: 'Capacity (L)' },
      { key: 'theoretical', label: 'Current theoretical stock (L)' },
      { key: 'measured', label: 'Last measured stock (L)' },
      { key: 'measuredAt', label: 'Last measurement' },
      { key: 'discrepancy', label: 'Measurement discrepancy (L)' },
      { key: 'threshold', label: 'Low-stock threshold (L)' },
    ];
    const records = await inventorySnapshot(prisma, user.stationId);
    rows = records.map((t) => ({
      tank: t.name,
      fuel: t.fuelType.name,
      capacity: decimal(t.capacityMl, 3),
      theoretical: decimal(t.theoreticalStockMl, 3),
      measured: t.latestMeasurement ? decimal(t.latestMeasurement.actualStockMl, 3) : '—',
      measuredAt: formatDate(t.latestMeasurement?.measuredAt || null),
      discrepancy: t.latestMeasurement ? decimal(t.latestMeasurement.discrepancyMl, 3) : '—',
      threshold: decimal(t.minimumStockMl, 3),
    }));
    note =
      'Current snapshot, not a historical reconstruction; date filters apply only to the financial summary above. Theoretical stock = opening stock + deliveries − recorded sales + reversed sales + adjustments. Measurement discrepancies compare actual and theoretical stock at the measurement timestamp. Manual-entry inventory is not verified physical stock.';
  } else if (type === 'incidents') {
    columns = [
      { key: 'date', label: 'Reported incident time' },
      { key: 'title', label: 'Incident' },
      { key: 'category', label: 'Category' },
      { key: 'priority', label: 'Priority' },
      { key: 'status', label: 'Status' },
      { key: 'reporter', label: 'Reported by' },
      { key: 'assigned', label: 'Assigned to' },
      { key: 'resolution', label: 'Resolution' },
    ];
    const records = await prisma.incident.findMany({
      where: { stationId: user.stationId, occurredAt: range },
      include: {
        employee: { include: { user: { select: { fullName: true } } } },
        assignedEmployee: { include: { user: { select: { fullName: true } } } },
      },
      orderBy: { occurredAt: 'desc' },
    });
    rows = records.map((i) => ({
      date: formatDate(i.occurredAt),
      title: i.title,
      category: i.category,
      priority: i.priority,
      status: i.status,
      reporter: i.employee.user.fullName,
      assigned: i.assignedEmployee?.user.fullName || 'Unassigned',
      resolution: i.resolution || '—',
    }));
    note =
      'Critical safety incidents require immediate operational attention; in-app notifications are not an emergency dispatch service.';
  } else {
    columns = [
      { key: 'task', label: 'Task' },
      { key: 'employee', label: 'Assigned employee' },
      { key: 'due', label: 'Deadline' },
      { key: 'priority', label: 'Priority' },
      { key: 'status', label: 'Assignment status' },
      { key: 'completed', label: 'Completed at' },
      { key: 'notes', label: 'Completion notes' },
    ];
    const records = await prisma.task.findMany({
      where: { stationId: user.stationId, createdAt: range },
      include: {
        assignments: {
          include: { employee: { include: { user: { select: { fullName: true } } } } },
        },
        completions: true,
      },
      orderBy: { createdAt: 'desc' },
    });
    rows = records.flatMap((t) =>
      t.assignments.map((a) => {
        const complete = t.completions.find((c) => c.employeeId === a.employeeId);
        return {
          task: t.title,
          employee: a.employee.user.fullName,
          due: formatDate(t.dueAt),
          priority: t.priority,
          status:
            !['COMPLETED', 'CANCELLED'].includes(a.status) && t.dueAt && t.dueAt < new Date()
              ? 'OVERDUE'
              : a.status,
          completed: formatDate(complete?.completedAt || null),
          notes: complete?.notes || a.comment || '—',
        };
      }),
    );
    note =
      'Tasks are filtered by creation date. Status is assignment-specific; overdue is determined from the deadline and current time. These are objective operational statistics.';
  }
  return { title: titles[type], columns, rows, summary, note };
}
