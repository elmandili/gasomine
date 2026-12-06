import { Router } from 'express';
import { z } from 'zod';
import { prisma, transaction } from '../../db.js';
import { requireRole } from '../../middleware/auth.js';
import { audit } from '../../utils/audit.js';
import { assert } from '../../utils/errors.js';
import { stationSaleScope } from '../sales/sales.shared.js';

export const defaultExpenseCategories = [
  'Cleaning supplies',
  'Maintenance',
  'Equipment',
  'Transportation',
  'Other',
];
export async function stationSettings(stationId: string) {
  const station = await prisma.station.findUniqueOrThrow({ where: { id: stationId } });
  const categories = await prisma.appSetting.findUnique({
    where: { stationId_key: { stationId, key: 'expenseCategories' } },
  });
  return {
    ...station,
    expenseCategories: categories
      ? (JSON.parse(categories.value) as string[])
      : defaultExpenseCategories,
  };
}
export const settingsRouter = Router();
settingsRouter.get('/public', async (req, res) =>
  res.json(await stationSettings(req.user!.stationId)),
);
settingsRouter.use(requireRole('OWNER'));
settingsRouter.get('/', async (req, res) =>
  res.json({
    ...(await stationSettings(req.user!.stationId)),
    taskTemplates: await prisma.taskTemplate.findMany({
      where: { stationId: req.user!.stationId },
    }),
  }),
);
settingsRouter.patch('/', async (req, res) => {
  const { expenseCategories, ...input } = z
    .object({
      name: z.string().trim().min(2).max(120),
      address: z.string().trim().max(300),
      country: z.string().trim().min(2).max(100),
      currency: z
        .string()
        .length(3)
        .toUpperCase()
        .refine((v) => {
          try {
            new Intl.NumberFormat('en', { style: 'currency', currency: v });
            return true;
          } catch {
            return false;
          }
        }, 'Invalid currency code.'),
      timezone: z.string().refine((v) => {
        try {
          new Intl.DateTimeFormat('en', { timeZone: v });
          return true;
        } catch {
          return false;
        }
      }, 'Invalid IANA timezone.'),
      lateGraceMinutes: z.number().int().min(0).max(120),
      dailyWorkMinutes: z.number().int().min(60).max(1440),
      cashDiscrepancyThresholdMinor: z.number().int().min(0).max(100_000_000),
      expenseCategories: z.array(z.string().trim().min(1).max(60)).min(1).max(30),
    })
    .parse(req.body);
  const result = await transaction(async (tx) => {
    const before = await tx.station.findUniqueOrThrow({ where: { id: req.user!.stationId } });
    // Changing the currency is unsafe once monetary history exists.
    if (before.currency !== input.currency) {
      const counts = await Promise.all([
        tx.sale.count({ where: stationSaleScope(before.id) }),
        tx.expense.count({ where: { stationId: before.id } }),
        tx.fuelDelivery.count({ where: { tank: { stationId: before.id } } }),
        tx.shift.count({
          where: {
            stationId: before.id,
            OR: [
              { openingCashMinor: { not: 0 } },
              { actualCashMinor: { not: null } },
              { cashMovements: { some: {} } },
            ],
          },
        }),
        tx.fuelPriceHistory.count({ where: { fuelType: { stationId: before.id } } }),
      ]);
      assert(
        !counts.some(Boolean),
        'Currency cannot change after financial records or fuel prices exist. Create a new station/database for a different accounting currency.',
        409,
      );
    }
    const station = await tx.station.update({ where: { id: before.id }, data: input });
    await tx.appSetting.upsert({
      where: { stationId_key: { stationId: before.id, key: 'expenseCategories' } },
      create: {
        stationId: before.id,
        key: 'expenseCategories',
        value: JSON.stringify([...new Set(expenseCategories)]),
      },
      update: { value: JSON.stringify([...new Set(expenseCategories)]) },
    });
    await audit(tx, req.user!, 'SETTINGS_UPDATED', 'Station', before.id, before, {
      ...station,
      expenseCategories,
    });
    return { ...station, expenseCategories };
  });
  res.json(result);
});
