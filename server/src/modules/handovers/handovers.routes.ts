import { Router } from 'express';
import { id } from '../../utils/validation.js';
import { requireRole } from '../../middleware/auth.js';
import * as service from './handovers.service.js';

export const handoversRouter = Router();

handoversRouter.get('/', async (req, res) => {
  res.json(await service.listHandovers(req.user!));
});
handoversRouter.get('/eligible', async (req, res) => {
  res.json(await service.listEligibleHandoverEmployees(req.user!, id.parse(req.query.shiftId)));
});
handoversRouter.post('/', async (req, res) => {
  res
    .status(201)
    .json(await service.createHandover(req.user!, service.createHandoverInput.parse(req.body)));
});
handoversRouter.post('/:id/confirm', async (req, res) => {
  res.json(
    await service.confirmHandover(
      req.user!,
      id.parse(req.params.id),
      service.confirmHandoverInput.parse(req.body),
    ),
  );
});
handoversRouter.post('/:id/retire', requireRole('OWNER', 'MANAGER'), async (req, res) => {
  res.json(
    await service.retireHandover(
      req.user!,
      id.parse(req.params.id),
      service.retireHandoverInput.parse(req.body),
    ),
  );
});
