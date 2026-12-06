import { prisma, transaction } from '../../db.js';
import type { AuthUser } from '../../types.js';
import { audit, notifyManagers } from '../../utils/audit.js';
import { assert } from '../../utils/errors.js';
import { unitPrice } from '../../utils/precision.js';
import { storedInteger } from '../sales/sales.shared.js';

export interface FuelTypeInput {
  name: string;
  price: string;
  color?: string;
}
export interface FuelTypeUpdate {
  name?: string;
  price?: string;
  color?: string;
  isActive?: boolean;
}

export function listFuelTypes(actor: AuthUser) {
  return prisma.fuelType.findMany({
    where: { stationId: actor.stationId },
    include: { priceHistory: { orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] } },
    orderBy: [{ isActive: 'desc' }, { name: 'asc' }],
  });
}

export function createFuelType(actor: AuthUser, input: FuelTypeInput) {
  return transaction(async (tx) => {
    const price = storedInteger(unitPrice(input.price), 'Unit price');
    assert(price > 0, 'The unit price must be greater than zero.');
    const duplicate = await tx.fuelType.findFirst({
      where: { stationId: actor.stationId, name: input.name },
    });
    assert(!duplicate, 'A fuel type with this name already exists.', 409);
    const fuelType = await tx.fuelType.create({
      data: {
        stationId: actor.stationId,
        name: input.name,
        color: input.color,
        currentPriceTenThousandths: price,
        priceHistory: { create: { priceTenThousandths: price, changedById: actor.id } },
      },
      include: { priceHistory: { orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] } },
    });
    await audit(tx, actor, 'CREATE', 'FuelType', fuelType.id, undefined, fuelType);
    await notifyManagers(
      tx,
      actor.stationId,
      'Fuel type created',
      `${fuelType.name} is now available.`,
      '/fuel-types',
    );
    return fuelType;
  });
}

export function updateFuelType(actor: AuthUser, id: string, input: FuelTypeUpdate) {
  return transaction(async (tx) => {
    const before = await tx.fuelType.findFirst({ where: { id, stationId: actor.stationId } });
    assert(before, 'Fuel type not found.', 404);
    if (input.name !== undefined) {
      const duplicate = await tx.fuelType.findFirst({
        where: { stationId: actor.stationId, name: input.name, id: { not: id } },
      });
      assert(!duplicate, 'A fuel type with this name already exists.', 409);
    }
    const price =
      input.price === undefined ? undefined : storedInteger(unitPrice(input.price), 'Unit price');
    assert(price === undefined || price > 0, 'The unit price must be greater than zero.');
    const priceChanged = price !== undefined && price !== before.currentPriceTenThousandths;
    const fuelType = await tx.fuelType.update({
      where: { id },
      data: {
        name: input.name,
        color: input.color,
        isActive: input.isActive,
        currentPriceTenThousandths: price,
        // Price history is append-only, including the initial price. Never rewrite old sales.
        ...(priceChanged
          ? { priceHistory: { create: { priceTenThousandths: price, changedById: actor.id } } }
          : {}),
      },
      include: { priceHistory: { orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] } },
    });
    await audit(
      tx,
      actor,
      priceChanged ? 'PRICE_CHANGE' : 'UPDATE',
      'FuelType',
      id,
      before,
      fuelType,
    );
    if (priceChanged)
      await notifyManagers(
        tx,
        actor.stationId,
        'Fuel price changed',
        `The selling price for ${fuelType.name} has changed. Existing sales retain their original price.`,
        '/fuel-types',
      );
    return fuelType;
  });
}
