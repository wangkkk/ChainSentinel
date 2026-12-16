# Feature status

Last updated: 2026-12-16

This is the implementation ledger. "Initial" means code exists but has not yet passed end-to-end verification. A feature is complete only after implementation and verification.

| Area | Status | Notes |
|---|---|---|
| Private repository and develop workflow | Complete | Private repo; work is on develop |
| Monorepo foundation | Complete | pnpm workspace and shared package |
| Fastify API | Initial | Health, chain catalogue, source-bundle submission, task status query |
| PostgreSQL access | Initial | Connection pool, startup migration runner, transactional task creation |
| Database migrations | Initial | Baseline plus versioned SQL migration; rollback tooling pending |
| Redis / BullMQ producer | Initial | UUID task IDs and retry/backoff defaults |
| BullMQ worker | Initial | Loads persisted source version, calls scanner, records task state |
| Source bundle ingestion | Initial | Bounded JSON source files stored in contract_versions; manual source is not explorer-verified |
| Python scanner service | Initial | Request validation, engine inventory, and automated validation tests; no engine execution |
| Slither execution | Planned | Requires isolated runner |
| Aderyn execution | Planned | Requires isolated runner |
| Finding normalization/deduplication | Initial | Canonical categories, engine-independent fingerprints, transactional vulnerability/evidence persistence, and task-scoped query API; database integration tests pending |
| Chain listeners | Planned | Ethereum, BNB Chain, Base |
| Explorer source acquisition | Planned | API keys/rate limits to be handled |
| Contract/version tracking | Initial | Manual source versions stored; automated ingestion pending |
| API authentication and rate limiting | Planned | Do not expose API publicly until implemented |
| Next.js dashboard | Planned | Not started |
| Email / Telegram disclosure | Planned | Human approval; disabled by default |
| CI | Initial | API typecheck/build/unit tests, Python syntax/tests, Compose config validation |
| Scanner tests | Initial | Python API validation tests run in CI; API/worker/database integration tests remain planned |

## Milestones

### M0 — Repository foundation
- [x] Monorepo and shared contracts
- [x] API and scanner service skeletons
- [x] Docker Compose and environment template
- [x] Architecture, setup, API, schema, scanning, and safety docs
- [x] CI checks for API typecheck/build, Python syntax/tests, and Compose configuration
- [ ] Verify Compose service startup and container health

### M1 — Working scan pipeline
- [x] PostgreSQL access layer and initial versioned migration runner
- [x] BullMQ worker and task state transitions
- [x] Source bundle input/storage model
- [ ] Isolated Slither adapter
- [ ] Isolated Aderyn adapter
- [x] Finding normalization and deduplication (implementation added; database integration verification pending)
- [ ] End-to-end and failure-recovery tests

### M2 — Chain discovery
- [ ] viem listeners for the three EVM chains
- [ ] Reconnect, backfill, and reorg handling
- [ ] Verified-source collection and rate limiting
- [ ] Proxy/implementation tracking

### M3 — Operations and disclosure
- [ ] Dashboard and review queue
- [ ] Contact verification and audit trail
- [ ] Optional email/Telegram delivery with human approval

The checked M1 items indicate that the implementation has been added; they do not imply that runtime verification has passed. Update this table whenever a feature changes state.
