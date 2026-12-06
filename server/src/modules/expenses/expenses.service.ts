import type { PaymentMethod, Prisma } from '@prisma/client';
import { prisma, transaction, type Db } from '../../db.js';
import type { AuthUser } from '../../types.js';
import { audit, notify, notifyManagers } from '../../utils/audit.js';
import { cashBalance } from '../../utils/cash.js';
import { assert } from '../../utils/errors.js';
import { money } from '../../utils/precision.js';
import {
  activeAssignedShift,
  actorEmployee,
  pastTimestamp,
  safeEmployeeSelect,
  stationDateRange,
  storedInteger,
  validInternalImage,
} from '../sales/sales.shared.js';

// Must match the public settings defaults when the station has no custom setting.
export const defaultExpenseCategories = [
  'Cleaning supplies',
  'Maintenance',
  'Equipment',
  'Transportation',
  'Other',
];
export const expenseInclude = {
  employee: { select: safeEmployeeSelect },
  shift: true,
  approval: true,
} satisfies Prisma.ExpenseInclude;

export async function expenseCategories(tx: Db, stationId: string): Promise<string[]> {
  const setting = await tx.appSetting.findUnique({
    where: { stationId_key: { stationId, key: 'expenseCategories' } },
  });
  if (!setting) return [...defaultExpenseCategories];
  let categories: unknown;
  try {
    categories = JSON.parse(setting.value);
  } catch {
    assert(false, 'Expense categories are not configured correctly.', 500);
  }
  assert(
    Array.isArray(categories) &&
      categories.length > 0 &&
      categories.every((value) => typeof value === 'string' && value.trim().length > 0),
    'Expense categories are not configured correctly.',
    500,
  );
  return categories;
}

export interface ExpenseFilters {
  from?: string;
  to?: string;
  status?: 'PENDING' | 'APPROVED' | 'REJECTED';
  category?: string;
  employeeId?: string;
  shiftId?: string;
}
export async function listExpenses(actor: AuthUser, filters: ExpenseFilters = {}) {
  if (actor.role === 'EMPLOYEE') {
    assert(actor.employeeId, 'An employee profile is required.', 403);
    assert(
      !filters.employeeId || filters.employeeId === actor.employeeId,
      'You can only view your own expenses.',
      403,
    );
  }
  const range = await stationDateRange(prisma, actor.stationId, filters.from, filters.to);
  return prisma.expense.findMany({
    where: {
      stationId: actor.stationId,
      employeeId: actor.role === 'EMPLOYEE' ? actor.employeeId! : filters.employeeId,
      status: filters.status,
      category: filters.category,
      shiftId: filters.shiftId,
      ...(Object.keys(range).length ? { spentAt: range } : {}),
    },
    include: expenseInclude,
    orderBy: [{ spentAt: 'desc' }, { id: 'desc' }],
  });
}

export interface ExpenseInput {
  category: string;
  description: string;
  amount: string;
  paymentMethod: PaymentMethod;
  paidFromTill: boolean;
  spentAt: string;
  shiftId?: string;
  receiptImage?: string;
}
export function createExpense(actor: AuthUser, input: ExpenseInput) {
  return transaction(async (tx) => {
    const employee = await actorEmployee(tx, actor);
    const categories = await expenseCategories(tx, actor.stationId);
    assert(
      categories.includes(input.category),
      'Choose an expense category configured for this station.',
    );
    const amountMinor = storedInteger(money(input.amount), 'Expense amount');
    assert(amountMinor > 0, 'Expense amount must be greater than zero.');
    const spentAt = pastTimestamp(input.spentAt);
    validInternalImage(input.receiptImage, actor);
    if (input.paidFromTill) {
      assert(input.paymentMethod === 'CASH', 'Expenses paid from the till must use CASH.');
      assert(input.shiftId, 'Expenses paid from the till require an active assigned shift.');
    }
    if (input.shiftId) await activeAssignedShift(tx, actor, input.shiftId, spentAt);
    const expense = await tx.expense.create({
      data: {
        stationId: actor.stationId,
        employeeId: employee.id,
        shiftId: input.shiftId,
        category: input.category,
        description: input.description,
        amountMinor,
        paymentMethod: input.paymentMethod,
        paidFromTill: input.paidFromTill,
        spentAt,
        receiptImage: input.receiptImage,
      },
      include: expenseInclude,
    });
    await audit(tx, actor, 'SUBMIT', 'Expense', expense.id, undefined, expense);
    await notifyManagers(
      tx,
      actor.stationId,
      'Expense awaiting review',
      `${actor.fullName} submitted an expense for ${input.category}.${input.paidFromTill ? ' Review it before closing the shift.' : ''}`,
      '/expenses',
    );
    return expense;
  });
}

export function reviewExpense(
  actor: AuthUser,
  id: string,
  input: { status: 'APPROVED' | 'REJECTED'; reason?: string },
) {
  return transaction(async (tx) => {
    const before = await tx.expense.findFirst({
      where: { id, stationId: actor.stationId },
      include: expenseInclude,
    });
    assert(before, 'Expense not found.', 404);
    assert(
      before.status === 'PENDING' && !before.approval,
      'This expense has already been reviewed.',
      409,
    );
    assert(
      input.status !== 'APPROVED' || before.employee.userId !== actor.id,
      'You cannot approve your own expense.',
      403,
    );
    assert(
      input.status !== 'REJECTED' || (input.reason && input.reason.trim().length >= 3),
      'Provide a reason for rejecting the expense.',
    );
    if (input.status === 'APPROVED' && before.paidFromTill) {
      assert(
        before.paymentMethod === 'CASH' && before.shift,
        'This till expense does not have a valid cash shift.',
        409,
      );
      assert(
        before.shift.stationId === actor.stationId &&
          before.shift.status === 'ACTIVE' &&
          before.shift.openedAt &&
          !before.shift.closedAt,
        'A till expense cannot be approved after its shift has closed or stopped being active.',
        409,
      );
      assert(
        before.spentAt >= before.shift.openedAt &&
          before.spentAt >= before.shift.startsAt &&
          before.spentAt <= before.shift.endsAt,
        'This expense timestamp is outside its open shift.',
        409,
      );
      const availableCashMinor = await cashBalance(tx, before.shift.id);
      assert(
        availableCashMinor >= before.amountMinor,
        'The till has insufficient available cash to approve this expense. Approval cannot make the shift cash balance negative.',
        409,
      );
    }
    const expense = await tx.expense.update({
      where: { id },
      data: {
        status: input.status,
        approval: {
          create: { reviewedById: actor.id, status: input.status, reason: input.reason ?? '' },
        },
      },
      include: expenseInclude,
    });
    await audit(
      tx,
      actor,
      input.status === 'APPROVED' ? 'APPROVE' : 'REJECT',
      'Expense',
      id,
      before,
      expense,
      input.reason,
    );
    await notify(
      tx,
      before.employee.userId,
      `Expense ${input.status.toLowerCase()}`,
      `${before.description}${input.reason ? ` — ${input.reason}` : ''}`,
      '/expenses',
    );
    return expense;
  });
}
