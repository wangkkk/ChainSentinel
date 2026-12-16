# Changelog

Notable changes are recorded here.

## [Unreleased] - 2026-12-16

### Added
- Canonical finding categories, engine-independent source-location fingerprints, transactional vulnerability/evidence persistence, and a task-scoped findings API.
- API unit tests for category normalization, deterministic fingerprints, cross-engine matching, and source-version/location separation.
- PostgreSQL-backed integration coverage for cross-engine deduplication, evidence provenance, severity selection, and transaction rollback.
- Read-only JSON-RPC smoke checks for Ethereum, BNB Smart Chain, and Base mainnets.
- CI PostgreSQL service for API integration tests.
- Scanner API validation tests for source paths, duplicate files, bundle size, and address format.
- PostgreSQL connection pool and startup migration runner with a versioned migration.
- Transactional scan submission that stores contracts, source versions, and UUID task records.
- Bounded source-bundle validation and SHA-256 source versioning.
- BullMQ worker with task-state tracking, scanner-service integration, and retry handling.
- Scan task status endpoint: `GET /api/v1/scans/{taskId}`.
- Compose worker service and dependency health checks.

### Changed
- Concurrent fingerprint conflicts now preserve the highest reported severity and confidence.
- Aderyn is no longer treated as a supported default engine because its upstream project has been retired and archived.
- Scanner API accepts and validates source bundles but intentionally blocks execution until an isolated runner is available.
- API health checks both PostgreSQL and Redis.
- Scanner documentation distinguishes RPC connectivity checks from actual chain listeners and contract scanning.

### Not implemented yet
- Isolated Slither execution, maintained secondary analyzer integration, automated source acquisition, chain listeners, dashboard, and outbound notifications.
- Full API/Worker/Scanner end-to-end tests and live container startup verification.
