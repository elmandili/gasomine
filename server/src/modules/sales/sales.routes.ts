import { Router } from 'express';
import { z } from 'zod';
import { requireRole } from '../../middleware/auth.js';
import { decimalInput, id, isoDate, paymentMethod, reason, text } from '../../utils/validation.js';
import { dateFilter } from './sales.shared.js';
import { createSale, exportSales, listSales, previewSale, reverseSale } from './sales.service.js';

const filters = z.object({
  from: dateFilter.optional(),
  to: dateFilter.optional(),
  employeeId: id.optional(),
  shiftId: id.optional(),
  fuelTypeId: id.optional(),
  paymentMethod: paymentMethod.optional(),
  search: z.string().trim().max(200).optional(),
});
const preview = z.object({ fuelTypeId: id, liters: decimalInput });
const input = preview.extend({
  tankId: id.optional(),
  shiftId: id.optional(),
  paymentMethod,
  occurredAt: isoDate.optional(),
  customer: z.string().trim().max(200).optional(),
  notes: text.optional(),
  expectedPriceTenThousandths: z.number().int().positive().max(2_147_483_647).optional(),
});

export const salesRouter = Router();
salesRouter.get('/', async (req, res) => {
  res.json(await listSales(req.user!, filters.parse(req.query)));
});
salesRouter.get('/export', requireRole('OWNER', 'MANAGER'), async (req, res) => {
  const csv = await exportSales(req.user!, filters.parse(req.query));
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="sales.csv"');
  res.setHeader('Cache-Control', 'no-store');
  res.send(csv);
});
salesRouter.post('/preview', async (req, res) => {
  res.json(await previewSale(req.user!, preview.parse(req.body)));
});
salesRouter.post('/', async (req, res) => {
  res.status(201).json(await createSale(req.user!, input.parse(req.body)));
});
salesRouter.post('/:id/reverse', requireRole('OWNER', 'MANAGER'), async (req, res) => {
  res.json(
    await reverseSale(
      req.user!,
      id.parse(req.params.id),
      z.object({ reason }).parse(req.body).reason,
    ),
  );
});
