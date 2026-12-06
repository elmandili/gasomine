import { Router } from 'express';
import { z } from 'zod';
import { requireRole } from '../../middleware/auth.js';
import { decimalInput, id, isoDate, reason, text } from '../../utils/validation.js';
import {
  createAdjustment,
  createDelivery,
  createMeasurement,
  createTank,
  listInventory,
  updateTank,
} from './inventory.service.js';

const tank = z.object({
  name: z.string().trim().min(1).max(100),
  fuelTypeId: id,
  capacity: decimalInput,
  openingStock: decimalInput,
  minimumStock: decimalInput,
});
const tankUpdate = z
  .strictObject({
    name: z.string().trim().min(1).max(100).optional(),
    capacity: decimalInput.optional(),
    minimumStock: decimalInput.optional(),
    isActive: z.boolean().optional(),
  })
  .refine(
    (value) => Object.keys(value).length > 0,
    'Provide at least one tank configuration field to update.',
  );
const delivery = z.object({
  tankId: id,
  supplier: z.string().trim().min(1).max(200),
  liters: decimalInput,
  cost: decimalInput,
  deliveredAt: isoDate,
  notes: text.optional(),
});
const measurement = z.object({
  tankId: id,
  liters: decimalInput,
  measuredAt: isoDate,
  notes: text.optional(),
});
const adjustment = z.object({
  tankId: id,
  liters: z
    .string()
    .trim()
    .max(24)
    .regex(/^-?\d+(?:\.\d+)?$/, 'Enter a signed decimal quantity.'),
  reason,
});

export const inventoryRouter = Router();
inventoryRouter.get('/', async (req, res) => {
  res.json(await listInventory(req.user!));
});
inventoryRouter.post('/tanks', requireRole('OWNER', 'MANAGER'), async (req, res) => {
  res.status(201).json(await createTank(req.user!, tank.parse(req.body)));
});
inventoryRouter.patch('/tanks/:id', requireRole('OWNER', 'MANAGER'), async (req, res) => {
  res.json(await updateTank(req.user!, id.parse(req.params.id), tankUpdate.parse(req.body)));
});
inventoryRouter.post('/deliveries', requireRole('OWNER', 'MANAGER'), async (req, res) => {
  res.status(201).json(await createDelivery(req.user!, delivery.parse(req.body)));
});
inventoryRouter.post('/measurements', requireRole('OWNER', 'MANAGER'), async (req, res) => {
  res.status(201).json(await createMeasurement(req.user!, measurement.parse(req.body)));
});
inventoryRouter.post('/adjustments', requireRole('OWNER', 'MANAGER'), async (req, res) => {
  res.status(201).json(await createAdjustment(req.user!, adjustment.parse(req.body)));
});
