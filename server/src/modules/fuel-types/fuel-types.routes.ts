import { Router } from 'express';
import { z } from 'zod';
import { requireRole } from '../../middleware/auth.js';
import { decimalInput, id } from '../../utils/validation.js';
import { createFuelType, listFuelTypes, updateFuelType } from './fuel-types.service.js';

const input = z.object({
  name: z.string().trim().min(1).max(100),
  price: decimalInput,
  color: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/, 'Use a six-digit hexadecimal color.')
    .optional(),
});
const update = input
  .partial()
  .extend({ isActive: z.boolean().optional() })
  .refine((value) => Object.keys(value).length > 0, 'Provide at least one field to update.');

export const fuelTypesRouter = Router();
fuelTypesRouter.get('/', async (req, res) => {
  res.json(await listFuelTypes(req.user!));
});
fuelTypesRouter.post('/', requireRole('OWNER'), async (req, res) => {
  res.status(201).json(await createFuelType(req.user!, input.parse(req.body)));
});
fuelTypesRouter.patch('/:id', requireRole('OWNER'), async (req, res) => {
  res.json(await updateFuelType(req.user!, id.parse(req.params.id), update.parse(req.body)));
});
