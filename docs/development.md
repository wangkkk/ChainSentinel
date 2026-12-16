# Development setup

## Requirements

- Docker Engine and Docker Compose plugin
- Node.js 22 or later and pnpm 9.15.5 for local development
- Python 3.12 for scanner development

## Start with Docker

1. Copy `.env.example` to `.env`.
2. Change `POSTGRES_PASSWORD` in `.env`.
3. Run:

   ```bash
   docker compose -f deploy/docker-compose.yml up --build
   ```

4. Verify:
   - API: `GET http://localhost:3000/health`
   - Scanner: `GET http://localhost:8000/health`
   - Engine inventory: `GET http://localhost:8000/api/v1/engines`

Compose starts PostgreSQL, Redis, the API, the queue worker, and the Python scanner. The API applies database migrations before it starts accepting requests. The worker starts after the API health check succeeds.

## Submit a source bundle

Use `POST /api/v1/scans` with a chain, contract address, and one or more source files. The API persists the contract/version/task and queues the UUID task. Poll `GET /api/v1/scans/{taskId}` for its state.

The current scanner intentionally does not execute source code. The worker records the task as `blocked` until an isolated, network-disabled execution runner with resource limits is available. Do not treat a blocked task as a completed security scan.

## Run API locally

Start PostgreSQL and Redis, configure `DATABASE_URL` and `REDIS_URL`, then run:

```bash
corepack enable
pnpm install
pnpm dev:api
```

In a second terminal, run the worker with the same environment and `SCANNER_URL`:

```bash
pnpm --filter @chainsentinel/api dev:worker
```

## Conventions

- Validate inputs at service boundaries.
- Keep chain-specific logic out of generic API handlers.
- Never execute untrusted Solidity source in the API or scanner service process.
- Each scanner engine must have an adapter and emit the shared normalized result shape.
- Add tests and update documentation with every meaningful feature.
- Develop on `develop`; merge reviewed, working increments into `main`.
