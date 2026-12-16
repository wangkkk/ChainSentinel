# Feature status

Last updated: 2026-12-16

This is the implementation ledger. "Initial" means code exists but has not yet passed end-to-end verification. A feature is complete only after implementation and verification.

| Area | Status | Notes |
|---|---|---|
| Private repository and develop workflow | Complete | Private repo; work is on develop |
| Monorepo foundation | Complete | pnpm workspace and shared package |
| Fastify API | Initial | Health, chain catalogue, source-bundle submission, task status and findings queries |
| PostgreSQL access | Initial | Connection pool, startup migration runner, transactional task creation |
| Database migrations | Initial | Baseline plus versioned SQL migrations; rollback tooling pending |
| Redis / BullMQ producer | Initial | UUID task IDs and retry/backoff defaults |
| BullMQ worker | Initial | Loads persisted source version, calls scanner, records task state |
| Source bundle ingestion | Initial | Bounded JSON source files stored in contract_versions; manual source is not explorer-verified |
| Python scanner service | Initial | Request validation and engine inventory; no real engine execution |
| Slither execution | Planned | Requires isolated runner and pinned compiler support |
| Aderyn execution | Retired | Upstream project archived in November 2026; not a supported default dependency |
| Finding normalization/deduplication | Initial | Canonical categories, engine-independent fingerprints, transactional persistence, task-scoped query API |
| Finding repository integration tests | Initial | PostgreSQL-backed tests added to CI; latest run must pass before verification |
| Chain RPC smoke checks | Initial | Read-only mainnet chain ID and block-height checks; no listeners or contract discovery |
| Chain listeners | Planned | Ethereum, BNB Chain, Base; backfill and reorg handling required |
| Explorer source acquisition | Planned | API keys/rate limits to be handled |
| Contract/version tracking | Initial | Manual source versions stored; automated ingestion pending |
| API authentication and rate limiting | Planned | Do not expose API publicly until implemented |
| Next.js dashboard | Planned | Not started |
| Email / Telegram disclosure | Planned | Human approval; disabled by default |
| CI | Initial | API typecheck/build/unit + PostgreSQL integration tests, Python tests, Compose config and read-only chain smoke checks |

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
- [ ] Finding normalization and persistence verified against PostgreSQL
- [ ] API/worker/scanner end-to-end and failure-recovery tests

### M2 — Chain discovery
- [ ] viem listeners for the three EVM chains
- [ ] Reconnect, backfill, and reorg handling
- [ ] Verified-source collection and rate limiting
- [ ] Proxy/implementation tracking

### M3 — Operations and disclosure
- [ ] Dashboard and review queue
- [ ] Contact verification and audit trail
- [ ] Optional email/Telegram delivery with human approval

A checked item means code has been added, not necessarily that the production workflow is verified. Update this table only after the corresponding CI or runtime evidence exists.
