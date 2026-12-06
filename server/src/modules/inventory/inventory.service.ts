import type { Prisma } from '@prisma/client';
import { prisma, transaction, type Db } from '../../db.js';
import type { AuthUser } from '../../types.js';
import { audit, notifyManagers } from '../../utils/audit.js';
import { assert } from '../../utils/errors.js';
import { liters, money } from '../../utils/precision.js';
import { pastTimestamp, storedInteger } from '../sales/sales.shared.js';

export const tankLedgerInclude = {
  fuelType: true,
  deliveries: { orderBy: [{ deliveredAt: 'desc' }, { id: 'desc' }] },
  adjustments: { orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] },
  sales: {
    select: { volumeMl: true, occurredAt: true, reversal: { select: { createdAt: true } } },
  },
} satisfies Prisma.FuelTankInclude;

interface Ledger {
  openingStockMl: number;
  deliveries: { volumeMl: number; deliveredAt: Date }[];
  adjustments: { volumeMl: number; createdAt: Date }[];
  sales: { volumeMl: number; occurredAt: Date; reversal: { createdAt: Date } | null }[];
}

/** Measurement readings never silently change the ledger. Reversals return the original quantity. */
export function theoreticalStockMl(tank: Ledger, asOf?: Date): number {
  const through = (date: Date) => !asOf || date <= asOf;
  let total = BigInt(tank.openingStockMl);
  for (const delivery of tank.deliveries)
    if (through(delivery.deliveredAt)) total += BigInt(delivery.volumeMl);
  for (const sale of tank.sales) {
    if (through(sale.occurredAt)) total -= BigInt(sale.volumeMl);
    if (through(sale.occurredAt) && sale.reversal && through(sale.reversal.createdAt))
      total += BigInt(sale.volumeMl);
  }
  for (const adjustment of tank.adjustments)
    if (through(adjustment.createdAt)) total += BigInt(adjustment.volumeMl);
  assert(
    total <= BigInt(Number.MAX_SAFE_INTEGER) && total >= BigInt(Number.MIN_SAFE_INTEGER),
    'Inventory total exceeds the supported limit.',
  );
  return Number(total);
}

/** Backdated events must also preserve historical bounds, not only today's balance. */
export function permitsStockChange(
  tank: Ledger & { capacityMl: number },
  volumeMl: number,
  at: Date,
): boolean {
  const events = new Map<number, bigint>();
  const add = (date: Date, amount: number) => {
    const time = date.getTime();
    events.set(time, (events.get(time) ?? 0n) + BigInt(amount));
  };
  for (const delivery of tank.deliveries) add(delivery.deliveredAt, delivery.volumeMl);
  for (const adjustment of tank.adjustments) add(adjustment.createdAt, adjustment.volumeMl);
  for (const sale of tank.sales) {
    add(sale.occurredAt, -sale.volumeMl);
    if (sale.reversal) add(sale.reversal.createdAt, sale.volumeMl);
  }
  add(at, volumeMl);
  let balance = BigInt(tank.openingStockMl);
  const capacity = BigInt(tank.capacityMl);
  if (balance < 0n || balance > capacity) return false;
  for (const [, change] of [...events].sort(([a], [b]) => a - b)) {
    balance += change;
    if (balance < 0n || balance > capacity) return false;
  }
  return true;
}

export async function stationTank(tx: Db, stationId: string, tankId: string) {
  const tank = await tx.fuelTank.findFirst({
    where: { id: tankId, stationId },
    include: tankLedgerInclude,
  });
  assert(tank, 'Tank not found.', 404);
  return tank;
}

export async function inventorySnapshot(db: Db, stationId: string) {
  const tanks = await db.fuelTank.findMany({
    where: { stationId },
    include: {
      ...tankLedgerInclude,
      measurements: { orderBy: [{ measuredAt: 'desc' }, { createdAt: 'desc' }], take: 1 },
    },
    orderBy: [{ isActive: 'desc' }, { name: 'asc' }],
  });
  return tanks.map(({ sales, measurements, ...tank }) => ({
    ...tank,
    theoreticalStockMl: theoreticalStockMl({ ...tank, sales }),
    deliveredMl: tank.deliveries.reduce((total, delivery) => total + delivery.volumeMl, 0),
    soldMl: sales.reduce((total, sale) => total + sale.volumeMl, 0),
    reversedMl: sales.reduce((total, sale) => total + (sale.reversal ? sale.volumeMl : 0), 0),
    adjustedMl: tank.adjustments.reduce((total, adjustment) => total + adjustment.volumeMl, 0),
    stockIsTheoretical: true,
    stockType: 'THEORETICAL' as const,
    latestMeasurement: measurements[0] ?? null,
  }));
}

export function listInventory(actor: AuthUser) {
  return inventorySnapshot(prisma, actor.stationId);
}

export interface TankInput {
  name: string;
  fuelTypeId: string;
  capacity: string;
  openingStock: string;
  minimumStock: string;
}
export function createTank(actor: AuthUser, input: TankInput) {
  return transaction(async (tx) => {
    const capacityMl = storedInteger(liters(input.capacity), 'Capacity');
    const openingStockMl = storedInteger(liters(input.openingStock), 'Opening stock');
    const minimumStockMl = storedInteger(liters(input.minimumStock), 'Minimum stock');
    assert(capacityMl > 0, 'Capacity must be greater than zero.');
    assert(openingStockMl <= capacityMl, 'Opening stock cannot exceed tank capacity.');
    assert(minimumStockMl <= capacityMl, 'Minimum stock cannot exceed tank capacity.');
    const fuelType = await tx.fuelType.findFirst({
      where: { id: input.fuelTypeId, stationId: actor.stationId, isActive: true },
    });
    assert(fuelType, 'An active station fuel type is required.', 404);
    const duplicate = await tx.fuelTank.findFirst({
      where: { stationId: actor.stationId, name: input.name },
    });
    assert(!duplicate, 'A tank with this name already exists.', 409);
    const tank = await tx.fuelTank.create({
      data: {
        stationId: actor.stationId,
        fuelTypeId: fuelType.id,
        name: input.name,
        capacityMl,
        openingStockMl,
        minimumStockMl,
      },
      include: { fuelType: true },
    });
    await audit(tx, actor, 'CREATE', 'FuelTank', tank.id, undefined, tank);
    if (openingStockMl <= minimumStockMl)
      await notifyManagers(
        tx,
        actor.stationId,
        'Low theoretical fuel stock',
        `${tank.name} is at or below its minimum theoretical stock. Confirm with a physical measurement.`,
        '/inventory',
      );
    return {
      ...tank,
      theoreticalStockMl: openingStockMl,
      stockIsTheoretical: true,
      stockType: 'THEORETICAL' as const,
    };
  });
}

export interface TankUpdate {
  name?: string;
  capacity?: string;
  minimumStock?: string;
  isActive?: boolean;
}
export function updateTank(actor: AuthUser, id: string, input: TankUpdate) {
  return transaction(async (tx) => {
    const tank = await stationTank(tx, actor.stationId, id);
    const capacityMl =
      input.capacity === undefined
        ? tank.capacityMl
        : storedInteger(liters(input.capacity), 'Capacity');
    const minimumStockMl =
      input.minimumStock === undefined
        ? tank.minimumStockMl
        : storedInteger(liters(input.minimumStock), 'Minimum stock');
    assert(capacityMl > 0, 'Capacity must be greater than zero.');
    assert(minimumStockMl <= capacityMl, 'Minimum stock cannot exceed tank capacity.');
    const stock = theoreticalStockMl(tank);
    assert(
      stock <= capacityMl,
      'Capacity cannot be lower than the current theoretical stock.',
      409,
    );
    assert(
      permitsStockChange({ ...tank, capacityMl }, 0, new Date()),
      'This capacity would invalidate historical inventory ledger bounds. Recorded stock history cannot be rewritten.',
      409,
    );
    if (input.name !== undefined) {
      const duplicate = await tx.fuelTank.findFirst({
        where: { stationId: actor.stationId, name: input.name, id: { not: id } },
        select: { id: true },
      });
      assert(!duplicate, 'A tank with this name already exists.', 409);
    }
    const updated = await tx.fuelTank.update({
      where: { id },
      data: {
        name: input.name,
        capacityMl,
        minimumStockMl,
        isActive: input.isActive,
        // Opening stock and fuel type are deliberately never editable here.
      },
      include: { fuelType: true },
    });
    const before = {
      id: tank.id,
      name: tank.name,
      fuelTypeId: tank.fuelTypeId,
      openingStockMl: tank.openingStockMl,
      capacityMl: tank.capacityMl,
      minimumStockMl: tank.minimumStockMl,
      isActive: tank.isActive,
      theoreticalStockMl: stock,
      stockIsTheoretical: true,
    };
    const after = {
      ...updated,
      theoreticalStockMl: stock,
      stockIsTheoretical: true,
      stockType: 'THEORETICAL' as const,
    };
    await audit(tx, actor, 'UPDATE_CONFIG', 'FuelTank', id, before, after);
    return after;
  });
}

export interface DeliveryInput {
  tankId: string;
  supplier: string;
  liters: string;
  cost: string;
  deliveredAt: string;
  notes?: string;
}
export function createDelivery(actor: AuthUser, input: DeliveryInput) {
  return transaction(async (tx) => {
    const tank = await stationTank(tx, actor.stationId, input.tankId);
    assert(
      tank.isActive && tank.fuelType.isActive,
      'This tank and its fuel type must be active.',
      409,
    );
    const volumeMl = storedInteger(liters(input.liters), 'Delivery quantity');
    const costMinor = storedInteger(money(input.cost), 'Delivery cost');
    assert(volumeMl > 0, 'Delivery quantity must be greater than zero.');
    const deliveredAt = pastTimestamp(input.deliveredAt);
    const stockBefore = theoreticalStockMl(tank);
    const stockAfter = stockBefore + volumeMl;
    assert(stockAfter <= tank.capacityMl, 'This delivery would exceed tank capacity.', 409);
    assert(
      permitsStockChange(tank, volumeMl, deliveredAt),
      'This delivery would exceed tank capacity at its recorded timestamp. Check the delivery time and inventory ledger.',
      409,
    );
    const delivery = await tx.fuelDelivery.create({
      data: {
        tankId: tank.id,
        supplier: input.supplier,
        volumeMl,
        costMinor,
        deliveredAt,
        recordedById: actor.id,
        notes: input.notes ?? '',
      },
      include: { tank: { include: { fuelType: true } } },
    });
    await audit(
      tx,
      actor,
      'DELIVERY',
      'FuelDelivery',
      delivery.id,
      { theoreticalStockMl: stockBefore },
      { ...delivery, theoreticalStockMl: stockAfter, stockIsTheoretical: true },
    );
    await notifyManagers(
      tx,
      actor.stationId,
      'Fuel delivery recorded',
      `A delivery from ${input.supplier} was recorded for ${tank.name}. Stock remains theoretical until measured.`,
      '/inventory',
    );
    return {
      ...delivery,
      theoreticalStockMl: stockAfter,
      stockIsTheoretical: true,
      stockType: 'THEORETICAL' as const,
    };
  });
}

export interface MeasurementInput {
  tankId: string;
  liters: string;
  measuredAt: string;
  notes?: string;
}
export function createMeasurement(actor: AuthUser, input: MeasurementInput) {
  return transaction(async (tx) => {
    const tank = await stationTank(tx, actor.stationId, input.tankId);
    const actualStockMl = storedInteger(liters(input.liters), 'Measured stock');
    assert(actualStockMl <= tank.capacityMl, 'Measured stock cannot exceed tank capacity.');
    const measuredAt = pastTimestamp(input.measuredAt);
    const stock = storedInteger(theoreticalStockMl(tank, measuredAt), 'Theoretical stock');
    const measurement = await tx.inventoryMeasurement.create({
      data: {
        tankId: tank.id,
        actualStockMl,
        theoreticalStockMl: stock,
        discrepancyMl: storedInteger(actualStockMl - stock, 'Stock discrepancy'),
        measuredAt,
        recordedById: actor.id,
        notes: input.notes ?? '',
      },
      include: { tank: { include: { fuelType: true } } },
    });
    await audit(
      tx,
      actor,
      'MEASUREMENT',
      'InventoryMeasurement',
      measurement.id,
      undefined,
      measurement,
    );
    if (measurement.discrepancyMl !== 0)
      await notifyManagers(
        tx,
        actor.stationId,
        'Physical stock discrepancy',
        `${tank.name} has a difference between measured and theoretical stock. A reasoned adjustment is required to change the ledger.`,
        '/inventory',
      );
    return { ...measurement, stockIsTheoretical: true, stockType: 'THEORETICAL' as const };
  });
}

export interface AdjustmentInput {
  tankId: string;
  liters: string;
  reason: string;
}
export function createAdjustment(actor: AuthUser, input: AdjustmentInput) {
  return transaction(async (tx) => {
    const tank = await stationTank(tx, actor.stationId, input.tankId);
    const volumeMl = storedInteger(liters(input.liters, true), 'Adjustment quantity');
    assert(volumeMl !== 0, 'The adjustment quantity must not be zero.');
    const before = theoreticalStockMl(tank);
    const after = before + volumeMl;
    assert(after >= 0, 'This adjustment would make theoretical stock negative.', 409);
    assert(after <= tank.capacityMl, 'This adjustment would exceed tank capacity.', 409);
    assert(
      permitsStockChange(tank, volumeMl, new Date()),
      'This adjustment would invalidate the inventory ledger.',
      409,
    );
    const adjustment = await tx.inventoryAdjustment.create({
      data: {
        tankId: tank.id,
        volumeMl,
        reason: input.reason,
        recordedById: actor.id,
      },
      include: { tank: { include: { fuelType: true } } },
    });
    await audit(
      tx,
      actor,
      'ADJUSTMENT',
      'InventoryAdjustment',
      adjustment.id,
      { theoreticalStockMl: before },
      { ...adjustment, theoreticalStockMl: after, stockIsTheoretical: true },
      input.reason,
    );
    await notifyManagers(
      tx,
      actor.stationId,
      'Inventory adjusted',
      `The theoretical stock of ${tank.name} was adjusted: ${input.reason}`,
      '/inventory',
    );
    return {
      ...adjustment,
      theoreticalStockMl: after,
      stockIsTheoretical: true,
      stockType: 'THEORETICAL' as const,
    };
  });
}
