# Changelog

Notable changes are recorded here.

## [0.1.0] - 2026-12-16

### Added
- Initial pnpm monorepo foundation.
- Fastify API with health, supported-chain catalogue, and scan-job submission.
- BullMQ queue producer with retry/backoff defaults.
- Python FastAPI scanner service with health and engine availability endpoints.
- Initial PostgreSQL schema for chains, contracts, versions, scan tasks, engine results, vulnerabilities, evidence, and notifications.
- Docker Compose development environment.
- Architecture, setup, configuration, database, scanning, API, security, and feature-status documentation.

### Not implemented yet
- Chain ingestion, explorer source acquisition, actual Slither/Aderyn execution, queue consumer, dashboard, and outbound notifications.
