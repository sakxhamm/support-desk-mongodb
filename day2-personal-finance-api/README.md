# Day 2 – REST API Design: Personal Finance Tracker

A REST API for a **Personal Finance Tracker** focused on **expense categorization** and **monthly budget alerts**, with 4 core endpoints, strict Zod validation, structured error responses, automated tests, and `curl` verification evidence.

![Personal Finance REST API Screenshot](docs/screenshot.jpg)

## Setup & Running

```bash
cd day2-personal-finance-api
npm install
npm start   # Listening on http://localhost:3003
npm test    # Runs 5 automated integration tests (5/5 passing)
```

## 4 REST Endpoints

### 1. Create / Update Monthly Budget — `POST /api/v1/budgets`
- **Validation**: `category` (`food | transport | utilities | entertainment | healthcare | savings`), `month` (`YYYY-MM`), `limitAmount` (`> 0`), `alertThresholdPercent` (`50–100`, default `80`).
- **Request**:
  ```json
  { "category": "food", "month": "2026-11", "limitAmount": 5000, "alertThresholdPercent": 80 }
  ```
- **Response (`201 Created`)**:
  ```json
  {
    "data": {
      "id": "BDG-...",
      "category": "food",
      "month": "2026-11",
      "limitAmount": 5000,
      "alertThresholdPercent": 80,
      "updatedAt": "2026-11-30T..."
    }
  }
  ```

### 2. Log Categorized Expense + Evaluate Budget Alert — `POST /api/v1/expenses`
- **Validation**: `amount` (`> 0`), `currency` (3-letter ISO, default `INR`), `category`, `merchant` (`2–80` chars), `occurredOn` (`YYYY-MM-DD`), optional `note`.
- **Response (`201 Created`)**: Returns the created expense plus live `budgetAlert` (`ok`, `warning`, `exceeded`, or `no_budget`).

### 3. List Categorized Monthly Expenses — `GET /api/v1/expenses?month=YYYY-MM&category=...`
- **Validation**: `month` (`YYYY-MM`, required), `category` (optional enum).
- **Response (`200 OK`)**: Returns `{ month, count, totalsByCategory, expenses }`.

### 4. Retrieve Active Monthly Budget Alerts — `GET /api/v1/budgets/alerts?month=YYYY-MM`
- **Validation**: `month` (`YYYY-MM`, required).
- **Response (`200 OK`)**: Returns `{ month, alertCount, alerts }` for all categories at or above their `alertThresholdPercent`.

## Sample Validation Error Response (`422 Unprocessable Entity`)

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Request validation failed",
    "details": [
      { "field": "amount", "message": "amount must be greater than 0" },
      { "field": "category", "message": "Invalid enum value..." },
      { "field": "occurredOn", "message": "occurredOn must be in YYYY-MM-DD format" }
    ]
  }
}
```

## Design Decisions

1. **Inline Budget Evaluation on Expense Creation**: `POST /api/v1/expenses` immediately returns `budgetAlert` alongside the created expense so mobile/web clients can display a warning toast without a second round-trip.
2. **Idempotent Monthly Budget Upsert**: Keying budgets by `${month}:${category}` prevents duplicate budget rules for the same category in a given month.
3. **`422` vs `400`**: Syntactically broken JSON returns `400 BAD_REQUEST`, while well-formed JSON failing domain/schema rules returns `422 VALIDATION_ERROR` with field-level details.

## Verification Evidence

- **Automated Tests**: `npm test` passed **5/5** tests (`tests/financeApi.test.js`).
- **`curl` Output**: Captured in [docs/curl-evidence.txt](docs/curl-evidence.txt).
