import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';

let server;
let baseUrl;

before(async () => {
  const app = createApp();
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

describe('Personal Finance REST API - 4 Endpoints & Validation', () => {
  it('1. POST /api/v1/budgets creates a monthly category budget (201)', async () => {
    const res = await fetch(`${baseUrl}/api/v1/budgets`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        category: 'food',
        month: '2026-11',
        limitAmount: 5000,
        alertThresholdPercent: 80,
      }),
    });
    const body = await res.json();
    assert.equal(res.status, 201);
    assert.equal(body.data.category, 'food');
    assert.equal(body.data.limitAmount, 5000);
  });

  it('2. POST /api/v1/expenses logs expenses and triggers warning/exceeded budget alerts (201)', async () => {
    const first = await fetch(`${baseUrl}/api/v1/expenses`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        amount: 4200,
        currency: 'INR',
        category: 'food',
        merchant: 'FreshMart Groceries',
        occurredOn: '2026-11-18',
        note: 'Weekly groceries',
      }),
    });
    const firstBody = await first.json();
    assert.equal(first.status, 201);
    assert.equal(firstBody.data.budgetAlert.status, 'warning');
    assert.equal(firstBody.data.budgetAlert.utilizationPercent, 84);

    const second = await fetch(`${baseUrl}/api/v1/expenses`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        amount: 1100,
        currency: 'INR',
        category: 'food',
        merchant: 'Bistro Cafe',
        occurredOn: '2026-11-25',
      }),
    });
    const secondBody = await second.json();
    assert.equal(second.status, 201);
    assert.equal(secondBody.data.budgetAlert.status, 'exceeded');
    assert.equal(secondBody.data.budgetAlert.utilizationPercent, 106);
  });

  it('3. GET /api/v1/expenses returns categorized expenses & monthly totals (200)', async () => {
    const res = await fetch(`${baseUrl}/api/v1/expenses?month=2026-11&category=food`);
    const body = await res.json();
    assert.equal(res.status, 200);
    assert.equal(body.data.count, 2);
    assert.equal(body.data.totalsByCategory.food, 5300);
  });

  it('4. GET /api/v1/budgets/alerts returns active monthly budget alerts (200)', async () => {
    const res = await fetch(`${baseUrl}/api/v1/budgets/alerts?month=2026-11`);
    const body = await res.json();
    assert.equal(res.status, 200);
    assert.equal(body.data.alertCount, 1);
    assert.equal(body.data.alerts[0].status, 'exceeded');
  });

  it('5. Validation error returns 422 VALIDATION_ERROR for negative amount & invalid category', async () => {
    const res = await fetch(`${baseUrl}/api/v1/expenses`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        amount: -250,
        category: 'crypto',
        merchant: 'X',
        occurredOn: '2026-13-45',
      }),
    });
    const body = await res.json();
    assert.equal(res.status, 422);
    assert.equal(body.error.code, 'VALIDATION_ERROR');
    assert.ok(body.error.details.length >= 3);
  });
});
