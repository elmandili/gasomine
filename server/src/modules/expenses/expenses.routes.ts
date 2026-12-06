import { Router } from 'express';
import { z } from 'zod';
import { requireRole } from '../../middleware/auth.js';
import { decimalInput, id, isoDate, paymentMethod, reason, text } from '../../utils/validation.js';
import { dateFilter, internalImagePattern } from '../sales/sales.shared.js';
import { createExpense, listExpenses, reviewExpense } from './expenses.service.js';

const input = z.object({
  category: z.string().trim().min(1).max(100),
  description: text.min(3),
  amount: decimalInput,
  paymentMethod,
  paidFromTill: z.boolean(),
  spentAt: isoDate,
  shiftId: id.optional(),
  receiptImage: z
    .string()
    .regex(internalImagePattern, 'Select an image from the secure upload service.')
    .optional(),
});
const review = z.object({ status: z.enum(['APPROVED', 'REJECTED']), reason: reason.optional() });
const filters = z.object({
  from: dateFilter.optional(),
  to: dateFilter.optional(),
  status: z.enum(['PENDING', 'APPROVED', 'REJECTED']).optional(),
  category: z.string().trim().max(100).optional(),
  employeeId: id.optional(),
  shiftId: id.optional(),
});

export const expensesRouter = Router();
expensesRouter.get('/', async (req, res) => {
  res.json(await listExpenses(req.user!, filters.parse(req.query)));
});
expensesRouter.post('/', async (req, res) => {
  res.status(201).json(await createExpense(req.user!, input.parse(req.body)));
});
expensesRouter.post('/:id/review', requireRole('OWNER', 'MANAGER'), async (req, res) => {
  res.json(await reviewExpense(req.user!, id.parse(req.params.id), review.parse(req.body)));
});
