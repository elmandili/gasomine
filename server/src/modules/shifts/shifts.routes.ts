import { Router } from 'express';
import { id } from '../../utils/validation.js';
import * as service from './shifts.service.js';

export const shiftsRouter = Router();

shiftsRouter.get('/', async (req, res) => {
  res.json(await service.listShifts(req.user!));
});
shiftsRouter.post('/', async (req, res) => {
  res
    .status(201)
    .json(await service.createShift(req.user!, service.createShiftInput.parse(req.body)));
});
shiftsRouter.patch('/:id', async (req, res) => {
  res.json(
    await service.updateShift(
      req.user!,
      id.parse(req.params.id),
      service.updateShiftInput.parse(req.body),
    ),
  );
});
shiftsRouter.post('/:id/cancel', async (req, res) => {
  res.json(
    await service.cancelShift(
      req.user!,
      id.parse(req.params.id),
      service.cancelShiftInput.parse(req.body),
    ),
  );
});
shiftsRouter.post('/:id/open', async (req, res) => {
  res.json(
    await service.openShift(
      req.user!,
      id.parse(req.params.id),
      service.openShiftInput.parse(req.body),
    ),
  );
});
shiftsRouter.post('/:id/close', async (req, res) => {
  res.json(
    await service.closeShift(
      req.user!,
      id.parse(req.params.id),
      service.closeShiftInput.parse(req.body),
    ),
  );
});
shiftsRouter.get('/:id/summary', async (req, res) => {
  res.json(await service.getShiftSummary(req.user!, id.parse(req.params.id)));
});
shiftsRouter.post('/:id/cash-withdrawal', async (req, res) => {
  res
    .status(201)
    .json(
      await service.cashWithdrawal(
        req.user!,
        id.parse(req.params.id),
        service.withdrawalInput.parse(req.body),
      ),
    );
});
shiftsRouter.post('/:id/explanation', async (req, res) => {
  res.json(
    await service.explainDiscrepancy(
      req.user!,
      id.parse(req.params.id),
      service.explanationInput.parse(req.body),
    ),
  );
});
