# Feature status

Last updated: 2026-12-16

This is the implementation ledger. A feature is complete only after code and basic verification exist.

| Area | Status | Notes |
|---|---|---|
| Private repository and develop workflow | Complete | Private repo; work is on develop |
| Monorepo foundation | Complete | pnpm workspace and shared package |
| Fastify API | Initial | Health, chain catalogue, scan enqueue |
| Redis / BullMQ producer | Initial | Producer configured; consumer pending |
| PostgreSQL schema | Initial | Bootstrap SQL; migrations/data layer pending |
| Python scanner service | Initial | Health and engine availability endpoints |
| Slither execution | Planned | Not executed |
| Aderyn execution | Planned | Not executed |
| Finding normalization/deduplication | Planned | Shared types only |
| Chain listeners | Planned | Ethereum, BNB Chain, Base |
| Explorer source acquisition | Planned | API keys/rate limits to be handled |
| Contract/version tracking | Initial | Tables defined; ingestion pending |
| Next.js dashboard | Planned | Not started |
| Email / Telegram disclosure | Planned | Human approval; disabled by default |
| Automated tests and CI | Planned | Add alongside working features |

## Milestones

### M0 — Repository foundation
- [x] Monorepo and shared contracts
- [x] API and scanner service skeletons
- [x] Docker Compose and environment template
- [x] Architecture, setup, API, schema, scanning, and safety docs
- [ ] Verify full build and container startup

### M1 — Working scan pipeline
- [ ] PostgreSQL access layer and versioned migrations
- [ ] BullMQ worker and task state transitions
- [ ] Source bundle input/storage model
- [ ] Isolated Slither adapter
- [ ] Isolated Aderyn adapter
- [ ] Finding normalization and deduplication

### M2 — Chain discovery
- [ ] viem listeners for the three EVM chains
- [ ] Reconnect, backfill, and reorg handling
- [ ] Verified-source collection and rate limiting
- [ ] Proxy/implementation tracking

### M3 — Operations and disclosure
- [ ] Dashboard and review queue
- [ ] Contact verification and audit trail
- [ ] Optional email/Telegram delivery with human approval

Update this table whenever a feature changes state.
