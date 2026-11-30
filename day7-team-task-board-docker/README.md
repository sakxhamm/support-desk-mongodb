# Day 7 – Docker Compose & Dependencies: Team Task Board

A Docker Compose setup for a **Team Task Board** service (`api` + `postgres:16-alpine` `db`) modeling **task dependencies**, **status transitions**, and **activity history**, with environment variables, a named volume, health checks, and dependency readiness.

![Team Task Board Docker Compose & Tests](docs/screenshot.jpg)

## Architecture & Compose Features

- **Services (`compose.yaml`)**:
  - `db` (`postgres:16-alpine`): Stores `tasks`, `task_dependencies`, and `activity_history`.
  - `api` (`node:22-alpine` via `Dockerfile`): Express API exposing `/health` and `/api/v1/tasks/*`.
- **Environment Variables (`.env.example`)**: `PORT`, `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`, `DATABASE_URL` (`.env` is gitignored).
- **Named Volume**: `taskboard_pgdata` mounted at `/var/lib/postgresql/data` so tasks, dependencies, and activity logs persist across `docker compose down` and `docker compose up`.
- **Health Checks & Dependency Readiness**:
  - `db` uses `pg_isready -U ${POSTGRES_USER} -d ${POSTGRES_DB}` every `5s`.
  - `api` uses `depends_on: db: condition: service_healthy` plus an app-level `connectWithRetry` loop in `src/db.js`, and exposes `GET /health` (`SELECT 1` -> `200` / `503`).

## Setup & Running

```bash
cd day7-team-task-board-docker
cp .env.example .env
docker compose up -d --build
docker compose ps
```

### Verify Startup & Volume Persistence

```bash
# 1. Confirm both services report healthy
docker compose ps

# 2. Create prerequisite task #1 and dependent task #2
curl -s -X POST http://localhost:3002/api/v1/tasks \
  -H "Content-Type: application/json" \
  -d '{"title":"Provision Postgres volume","assignee":"aarav"}'

curl -s -X POST http://localhost:3002/api/v1/tasks \
  -H "Content-Type: application/json" \
  -d '{"title":"Run API smoke tests","assignee":"neha"}'

curl -s -X POST http://localhost:3002/api/v1/tasks/2/dependencies \
  -H "Content-Type: application/json" \
  -d '{"dependsOnId":1,"actor":"neha"}'

# 3. Restart containers (keeping named volume) and verify task #2 + history persist
docker compose down
docker compose up -d
curl -s http://localhost:3002/api/v1/tasks/2
```

## Assumptions

1. **Single-region / single-host Compose**: `db` is reachable on the Compose bridge network at hostname `db:5432` and `taskboard_pgdata` is a local Docker named volume.
2. **Idempotent schema bootstrap**: `initSchema()` runs `CREATE TABLE IF NOT EXISTS` on API startup so no separate migration container is needed for this prototype.
3. **Acyclic dependencies**: `task_dependencies` prevents self-dependency (`CHECK (task_id <> depends_on_id)`), and prerequisite completion is enforced when transitioning a task to `done`.

## Failure Case Demonstrated

- **Incomplete Dependency Guard (`409 DEPENDENCY_NOT_DONE`)**: Attempting `PATCH /api/v1/tasks/2/status` with `{ "status": "done" }` while prerequisite task `1` is still `todo` is rejected with HTTP `409` and returns the blocking tasks in `error.details.blockers`.
- **DB Unavailability (`503`)**: If Postgres is unreachable, `GET /health` fails its `SELECT 1` probe and returns `503 { "status": "unhealthy", "db": "disconnected" }`, causing the container healthcheck to mark `api` unhealthy.

## How It Was Tested

- `docker compose config --quiet`: Validated `compose.yaml` syntax and variable interpolation.
- `npm test` (`node --test tests/taskBoard.test.js`): Ran **3/3** automated tests covering `/health` (`200` / `503`), `connectWithRetry` recovery, `409 DEPENDENCY_NOT_DONE` failure case, prerequisite completion -> `done` transition, and `activity_history` audit logging (`CREATED`, `DEPENDENCY_ADDED`, `STATUS_CHANGED`).
- *(Note: Docker Desktop daemon was not running in this environment, so live `docker compose up` was not executed here; Compose config and API/DB logic were verified via `docker compose config` and `npm test`.)*
