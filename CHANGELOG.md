# Changelog

Notable changes are recorded here.

## [Unreleased] - 2026-12-16

### Added
- PostgreSQL-backed integration coverage for finding persistence, cross-engine deduplication, evidence provenance, severity selection, and transaction rollback.
- Read-only JSON-RPC smoke checks for Ethereum, BNB Smart Chain, and Base mainnets.
- CI PostgreSQL service for API integration tests.

### Changed
- Concurrent fingerprint conflicts now preserve the highest reported severity and confidence.
- Aderyn is no longer treated as a supported default engine because its upstream project has been retired and archived.
- Scanner documentation now distinguishes RPC connectivity checks from actual chain listeners and contract scanning.

### Not implemented yet
- Isolated Slither execution, maintained secondary analyzer integration, automated source acquisition, chain listeners, dashboard, and outbound notifications.
- Full API/Worker/Scanner end-to-end tests and live container startup verification.
