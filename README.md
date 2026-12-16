# ChainSentinel

**ChainSentinel** is an EVM smart-contract security monitoring platform. The project aims to discover newly deployed contracts, collect verified source code, run layered security analysis, normalize findings, and manage responsible disclosure.

> **Status: early development.** This repository currently contains the initial service foundation. Chain ingestion, source collection, actual engine execution, and automated disclosure are not implemented yet.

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
EVM networks
    │
    ▼
Chain listener ──► deployment records
                       │
                       ▼
                 Fastify API ──► BullMQ / Redis
                       │               │
                       ▼               ▼
                  PostgreSQL      Scanner workers
                                       │
                            Slither / Aderyn / rules
                                       │
                                       ▼
                              normalized findings
                                       │
                                       ▼
                           review & disclosure queue
                                       │
                                       ▼
                             dashboard / notifications
```

## Technology

- TypeScript, Node.js 22, pnpm workspaces
- Fastify API, BullMQ, Redis
- PostgreSQL
- Python scanner service
- Slither and Aderyn integration planned as the first analysis engines
- Docker Compose for local development and deployment

## Quick start

Requirements: Docker Engine with Compose plugin. Node.js 22+ and pnpm 9+ are needed for local development.

1. Copy `.env.example` to `.env`.
2. Change the local database password in `.env`.
3. Start the services:

   ```bash
   docker compose -f deploy/docker-compose.yml up --build
   ```

4. Check:
   - API health: `http://localhost:3000/health`
   - Scanner health: `http://localhost:8000/health`
   - Scanner engine inventory: `http://localhost:8000/api/v1/engines`

See [Development](docs/development.md) and [Configuration](docs/configuration.md) for details.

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

ChainSentinel is intended for defensive monitoring and responsible disclosure. Do not use it to exploit contracts, move funds, disrupt services, or test systems without authorization. Findings must be evidence-backed, deduplicated, and reviewed before disclosure. Automatic outbound notifications are not enabled in the current milestone.

## License

No open-source license has been selected. Until one is added, all rights are reserved by the repository owner.
