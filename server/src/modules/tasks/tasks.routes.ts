import { Router } from 'express';
import { id } from '../../utils/validation.js';
import * as service from './tasks.service.js';

export const tasksRouter = Router();

tasksRouter.get('/', async (req, res) => {
  res.json(await service.listTasks(req.user!, service.taskListInput.parse(req.query)));
});
tasksRouter.post('/', async (req, res) => {
  res
    .status(201)
    .json(await service.createTask(req.user!, service.createTaskInput.parse(req.body)));
});
tasksRouter.get('/templates', async (req, res) => {
  res.json(await service.listTemplates(req.user!));
});
tasksRouter.post('/templates', async (req, res) => {
  res
    .status(201)
    .json(await service.createTemplate(req.user!, service.createTemplateInput.parse(req.body)));
});
tasksRouter.patch('/templates/:id', async (req, res) => {
  res.json(
    await service.updateTemplate(
      req.user!,
      id.parse(req.params.id),
      service.updateTemplateInput.parse(req.body),
    ),
  );
});
tasksRouter.post('/templates/:id/assign', async (req, res) => {
  res
    .status(201)
    .json(
      await service.assignTemplate(
        req.user!,
        id.parse(req.params.id),
        service.assignTemplateInput.parse(req.body),
      ),
    );
});
tasksRouter.patch('/:id', async (req, res) => {
  res.json(
    await service.updateTask(
      req.user!,
      id.parse(req.params.id),
      service.updateTaskInput.parse(req.body),
    ),
  );
});
tasksRouter.post('/:id/progress', async (req, res) => {
  res.json(
    await service.progressTask(
      req.user!,
      id.parse(req.params.id),
      service.progressInput.parse(req.body),
    ),
  );
});
