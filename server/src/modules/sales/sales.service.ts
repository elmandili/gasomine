import { randomUUID } from 'node:crypto';
import type { PaymentMethod, Prisma } from '@prisma/client';
import { prisma, transaction } from '../../db.js';
import type { AuthUser } from '../../types.js';
import { audit, notifyManagers } from '../../utils/audit.js';
import { cashBalance } from '../../utils/cash.js';
import { assert } from '../../utils/errors.js';
import { decimal, liters, saleTotal } from '../../utils/precision.js';
import {
  permitsStockChange,
  stationTank,
  tankLedgerInclude,
  theoreticalStockMl,
} from '../inventory/inventory.service.js';
import {
  activeAssignedShift,
  actorEmployee,
  pastTimestamp,
  safeEmployeeSelect,
  stationDateRange,
  stationSaleScope,
  storedInteger,
} from './sales.shared.js';

export const saleInclude = {
  fuelType: true,
  tank: true,
  employee: { select: safeEmployeeSelect },
  shift: true,
  reversal: true,
} satisfies Prisma.SaleInclude;

export interface SaleFilters {
  from?: string;
  to?: string;
  employeeId?: string;
  shiftId?: string;
  fuelTypeId?: string;
  paymentMethod?: PaymentMethod;
  search?: string;
}

export async function listSales(actor: AuthUser, filters: SaleFilters = {}) {
  if (actor.role === 'EMPLOYEE') {
    assert(actor.employeeId, 'An employee profile is required.', 403);
    assert(
      !filters.employeeId || filters.employeeId === actor.employeeId,
      'You can only view your own sales.',
      403,
    );
  }
  const range = await stationDateRange(prisma, actor.stationId, filters.from, filters.to);
  const where: Prisma.SaleWhereInput = {
    ...stationSaleScope(actor.stationId),
    employeeId: actor.role === 'EMPLOYEE' ? actor.employeeId! : filters.employeeId,
    shiftId: filters.shiftId,
    fuelTypeId: filters.fuelTypeId,
    paymentMethod: filters.paymentMethod,
    ...(Object.keys(range).length ? { occurredAt: range } : {}),
    ...(filters.search
      ? {
          OR: [
            { reference: { contains: filters.search } },
            { customer: { contains: filters.search } },
            { notes: { contains: filters.search } },
            { employee: { user: { fullName: { contains: filters.search } } } },
          ],
        }
      : {}),
  };
  return prisma.sale.findMany({
    where,
    include: saleInclude,
    orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
  });
}

export async function previewSale(actor: AuthUser, input: { fuelTypeId: string; liters: string }) {
  const fuelType = await prisma.fuelType.findFirst({
    where: { id: input.fuelTypeId, stationId: actor.stationId, isActive: true },
  });
  assert(fuelType, 'Active fuel type not found.', 404);
  const volumeMl = storedInteger(liters(input.liters), 'Sale quantity');
  assert(volumeMl > 0, 'Sale quantity must be greater than zero.');
  const totalMinor = storedInteger(
    saleTotal(volumeMl, fuelType.currentPriceTenThousandths),
    'Sale total',
  );
  assert(totalMinor > 0, 'This quantity is too small to produce a positive sale total.');
  return { volumeMl, unitPriceTenThousandths: fuelType.currentPriceTenThousandths, totalMinor };
}

export interface SaleInput {
  fuelTypeId: string;
  tankId?: string;
  liters: string;
  shiftId?: string;
  paymentMethod: PaymentMethod;
  occurredAt?: string;
  customer?: string;
  notes?: string;
  expectedPriceTenThousandths?: number;
}

export function createSale(actor: AuthUser, input: SaleInput) {
  return transaction(async (tx) => {
    const employee = await actorEmployee(tx, actor);
    const occurredAt = pastTimestamp(input.occurredAt);
    // Optional only for legacy integrations. Normal sales have no shift or attendance gate.
    if (input.shiftId) await activeAssignedShift(tx, actor, input.shiftId, occurredAt);
    const fuelType = await tx.fuelType.findFirst({
      where: { id: input.fuelTypeId, stationId: actor.stationId, isActive: true },
    });
    assert(fuelType, 'Active fuel type not found.', 404);
    const price = fuelType.currentPriceTenThousandths;
    assert(
      input.expectedPriceTenThousandths === undefined ||
        input.expectedPriceTenThousandths === price,
      'The fuel price changed. Refresh the price preview and confirm the sale again.',
      409,
    );
    const volumeMl = storedInteger(liters(input.liters), 'Sale quantity');
    assert(volumeMl > 0, 'Sale quantity must be greater than zero.');
    const totalMinor = storedInteger(saleTotal(volumeMl, price), 'Sale total');
    assert(totalMinor > 0, 'This quantity is too small to produce a positive sale total.');
    const tanks = await tx.fuelTank.findMany({
      where: {
        stationId: actor.stationId,
        fuelTypeId: fuelType.id,
        isActive: true,
        ...(input.tankId ? { id: input.tankId } : {}),
      },
      include: tankLedgerInclude,
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
    });
    assert(tanks.length > 0, 'No active tank exists for this station and fuel type.', 409);
    const tank = tanks.find(
      (candidate) =>
        theoreticalStockMl(candidate) >= volumeMl &&
        permitsStockChange(candidate, -volumeMl, occurredAt),
    );
    assert(
      tank,
      'No single active tank has sufficient theoretical stock at the sale timestamp and throughout its ledger.',
      409,
    );
    const stockBefore = theoreticalStockMl(tank);
    const stockAfter = stockBefore - volumeMl;
    const sale = await tx.sale.create({
      data: {
        reference: `SALE-${randomUUID().toUpperCase()}`,
        employeeId: employee.id,
        shiftId: input.shiftId,
        fuelTypeId: fuelType.id,
        tankId: tank.id,
        volumeMl,
        unitPriceTenThousandths: price,
        totalMinor,
        paymentMethod: input.paymentMethod,
        occurredAt,
        customer: input.customer || null,
        notes: input.notes ?? '',
      },
      include: saleInclude,
    });
    await audit(tx, actor, 'CREATE', 'Sale', sale.id, undefined, {
      ...sale,
      theoreticalStockMl: stockAfter,
      stockIsTheoretical: true,
    });
    if (stockAfter <= tank.minimumStockMl)
      await notifyManagers(
        tx,
        actor.stationId,
        'Low theoretical fuel stock',
        `${tank.name} is at or below its minimum theoretical stock. Verify physically before reordering.`,
        '/inventory',
      );
    return sale;
  });
}

export function reverseSale(actor: AuthUser, id: string, reason: string) {
  return transaction(async (tx) => {
    const before = await tx.sale.findFirst({
      where: {
        id,
        ...stationSaleScope(actor.stationId),
      },
      include: saleInclude,
    });
    assert(before, 'Sale not found.', 404);
    assert(!before.reversal, 'This sale has already been reversed.', 409);
    // Preserve historical closing snapshots; standalone sales have no shift cash ledger.
    if (before.shift) {
      assert(
        before.shift.status === 'ACTIVE' && before.shift.openedAt && !before.shift.closedAt,
        'Only a sale in its original active shift can be reversed. Closed-shift corrections are not supported.',
        409,
      );
      if (before.paymentMethod === 'CASH') {
        const availableCashMinor = await cashBalance(tx, before.shift.id);
        assert(
          availableCashMinor >= before.totalMinor,
          'The till has insufficient available cash to refund this sale. A reversal cannot make the shift cash balance negative.',
          409,
        );
      }
    }
    const tank = await stationTank(tx, actor.stationId, before.tankId);
    const stockAfter = theoreticalStockMl(tank) + before.volumeMl;
    assert(
      stockAfter <= tank.capacityMl,
      'This reversal would exceed tank capacity. Reconcile the physical stock with a reasoned inventory adjustment first.',
      409,
    );
    assert(
      permitsStockChange(tank, before.volumeMl, new Date()),
      'This reversal would invalidate the inventory ledger.',
      409,
    );
    const reversal = await tx.saleReversal.create({
      data: {
        saleId: id,
        reason,
        reversedById: actor.id,
        refundFromShiftId: before.shiftId,
      },
    });
    const sale = { ...before, reversal };
    await audit(tx, actor, 'REVERSE', 'Sale', id, before, sale, reason);
    await notifyManagers(
      tx,
      actor.stationId,
      'Sale reversed',
      `${before.reference} was reversed: ${reason}`,
      '/sales',
    );
    return sale;
  });
}

/** Quote every cell and neutralize spreadsheet formulas even after leading whitespace/control characters. */
export function csvCell(value: unknown): string {
  let text = value === null || value === undefined ? '' : String(value);
  if (/^[\s\u0000-\u001f\u007f\uFEFF]*[=+\-@]/.test(text) || /^[\t\r\n]/.test(text))
    text = `'${text}`;
  return `"${text.replaceAll('"', '""')}"`;
}

export async function exportSales(actor: AuthUser, filters: SaleFilters) {
  const sales = await listSales(actor, filters);
  const rows: unknown[][] = [
    [
      'Reference',
      'Occurred at (UTC)',
      'Employee',
      'Fuel type',
      'Tank',
      'Shift',
      'Volume (L)',
      'Unit price',
      'Total',
      'Payment method',
      'Customer',
      'Notes',
      'Status',
      'Reversal reason',
    ],
  ];
  for (const sale of sales)
    rows.push([
      sale.reference,
      sale.occurredAt.toISOString(),
      sale.employee.user.fullName,
      sale.fuelType.name,
      sale.tank.name,
      sale.shift?.name ?? '',
      decimal(sale.volumeMl, 3),
      decimal(sale.unitPriceTenThousandths, 4),
      decimal(sale.totalMinor, 2),
      sale.paymentMethod,
      sale.customer,
      sale.notes,
      sale.reversal ? 'REVERSED' : 'FINALIZED',
      sale.reversal?.reason,
    ]);
  return '\uFEFF' + rows.map((row) => row.map(csvCell).join(',')).join('\r\n') + '\r\n';
}
