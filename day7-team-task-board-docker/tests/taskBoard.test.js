import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import { connectWithRetry } from '../src/db.js';
import { createTaskBoardRepository } from '../src/repository/taskBoardRepository.js';

/**
 * Lightweight in-memory SQL mock implementing the exact queries used by
 * createTaskBoardRepository so tests run deterministically even without a live Postgres daemon.
 */
function createInMemoryPgMock() {
  let nextTaskId = 1;
  let nextActivityId = 1;
  let dbHealthy = true;

  const tasks = [];
  const dependencies = [];
  const activities = [];

  async function runQuery(sql, params = []) {
    const normalized = sql.trim().replace(/\s+/g, ' ');

    if (normalized === 'SELECT 1') {
      if (!dbHealthy) throw new Error('ECONNREFUSED');
      return { rows: [{ '?column?': 1 }] };
    }
    if (normalized === 'BEGIN' || normalized === 'COMMIT' || normalized === 'ROLLBACK') {
      return { rows: [] };
    }
    if (normalized.startsWith('INSERT INTO tasks')) {
      const now = new Date().toISOString();
      const row = {
        id: nextTaskId++,
        title: params[0],
        status: 'todo',
        assignee: params[1],
        created_at: now,
        updated_at: now,
      };
      tasks.push(row);
      return { rows: [row] };
    }
    if (normalized.startsWith('INSERT INTO activity_history')) {
      const actionMatch = normalized.match(/VALUES \(\$1, '([^']+)', \$2/);
      const row = {
        id: nextActivityId++,
        task_id: params[0],
        action: actionMatch ? actionMatch[1] : 'UNKNOWN',
        actor: params[1],
        details: JSON.parse(params[2]),
        created_at: new Date().toISOString(),
      };
      activities.push(row);
      return { rows: [row] };
    }
    if (normalized.startsWith('SELECT id FROM tasks WHERE id = ANY')) {
      const ids = params[0];
      return { rows: tasks.filter((t) => ids.includes(t.id)).map((t) => ({ id: t.id })) };
    }
    if (normalized.startsWith('INSERT INTO task_dependencies')) {
      const exists = dependencies.some(
        (d) => d.task_id === params[0] && d.depends_on_id === params[1]
      );
      if (!exists) {
        dependencies.push({ task_id: params[0], depends_on_id: params[1] });
      }
      return { rows: [] };
    }
    if (normalized.startsWith('SELECT id, title, status, assignee FROM tasks WHERE id = $1')) {
      return { rows: tasks.filter((t) => t.id === params[0]) };
    }
    if (normalized.startsWith('SELECT id, title, status, assignee, created_at, updated_at FROM tasks WHERE id = $1')) {
      return { rows: tasks.filter((t) => t.id === params[0]) };
    }
    if (normalized.includes('FROM task_dependencies d JOIN tasks t ON t.id = d.depends_on_id') && normalized.includes("t.status <> 'done'")) {
      const blockers = dependencies
        .filter((d) => d.task_id === params[0])
        .map((d) => tasks.find((t) => t.id === d.depends_on_id))
        .filter((t) => t && t.status !== 'done')
        .map((t) => ({ id: t.id, title: t.title, status: t.status }));
      return { rows: blockers };
    }
    if (normalized.includes('FROM task_dependencies d JOIN tasks t ON t.id = d.depends_on_id')) {
      const deps = dependencies
        .filter((d) => d.task_id === params[0])
        .map((d) => tasks.find((t) => t.id === d.depends_on_id))
        .filter(Boolean)
        .map((t) => ({ id: t.id, title: t.title, status: t.status }));
      return { rows: deps };
    }
    if (normalized.startsWith('UPDATE tasks SET status = $1')) {
      const task = tasks.find((t) => t.id === params[1]);
      task.status = params[0];
      task.updated_at = new Date().toISOString();
      return { rows: [task] };
    }
    if (normalized.startsWith('SELECT id, action, actor, details, created_at FROM activity_history')) {
      return { rows: activities.filter((a) => a.task_id === params[0]) };
    }
    throw new Error(`Unhandled mock SQL: ${normalized}`);
  }

  return {
    setHealthy(val) {
      dbHealthy = val;
    },
    query: runQuery,
    async connect() {
      return {
        query: runQuery,
        release() {},
      };
    },
  };
}

let server;
let baseUrl;
let mockDb;

before(async () => {
  mockDb = createInMemoryPgMock();
  const repo = createTaskBoardRepository(mockDb);
  const app = createApp(repo);

  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      baseUrl = `http://127.0.0.1:${port}`;
      resolve();
    });
  });
});

after(async () => {
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
});

describe('Team Task Board API - Dependencies, Healthcheck & Activity History', () => {
  it('returns 200 on /health when DB is up and 503 when DB is unreachable', async () => {
    const okRes = await fetch(`${baseUrl}/health`);
    assert.equal(okRes.status, 200);
    assert.deepEqual(await okRes.json(), { status: 'ok', db: 'connected' });

    mockDb.setHealthy(false);
    const downRes = await fetch(`${baseUrl}/health`);
    assert.equal(downRes.status, 503);
    assert.deepEqual(await downRes.json(), { status: 'unhealthy', db: 'disconnected' });
    mockDb.setHealthy(true);
  });

  it('connectWithRetry recovers after transient DB startup failures', async () => {
    let attempts = 0;
    const flakyPool = {
      async query() {
        attempts += 1;
        if (attempts < 3) throw new Error('the database system is starting up');
        return { rows: [] };
      },
    };
    await connectWithRetry(flakyPool, { retries: 5, delayMs: 5 });
    assert.equal(attempts, 3);
  });

  it('enforces task dependency readiness (409) and records activity history', async () => {
    const t1Res = await fetch(`${baseUrl}/api/v1/tasks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Provision Postgres volume', assignee: 'aarav' }),
    });
    const t1 = (await t1Res.json()).data;
    assert.equal(t1Res.status, 201);

    const t2Res = await fetch(`${baseUrl}/api/v1/tasks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Run API smoke tests', assignee: 'neha' }),
    });
    const t2 = (await t2Res.json()).data;
    assert.equal(t2Res.status, 201);

    // Link t2 -> depends on t1
    const depRes = await fetch(`${baseUrl}/api/v1/tasks/${t2.id}/dependencies`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dependsOnId: t1.id, actor: 'neha' }),
    });
    assert.equal(depRes.status, 201);

    // FAILURE CASE: Attempt to mark t2 done while t1 is still 'todo' -> 409
    const blockedRes = await fetch(`${baseUrl}/api/v1/tasks/${t2.id}/status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'done', actor: 'neha' }),
    });
    const blockedBody = await blockedRes.json();
    assert.equal(blockedRes.status, 409);
    assert.equal(blockedBody.error.code, 'DEPENDENCY_NOT_DONE');
    assert.equal(blockedBody.error.details.blockers[0].id, t1.id);

    // Complete prerequisite t1, then complete t2
    const done1 = await fetch(`${baseUrl}/api/v1/tasks/${t1.id}/status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'done', actor: 'aarav' }),
    });
    assert.equal(done1.status, 200);

    const done2 = await fetch(`${baseUrl}/api/v1/tasks/${t2.id}/status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'done', actor: 'neha' }),
    });
    assert.equal(done2.status, 200);

    // Verify full activity history and dependency list
    const detailsRes = await fetch(`${baseUrl}/api/v1/tasks/${t2.id}`);
    const details = (await detailsRes.json()).data;
    assert.equal(details.dependencies.length, 1);
    assert.deepEqual(
      details.activityHistory.map((a) => a.action),
      ['CREATED', 'DEPENDENCY_ADDED', 'STATUS_CHANGED']
    );
  });
});
