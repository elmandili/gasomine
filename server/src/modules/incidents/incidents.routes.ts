import { Router } from 'express';
import { z } from 'zod';
import { requireRole } from '../../middleware/auth.js';
import { id, isoDate, priority, text } from '../../utils/validation.js';
import { dateFilter, internalImagePattern } from '../sales/sales.shared.js';
import {
  commentOnIncident,
  createIncident,
  incidentCategories,
  listIncidents,
  updateIncident,
} from './incidents.service.js';

const status = z.enum(['OPEN', 'IN_PROGRESS', 'RESOLVED', 'CLOSED']);
const input = z.object({
  category: z.enum(incidentCategories),
  title: z.string().trim().min(3).max(200),
  description: text.min(3),
  priority,
  occurredAt: isoDate,
  shiftId: id.optional(),
  image: z
    .string()
    .regex(internalImagePattern, 'Select an image from the secure upload service.')
    .optional(),
});
const update = z
  .object({
    status: status.optional(),
    assignedEmployeeId: id.nullable().optional(),
    resolution: text.optional(),
  })
  .refine((value) => Object.keys(value).length > 0, 'Provide at least one field to update.');
const filters = z.object({
  from: dateFilter.optional(),
  to: dateFilter.optional(),
  status: status.optional(),
  priority: priority.optional(),
  category: z.enum(incidentCategories).optional(),
  search: z.string().trim().max(200).optional(),
});

export const incidentsRouter = Router();
incidentsRouter.get('/', async (req, res) => {
  res.json(await listIncidents(req.user!, filters.parse(req.query)));
});
incidentsRouter.post('/', async (req, res) => {
  res.status(201).json(await createIncident(req.user!, input.parse(req.body)));
});
incidentsRouter.patch('/:id', requireRole('OWNER', 'MANAGER'), async (req, res) => {
  res.json(await updateIncident(req.user!, id.parse(req.params.id), update.parse(req.body)));
});
incidentsRouter.post('/:id/comments', async (req, res) => {
  res
    .status(201)
    .json(
      await commentOnIncident(
        req.user!,
        id.parse(req.params.id),
        z.object({ comment: text.min(1) }).parse(req.body).comment,
      ),
    );
});
