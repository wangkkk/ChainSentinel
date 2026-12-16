# Scanning pipeline

## Engine strategy

1. Validate source and compiler metadata.
2. Run Slither as the primary static analyzer in an isolated runner.
3. Apply ChainSentinel custom rules.
4. Evaluate maintained secondary analyzers before adding them to the default engine set.
5. Trigger deeper analysis such as Mythril based on risk and available compiler/build metadata.
6. Use Foundry/Echidna only where a suitable harness and explicit security properties exist.
7. Correlate findings and assess confidence before review.

Aderyn was previously considered as the second static analyzer. Its upstream project was retired and archived in November 2026, so fresh installations and ongoing security updates are no longer supported. It is not a required dependency. Existing historical results may still be ingested through a compatibility adapter, but the project must not depend on Aderyn for new deployments.

## Engine adapter contract

Every adapter should report engine name/version, execution status, duration, normalized findings, rule ID, severity, confidence, source location where available, stable fingerprint, concise evidence, and a reference to raw output. A missing executable or unsupported compiler must be reported as a skipped/blocked engine, never as a successful empty scan.

## Resource and safety requirements

- Execute tools in isolated containers/workspaces, never in the API or scanner service process.
- Enforce wall-clock timeout, memory, CPU, process-count, output-size, and disk limits.
- Disable outbound network access during analysis.
- Treat submitted source files and build metadata as untrusted input.
- Do not run exploit transactions against public contracts or attempt to access funds.
- Fuzzing requires a controlled local fork or test harness and explicit safety constraints.
- No findings does not mean a contract is safe.

## Current implementation

The API accepts a bounded source bundle, validates relative file paths, hashes the bundle, and persists it as a contract version. The BullMQ worker loads the stored version and calls the Python scanner service. The worker persists task state and marks a task `blocked` when the scanner cannot execute it.

The Python service validates the request shape, canonical relative paths, duplicate paths, and bundle size. Pytest coverage exercises the health endpoint, engine inventory, valid submissions, invalid addresses, path traversal, duplicate paths, Windows absolute paths, and oversized bundles. It does not execute Slither yet. The isolated runner and real engine adapters remain unimplemented. This is a safe pipeline skeleton, not yet a functioning vulnerability scanner.

## Finding normalization and provenance

Engine findings are converted into a shared representation before persistence. The canonical category is inferred from rule identifiers and finding text; the engine's own rule ID remains attached to its evidence. A stable SHA-256 fingerprint uses the chain, contract address, source bundle hash, canonical vulnerability category, normalized file path, and source line. This lets different engines report the same category at the same source location without creating duplicate vulnerability records.

Each engine run is stored separately. Its findings upsert the normalized vulnerability and add an evidence record containing the engine/rule provenance, source range, snippet, and raw finding. The engine results, vulnerabilities, evidence, and task completion state are committed in one transaction.

PostgreSQL integration coverage verifies cross-engine deduplication, evidence provenance, highest-severity selection, and transaction rollback. This remains an initial normalization layer, not a complete semantic equivalence engine. Category inference is rule/text based and does not prove that differently located findings share the same root cause.

## Chain connectivity checks

CI performs read-only JSON-RPC smoke checks against Ethereum, BNB Smart Chain, and Base mainnets. It verifies the reported chain ID and that a block height is returned. These checks verify RPC reachability only; they do not deploy contracts, exercise application methods, discover new deployments, or prove the chain listener is implemented.
