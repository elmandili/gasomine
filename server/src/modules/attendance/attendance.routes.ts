import { Router } from 'express';
import { id } from '../../utils/validation.js';
import * as service from './attendance.service.js';

export const attendanceRouter = Router();

attendanceRouter.get('/', async (req, res) => {
  res.json(await service.listAttendance(req.user!));
});
attendanceRouter.get('/requests', async (req, res) => {
  res.json(await service.listAttendanceRequests(req.user!));
});
attendanceRouter.post('/requests', async (req, res) => {
  res
    .status(201)
    .json(
      await service.createAttendanceRequest(
        req.user!,
        service.attendanceRequestInput.parse(req.body),
      ),
    );
});
attendanceRouter.patch('/requests/:id', async (req, res) => {
  res.json(
    await service.reviewAttendanceRequest(
      req.user!,
      id.parse(req.params.id),
      service.requestReviewInput.parse(req.body),
    ),
  );
});
attendanceRouter.post('/clock-in', async (req, res) => {
  res
    .status(201)
    .json(await service.clockIn(req.user!, service.clockInInput.parse(req.body ?? {})));
});
attendanceRouter.post('/clock-out', async (req, res) => {
  service.emptyAttendanceInput.parse(req.body ?? {});
  res.json(await service.clockOut(req.user!));
});
attendanceRouter.post('/break/start', async (req, res) => {
  service.emptyAttendanceInput.parse(req.body ?? {});
  res.json(await service.startBreak(req.user!));
});
attendanceRouter.post('/break/end', async (req, res) => {
  service.emptyAttendanceInput.parse(req.body ?? {});
  res.json(await service.endBreak(req.user!));
});
attendanceRouter.patch('/:id', async (req, res) => {
  res.json(
    await service.correctAttendance(
      req.user!,
      id.parse(req.params.id),
      service.correctionInput.parse(req.body),
    ),
  );
});
