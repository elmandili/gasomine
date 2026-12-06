import type { Db } from '../db.js';

/** Physical cash available now. Card/credit/other payments never enter this balance. */
export async function cashBalance(db: Db, shiftId: string): Promise<number> {
  const shift = await db.shift.findUniqueOrThrow({
    where: { id: shiftId },
    select: { openingCashMinor: true },
  });
  const [sales, refunds, expenses, withdrawals] = await Promise.all([
    db.sale.aggregate({ where: { shiftId, paymentMethod: 'CASH' }, _sum: { totalMinor: true } }),
    db.sale.aggregate({
      where: { shiftId, paymentMethod: 'CASH', reversal: { isNot: null } },
      _sum: { totalMinor: true },
    }),
    db.expense.aggregate({
      where: { shiftId, status: 'APPROVED', paymentMethod: 'CASH', paidFromTill: true },
      _sum: { amountMinor: true },
    }),
    db.cashMovement.aggregate({ where: { shiftId }, _sum: { amountMinor: true } }),
  ]);
  return (
    shift.openingCashMinor +
    (sales._sum.totalMinor || 0) -
    (refunds._sum.totalMinor || 0) -
    (expenses._sum.amountMinor || 0) -
    (withdrawals._sum.amountMinor || 0)
  );
}
