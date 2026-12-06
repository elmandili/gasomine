import { Router } from 'express';
import { z } from 'zod';
import { requireRole } from '../../middleware/auth.js';
import { dashboard } from './dashboard.service.js';

export const dashboardRouter = Router();
dashboardRouter.use(requireRole('OWNER', 'MANAGER'));
dashboardRouter.get('/', async (req, res) => {
  const input = z
    .object({
      period: z.enum(['week', 'month']).default('week'),
      date: z
        .string()
        .regex(/^\d{4}-\d{2}-\d{2}$/)
        .refine(
          (v) => !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().slice(0, 10) === v,
          'Enter a valid calendar date.',
        )
        .optional(),
    })
    .parse(req.query);
  res.json(await dashboard(req.user!, input.date, input.period));
});
