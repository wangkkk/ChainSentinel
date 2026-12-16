# Architecture

## Service boundaries

| Component | Responsibility | Initial state |
|---|---|---|
| API | HTTP interface, validation, task submission | Scaffolded |
| Queue | Durable asynchronous scan jobs and retries | Producer configured |
| Scanner | Engine inventory and normalized scan interface | Health/inventory only |
| Chain listener | Discover deployments and track chain state | Planned |
| Source collector | Fetch and preserve verified source bundles | Planned |
| Database | Contracts, versions, tasks, findings, evidence | Initial schema |
| Dashboard | Review and operations UI | Planned |
| Disclosure manager | Contact verification, approval, audit trail | Planned |

## Data flow

1. A listener or operator submits a contract scan request.
2. The API validates the chain and EVM address.
3. A BullMQ job is created with retry and backoff settings.
4. A scanner worker will acquire source and execute enabled engines in an isolated workspace.
5. Engine output is normalized into a shared finding model.
6. Findings are correlated by stable fingerprints and stored with evidence.
7. Disclosure cases remain in a review queue until explicitly approved.

## Design constraints

- Do not count multiple engine alerts as independent vulnerabilities without correlation.
- Keep raw engine output for auditability.
- Mark source-unverified contracts clearly; do not claim source-level analysis when source is unavailable.
- Pair WebSocket ingestion with reconnect and block backfill logic.
- Run analysis tools with time, memory, filesystem, and network limits.
- Keep concurrency low on small VPS instances.
