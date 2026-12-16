# Database model

The baseline schema is `database/001_initial.sql`. Incremental migrations live in `database/migrations/` and are applied by the API at startup. Applied versions are recorded in `schema_migrations`.

| Table | Purpose |
|---|---|
| chains | Supported networks and enablement |
| contracts | Unique contract per chain/address |
| contract_versions | Source and bytecode snapshots |
| scan_tasks | Scan lifecycle and source-version reference |
| scan_results | Per-engine execution result and raw output |
| vulnerabilities | Deduplicated normalized findings |
| vulnerability_evidence | Evidence linked to engine runs |
| notifications | Outbound notification review and delivery state |

## Modeling decisions

- A contract is identified by `(chain_id, address)`.
- Contract versions are separate from contract identity. Source bundles are stored as JSONB and identified by a SHA-256 source hash.
- A scan task references the exact contract version submitted for analysis.
- One scan task may invoke several engines, so tasks and engine results are separate.
- Vulnerabilities are deduplicated by contract and engine-independent fingerprint. The fingerprint includes chain, address, source hash, canonical category, normalized path, and source line; engine-specific rule IDs are deliberately excluded.
- Evidence is retained per engine run, including engine rule ID, source range, snippet, and raw finding, to preserve provenance.
- A vulnerability record represents the normalized issue; multiple engines can contribute separate evidence rows to that same record. Source versions are included in the fingerprint and referenced by the vulnerability record.
- Notifications default to `pending_review`.

## Current persistence behavior

The API uses a PostgreSQL connection pool. Scan submission writes or updates the contract, stores the source bundle/version, and inserts a UUID task in one transaction. It then enqueues the task in BullMQ. If queue submission fails, the persisted task is marked failed.

The worker records `queued`, `running`, `blocked`, `failed`, or `completed` state transitions. Engine results are stored separately when the scanner reports a completed run. Completed engine results and normalized findings are persisted in one database transaction. The task's engine results, vulnerability upserts, evidence rows, and completed state commit together. The API exposes task-scoped findings through `GET /api/v1/scans/{taskId}/findings`.

The migration runner applies the idempotent baseline once and then sorted SQL files in `database/migrations`. Backups and migration rollback procedures still need to be added before production use.
