# Development setup

## Requirements

- Node.js 22 or later
- pnpm 9.15.5
- Python 3.12 for scanner development
- Docker Engine and Docker Compose plugin (recommended)

## Start with Docker

1. Copy `.env.example` to `.env`.
2. Change the database password before exposing any service.
3. Run:

   ```bash
   docker compose -f deploy/docker-compose.yml up --build
   ```

4. Verify:
   - API: `GET http://localhost:3000/health`
   - Scanner: `GET http://localhost:8000/health`
   - Engine inventory: `GET http://localhost:8000/api/v1/engines`

## Run API locally

```bash
corepack enable
pnpm install
REDIS_URL=redis://127.0.0.1:6379 pnpm dev:api
```

Redis must be running locally. The API currently exposes health, chain metadata, and scan-job submission. A queue consumer and end-to-end scan execution are not part of this milestone.

## Conventions

- Validate inputs at service boundaries.
- Keep chain-specific logic out of generic API handlers.
- Each scanner engine must have an adapter and emit the shared normalized result shape.
- Add tests and update documentation with every meaningful feature.
- Develop on `develop`; merge reviewed, working increments into `main`.
