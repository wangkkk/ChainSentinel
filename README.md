# ChainSentinel

**ChainSentinel** is an EVM smart-contract security monitoring platform. The project aims to discover newly deployed contracts, collect verified source code, run layered security analysis, normalize findings, and manage responsible disclosure.

> **Status: early development.** The repository now has a persisted scan-task pipeline and source-bundle submission. The isolated analysis runner, actual Slither/Aderyn execution, chain ingestion, and automated disclosure are not implemented yet.

## Goals

- Monitor Ethereum, BNB Smart Chain, and Base.
- Discover deployments and track contract and proxy implementation changes.
- Retrieve verified source code from supported block explorers.
- Run multiple analysis engines through a consistent adapter interface.
- Correlate and deduplicate findings instead of simply adding engine alerts together.
- Prioritize evidence-backed findings and keep disclosure auditable.
- Keep outbound disclosure notifications disabled until explicitly configured and approved.

## Architecture

```text
Manual source bundle
       │
       ▼
 Fastify API ───────► PostgreSQL
       │                 │
       ▼                 │
 BullMQ / Redis          │
       │                 │
       ▼                 │
 Scan worker ◄───────────┘
       │
       ▼
 Python scanner service
       │
       ▼
 Isolated Slither / Aderyn runner (not implemented)
       │
       ▼
 Normalized findings and review queue (not implemented)
```

## Technology

- TypeScript, Node.js 22, pnpm workspaces
- Fastify API, BullMQ, Redis
- PostgreSQL
- Python FastAPI scanner service
- Slither and Aderyn as planned first analysis engines
- Docker Compose for local development

## Quick start

Requirements: Docker Engine with Compose plugin. Node.js 22+ and pnpm 9+ are needed for local development.

1. Copy `.env.example` to `.env`.
2. Change `POSTGRES_PASSWORD` in `.env`.
3. Start the services:

   ```bash
   docker compose -f deploy/docker-compose.yml up --build
   ```

4. Check:
   - API health: `http://localhost:3000/health`
   - Scanner health: `http://localhost:8000/health`
   - Scanner engine inventory: `http://localhost:8000/api/v1/engines`

Submit a source bundle with `POST /api/v1/scans` and poll `GET /api/v1/scans/{taskId}`. The task is currently expected to become `blocked` because the isolated engine runner has not been deployed. See [API reference](docs/api.md).

## Documentation

- [Architecture](docs/architecture.md)
- [Development setup](docs/development.md)
- [Configuration reference](docs/configuration.md)
- [Database model](docs/database.md)
- [Scanning pipeline](docs/scanning.md)
- [API reference](docs/api.md)
- [Security and responsible disclosure](docs/security.md)
- [Feature status and roadmap](docs/feature-status.md)
- [Changelog](CHANGELOG.md)

## Development workflow

- `main` is the stable branch.
- New work goes to `develop` first.
- Update the relevant documentation and feature ledger with every meaningful feature change.
- Mark a feature complete only after its implementation and verification are in place.

## Security principles

ChainSentinel is intended for defensive monitoring and responsible disclosure. Do not use it to exploit contracts, move funds, disrupt services, or test systems without authorization. Treat submitted source as untrusted input. Do not execute it outside a dedicated, network-disabled sandbox with enforced resource limits. Findings must be evidence-backed, deduplicated, and reviewed before disclosure. Automatic outbound notifications are not enabled.

## License

No open-source license has been selected. Until one is added, all rights are reserved by the repository owner.
