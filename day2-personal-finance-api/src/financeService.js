import { randomUUID } from 'node:crypto';
import { z } from 'zod';

export const EXPENSE_CATEGORIES = [
  'food',
  'transport',
  'utilities',
  'entertainment',
  'healthcare',
  'savings',
];

const MONTH_REGEX = /^\d{4}-(0[1-9]|1[0-2])$/;
const DATE_REGEX = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

export const createBudgetSchema = z
  .object({
    category: z.enum(EXPENSE_CATEGORIES),
    month: z.string().regex(MONTH_REGEX, 'month must be in YYYY-MM format'),
    limitAmount: z.number().positive('limitAmount must be greater than 0').max(10000000),
    alertThresholdPercent: z.number().int().min(50).max(100).default(80),
  })
  .strict();

export const createExpenseSchema = z
  .object({
    amount: z.number().positive('amount must be greater than 0').max(10000000),
    currency: z.string().trim().length(3).toUpperCase().default('INR'),
    category: z.enum(EXPENSE_CATEGORIES),
    merchant: z.string().trim().min(2).max(80),
    occurredOn: z.string().regex(DATE_REGEX, 'occurredOn must be in YYYY-MM-DD format'),
    note: z.string().trim().max(200).optional().default(''),
  })
  .strict();

export const monthQuerySchema = z.object({
  month: z.string().regex(MONTH_REGEX, 'month query param must be YYYY-MM'),
  category: z.enum(EXPENSE_CATEGORIES).optional(),
});

export function createFinanceStore() {
  const budgets = new Map(); // key: `${month}:${category}`
  const expenses = [];

  function evaluateBudgetAlert(month, category) {
    const budget = budgets.get(`${month}:${category}`);
    const spentAmount = Number(
      expenses
        .filter((e) => e.month === month && e.category === category)
        .reduce((sum, e) => sum + e.amount, 0)
        .toFixed(2)
    );

    if (!budget) {
      return {
        status: 'no_budget',
        category,
        month,
        spentAmount,
        limitAmount: null,
        utilizationPercent: null,
        message: `No monthly budget configured for ${category} in ${month}`,
      };
    }

    const utilizationPercent = Number(((spentAmount / budget.limitAmount) * 100).toFixed(1));
    let status = 'ok';
    let message = `${category} spend is within budget (${utilizationPercent}%)`;

    if (utilizationPercent > 100) {
      status = 'exceeded';
      message = `Budget exceeded for ${category} in ${month} (${utilizationPercent}% of ${budget.limitAmount})`;
    } else if (utilizationPercent >= budget.alertThresholdPercent) {
      status = 'warning';
      message = `Approaching budget limit for ${category} in ${month} (${utilizationPercent}% >= ${budget.alertThresholdPercent}% threshold)`;
    }

    return {
      status,
      category,
      month,
      spentAmount,
      limitAmount: budget.limitAmount,
      alertThresholdPercent: budget.alertThresholdPercent,
      utilizationPercent,
      message,
    };
  }

  return {
    upsertBudget(input) {
      const key = `${input.month}:${input.category}`;
      const now = new Date().toISOString();
      const existing = budgets.get(key);
      const record = {
        id: existing?.id ?? `BDG-${randomUUID().slice(0, 8)}`,
        ...input,
        updatedAt: now,
      };
      budgets.set(key, record);
      return record;
    },

    addExpense(input) {
      const month = input.occurredOn.slice(0, 7);
      const expense = {
        id: `EXP-${randomUUID().slice(0, 8)}`,
        ...input,
        month,
        createdAt: new Date().toISOString(),
      };
      expenses.push(expense);

      return {
        expense,
        budgetAlert: evaluateBudgetAlert(month, input.category),
      };
    },

    listExpenses({ month, category }) {
      const filtered = expenses.filter(
        (e) => e.month === month && (!category || e.category === category)
      );

      const totalsByCategory = {};
      for (const item of filtered) {
        totalsByCategory[item.category] = Number(
          ((totalsByCategory[item.category] || 0) + item.amount).toFixed(2)
        );
      }

      return {
        month,
        count: filtered.length,
        totalsByCategory,
        expenses: filtered,
      };
    },

    getMonthlyAlerts(month) {
      const alerts = [];
      for (const budget of budgets.values()) {
        if (budget.month !== month) continue;
        const alert = evaluateBudgetAlert(month, budget.category);
        if (alert.status === 'warning' || alert.status === 'exceeded') {
          alerts.push(alert);
        }
      }
      return { month, alertCount: alerts.length, alerts };
    },
  };
}
