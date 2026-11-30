export class DomainError extends Error {
  constructor(statusCode, code, message, details = null) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

export const VALID_STATUSES = ['todo', 'in_progress', 'blocked', 'done'];

export function createTaskBoardRepository(db) {
  return {
    async checkHealth() {
      await db.query('SELECT 1');
    },

    async createTask({ title, assignee, actor = assignee }) {
      const client = await db.connect();
      try {
        await client.query('BEGIN');
        const taskRes = await client.query(
          `INSERT INTO tasks (title, status, assignee)
           VALUES ($1, 'todo', $2)
           RETURNING id, title, status, assignee, created_at, updated_at`,
          [title, assignee]
        );
        const task = taskRes.rows[0];

        await client.query(
          `INSERT INTO activity_history (task_id, action, actor, details)
           VALUES ($1, 'CREATED', $2, $3::jsonb)`,
          [task.id, actor, JSON.stringify({ title, assignee })]
        );

        await client.query('COMMIT');
        return task;
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
    },

    async addDependency({ taskId, dependsOnId, actor = 'system' }) {
      if (taskId === dependsOnId) {
        throw new DomainError(400, 'SELF_DEPENDENCY', 'A task cannot depend on itself');
      }

      const client = await db.connect();
      try {
        await client.query('BEGIN');
        const existing = await client.query(
          `SELECT id FROM tasks WHERE id = ANY($1::int[])`,
          [[taskId, dependsOnId]]
        );
        if (existing.rows.length < 2) {
          throw new DomainError(404, 'TASK_NOT_FOUND', 'Both task and prerequisite task must exist');
        }

        await client.query(
          `INSERT INTO task_dependencies (task_id, depends_on_id)
           VALUES ($1, $2)
           ON CONFLICT DO NOTHING`,
          [taskId, dependsOnId]
        );

        await client.query(
          `INSERT INTO activity_history (task_id, action, actor, details)
           VALUES ($1, 'DEPENDENCY_ADDED', $2, $3::jsonb)`,
          [taskId, actor, JSON.stringify({ dependsOnId })]
        );

        await client.query('COMMIT');
        return { taskId, dependsOnId };
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
    },

    async updateTaskStatus({ taskId, status, actor = 'system' }) {
      if (!VALID_STATUSES.includes(status)) {
        throw new DomainError(
          400,
          'INVALID_STATUS',
          `status must be one of: ${VALID_STATUSES.join(', ')}`
        );
      }

      const client = await db.connect();
      try {
        await client.query('BEGIN');
        const currentRes = await client.query(
          `SELECT id, title, status, assignee FROM tasks WHERE id = $1`,
          [taskId]
        );
        if (currentRes.rows.length === 0) {
          throw new DomainError(404, 'TASK_NOT_FOUND', `Task ${taskId} not found`);
        }
        const current = currentRes.rows[0];

        // Enforce dependency readiness before completing a task
        if (status === 'done') {
          const blockersRes = await client.query(
            `SELECT t.id, t.title, t.status
             FROM task_dependencies d
             JOIN tasks t ON t.id = d.depends_on_id
             WHERE d.task_id = $1 AND t.status <> 'done'`,
            [taskId]
          );

          if (blockersRes.rows.length > 0) {
            throw new DomainError(
              409,
              'DEPENDENCY_NOT_DONE',
              `Cannot mark task ${taskId} as done while prerequisite tasks remain incomplete`,
              { blockers: blockersRes.rows }
            );
          }
        }

        const updatedRes = await client.query(
          `UPDATE tasks
           SET status = $1, updated_at = NOW()
           WHERE id = $2
           RETURNING id, title, status, assignee, created_at, updated_at`,
          [status, taskId]
        );

        await client.query(
          `INSERT INTO activity_history (task_id, action, actor, details)
           VALUES ($1, 'STATUS_CHANGED', $2, $3::jsonb)`,
          [taskId, actor, JSON.stringify({ from: current.status, to: status })]
        );

        await client.query('COMMIT');
        return updatedRes.rows[0];
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
    },

    async getTaskWithDetails(taskId) {
      const taskRes = await db.query(
        `SELECT id, title, status, assignee, created_at, updated_at FROM tasks WHERE id = $1`,
        [taskId]
      );
      if (taskRes.rows.length === 0) {
        throw new DomainError(404, 'TASK_NOT_FOUND', `Task ${taskId} not found`);
      }

      const depsRes = await db.query(
        `SELECT t.id, t.title, t.status
         FROM task_dependencies d
         JOIN tasks t ON t.id = d.depends_on_id
         WHERE d.task_id = $1
         ORDER BY t.id ASC`,
        [taskId]
      );

      const historyRes = await db.query(
        `SELECT id, action, actor, details, created_at
         FROM activity_history
         WHERE task_id = $1
         ORDER BY id ASC`,
        [taskId]
      );

      return {
        ...taskRes.rows[0],
        dependencies: depsRes.rows,
        activityHistory: historyRes.rows,
      };
    },
  };
}
