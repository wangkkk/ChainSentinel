# Architecture

## Service boundaries

| Component | Responsibility | Initial state |
|---|---|---|
| API | HTTP interface, input validation, source-bundle submission, task status | Initial implementation |
| PostgreSQL | Contract identity, source versions, scan task lifecycle, results | Pool and versioned SQL migrations |
| Queue | Durable asynchronous scan jobs and retries | BullMQ producer configured |
| Worker | Claim persisted tasks, call scanner, update task state | Initial implementation |
| Scanner | Validate source bundle and expose engine inventory | Does not execute engines |
| Sandbox runner | Execute analyzers with resource and network isolation | Planned |
| Chain listener | Discover deployments and track chain state | Planned |
| Source collector | Fetch and preserve verified source bundles | Planned |
| Dashboard | Review and operations UI | Planned |
| Disclosure manager | Contact verification, approval, audit trail | Planned |

## Current data flow

1. An operator submits a chain, EVM address, and source bundle to the API.
2. The API validates file paths and size, hashes the source bundle, and transactionally stores the contract, source version, and UUID scan task.
3. The API submits the task ID to BullMQ.
4. The worker claims the task, loads the stored source version, and calls the Python scanner service.
5. The scanner currently validates the request and reports that execution is blocked until a dedicated sandbox runner is deployed.
6. The worker records the task as `blocked`. It records engine results only after a scanner response explicitly reports a completed run.

## Target data flow

1. Chain listeners discover deployments and source collectors retrieve verified source.
2. The API/ingestion service records contract versions and enqueues scan tasks.
3. Workers invoke isolated scanner runners.
4. Engine output is normalized into a shared finding model.
5. Findings are correlated by stable fingerprints and stored with evidence.
6. Disclosure cases remain in a review queue until explicitly approved.

## Design constraints

- Do not count multiple engine alerts as independent vulnerabilities without correlation.
- Keep raw engine output for auditability.
- Mark source-unverified contracts clearly; do not claim source-level analysis when source is unavailable.
- Pair WebSocket ingestion with reconnect and block backfill logic.
- Run analysis tools with time, memory, filesystem, process, and network limits.
- Keep concurrency low on small VPS instances.
