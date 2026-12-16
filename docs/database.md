# Database model

The initial SQL bootstrap is `database/001_initial.sql`.

| Table | Purpose |
|---|---|
| chains | Supported networks and enablement |
| contracts | Unique contract per chain/address |
| contract_versions | Source and bytecode snapshots |
| scan_tasks | Scan lifecycle |
| scan_results | Per-engine execution result and raw output |
| vulnerabilities | Deduplicated normalized findings |
| vulnerability_evidence | Evidence linked to engine runs |
| notifications | Outbound notification review and delivery state |

## Modeling decisions

- A contract is identified by `(chain_id, address)`.
- Contract versions are separate from contract identity, allowing proxy implementation or source changes to be tracked.
- One scan task may invoke several engines, so tasks and engine results are separate.
- Vulnerabilities are deduplicated by contract and stable fingerprint.
- Evidence is retained per engine run to preserve provenance.
- Notifications default to `pending_review`.

This is an initial schema, not a finalized migration system. Versioned migrations and a repository-level data access layer remain future work.
