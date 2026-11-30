import express from 'express';
import { DomainError } from './repository/taskBoardRepository.js';

export function createApp(repo) {
  const app = express();
  app.use(express.json({ limit: '16kb' }));

  app.get('/health', async (_req, res) => {
    try {
      await repo.checkHealth();
      return res.status(200).json({ status: 'ok', db: 'connected' });
    } catch {
      return res.status(503).json({ status: 'unhealthy', db: 'disconnected' });
    }
  });

  app.post('/api/v1/tasks', async (req, res, next) => {
    try {
      const { title, assignee, actor } = req.body ?? {};
      if (!title || !assignee) {
        throw new DomainError(400, 'INVALID_INPUT', 'title and assignee are required');
      }
      const task = await repo.createTask({
        title: String(title).trim(),
        assignee: String(assignee).trim(),
        actor: actor ? String(actor).trim() : String(assignee).trim(),
      });
      return res.status(201).json({ data: task });
    } catch (err) {
      return next(err);
    }
  });

  app.post('/api/v1/tasks/:id/dependencies', async (req, res, next) => {
    try {
      const taskId = Number(req.params.id);
      const dependsOnId = Number(req.body?.dependsOnId);
      if (!Number.isInteger(taskId) || !Number.isInteger(dependsOnId)) {
        throw new DomainError(400, 'INVALID_INPUT', 'Numeric taskId and dependsOnId are required');
      }
      const result = await repo.addDependency({
        taskId,
        dependsOnId,
        actor: req.body?.actor || 'system',
      });
      return res.status(201).json({ data: result });
    } catch (err) {
      return next(err);
    }
  });

  app.patch('/api/v1/tasks/:id/status', async (req, res, next) => {
    try {
      const taskId = Number(req.params.id);
      if (!Number.isInteger(taskId)) {
        throw new DomainError(400, 'INVALID_INPUT', 'Numeric taskId is required');
      }
      const updated = await repo.updateTaskStatus({
        taskId,
        status: req.body?.status,
        actor: req.body?.actor || 'system',
      });
      return res.status(200).json({ data: updated });
    } catch (err) {
      return next(err);
    }
  });

  app.get('/api/v1/tasks/:id', async (req, res, next) => {
    try {
      const taskId = Number(req.params.id);
      if (!Number.isInteger(taskId)) {
        throw new DomainError(400, 'INVALID_INPUT', 'Numeric taskId is required');
      }
      const task = await repo.getTaskWithDetails(taskId);
      return res.status(200).json({ data: task });
    } catch (err) {
      return next(err);
    }
  });

  app.use((err, _req, res, _next) => {
    if (err instanceof DomainError) {
      return res.status(err.statusCode).json({
        error: {
          code: err.code,
          message: err.message,
          ...(err.details ? { details: err.details } : {}),
        },
      });
    }
    return res.status(500).json({
      error: { code: 'INTERNAL_ERROR', message: 'Internal server error' },
    });
  });

  return app;
}
