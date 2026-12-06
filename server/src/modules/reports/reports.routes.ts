import { Router } from 'express';
import { z } from 'zod';
import { requireRole } from '../../middleware/auth.js';
import { csv } from '../../utils/csv.js';
import { report, reportTypes } from './reports.service.js';

const querySchema = z.object({
  type: z.enum(reportTypes).default('daily'),
  from: z.string().optional(),
  to: z.string().optional(),
});
export const reportsRouter = Router();
reportsRouter.use(requireRole('OWNER', 'MANAGER'));
reportsRouter.get('/export', async (req, res) => {
  const input = querySchema.parse(req.query);
  const result = await report(req.user!, input.type, input.from, input.to);
  res
    .type('text/csv')
    .attachment(`gasomine-${input.type}-${new Date().toISOString().slice(0, 10)}.csv`)
    .send(csv(result.columns, result.rows));
});
reportsRouter.get('/', async (req, res) => {
  const input = querySchema.parse(req.query);
  res.json(await report(req.user!, input.type, input.from, input.to));
});
