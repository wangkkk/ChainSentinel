# Changelog

Notable changes are recorded here.

## [Unreleased] - 2026-12-16

### Added
- Canonical finding categories, engine-independent source-location fingerprints, transactional vulnerability/evidence persistence, and a task-scoped findings API.
- API unit tests for category normalization, deterministic fingerprints, cross-engine matching, and source-version/location separation.
- Scanner API validation tests for source paths, duplicate files, bundle size, and address format.
- PostgreSQL connection pool and startup migration runner with a versioned migration.
- Transactional scan submission that stores contracts, source versions, and UUID task records.
- Bounded source-bundle validation and SHA-256 source versioning.
- BullMQ worker with task-state tracking, scanner-service integration, and retry handling.
- Scan task status endpoint: `GET /api/v1/scans/{taskId}`.
- Compose worker service and dependency health checks.

### Changed
- Scanner API accepts and validates source bundles but intentionally blocks execution until an isolated runner is available.
- API health now checks both PostgreSQL and Redis.

### Not implemented yet
- Isolated Slither/Aderyn execution, automated source acquisition, chain listeners, dashboard, and outbound notifications. Database-backed finding persistence still needs integration tests against PostgreSQL.
- Runtime verification of the complete Docker pipeline and API/worker/database integration test coverage.
