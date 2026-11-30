import express from 'express';
import {
  createBudgetSchema,
  createExpenseSchema,
  createFinanceStore,
  monthQuerySchema,
} from './financeService.js';

function validate(schema, source = 'body') {
  return (req, res, next) => {
    const parsed = schema.safeParse(req[source]);
    if (!parsed.success) {
      return res.status(422).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Request validation failed',
          details: parsed.error.issues.map((issue) => ({
            field: issue.path.join('.') || source,
            message: issue.message,
          })),
        },
      });
    }
    req[source] = parsed.data;
    return next();
  };
}

export function createApp() {
  const store = createFinanceStore();
  const app = express();
  app.use(express.json({ limit: '16kb' }));

  app.get('/health', (_req, res) => {
    res.status(200).json({ status: 'ok', service: 'personal-finance-rest-api' });
  });

  // 1. POST /api/v1/budgets - Create or update monthly category budget
  app.post('/api/v1/budgets', validate(createBudgetSchema, 'body'), (req, res) => {
    const budget = store.upsertBudget(req.body);
    return res.status(201).json({ data: budget });
  });

  // 2. POST /api/v1/expenses - Log categorized expense & evaluate budget alert
  app.post('/api/v1/expenses', validate(createExpenseSchema, 'body'), (req, res) => {
    const result = store.addExpense(req.body);
    return res.status(201).json({ data: result });
  });

  // 3. GET /api/v1/expenses?month=YYYY-MM&category=... - List categorized expenses
  app.get('/api/v1/expenses', validate(monthQuerySchema, 'query'), (req, res) => {
    const summary = store.listExpenses(req.query);
    return res.status(200).json({ data: summary });
  });

  // 4. GET /api/v1/budgets/alerts?month=YYYY-MM - Retrieve active monthly budget alerts
  app.get('/api/v1/budgets/alerts', validate(monthQuerySchema, 'query'), (req, res) => {
    const alerts = store.getMonthlyAlerts(req.query.month);
    return res.status(200).json({ data: alerts });
  });

  app.use((err, _req, res, _next) => {
    if (err instanceof SyntaxError && err.status === 400 && 'body' in err) {
      return res.status(400).json({
        error: { code: 'BAD_REQUEST', message: 'Malformed JSON in request body' },
      });
    }
    return res.status(500).json({
      error: { code: 'INTERNAL_ERROR', message: 'Internal server error' },
    });
  });

  return app;
}
