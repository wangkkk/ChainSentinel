# Scanning pipeline

## Planned engine order

1. Validate source and compiler metadata.
2. Run Slither as the primary static analyzer.
3. Run Aderyn as a second static analyzer.
4. Apply ChainSentinel custom rules.
5. Trigger deeper analysis such as Mythril based on risk.
6. Use Foundry/Echidna only where a suitable harness and security properties exist.
7. Correlate findings and assess confidence before review.

## Engine adapter contract

Every adapter should report engine name/version, execution status, duration, normalized findings, rule ID, severity, confidence, source location where available, stable fingerprint, concise evidence, and a reference to raw output.

## Resource and safety requirements

- Execute tools in isolated containers/workspaces, never in the API or scanner service process.
- Enforce wall-clock timeout, memory, CPU, process-count, output-size, and disk limits.
- Disable outbound network access during analysis.
- Treat submitted source files and build metadata as untrusted input.
- Do not run exploit transactions against public networks.
- Fuzzing requires a controlled local fork or test harness and explicit safety constraints.
- No findings does not mean a contract is safe.

## Current implementation

The API accepts a bounded source bundle, validates relative file paths, hashes the bundle, and persists it as a contract version. The BullMQ worker loads the stored version and calls the Python scanner service. The worker persists task state and marks a task `blocked` when the scanner cannot execute it.

The Python service validates the request shape, canonical relative paths, duplicate paths, and bundle size. Pytest coverage exercises the health endpoint, engine inventory, valid submissions, invalid addresses, path traversal, duplicate paths, Windows absolute paths, and oversized bundles. It deliberately does not execute Slither or Aderyn yet. The isolated runner, engine adapters, normalized findings, and vulnerability deduplication remain unimplemented. This is a safe pipeline skeleton, not a functioning vulnerability scanner.

## Finding normalization and provenance

Engine findings are converted into a shared representation before persistence. The canonical category is inferred from rule identifiers and finding text; the engine's own rule ID remains attached to its evidence. A stable SHA-256 fingerprint uses the chain, contract address, source bundle hash, canonical category, normalized file path, and line number. This lets different engines report the same category at the same source location without creating duplicate vulnerability records.

Each engine run is stored separately. Its findings upsert the normalized vulnerability and add an evidence record containing the engine/rule provenance, source range, snippet, and raw finding. The engine results, vulnerabilities, evidence, and task completion state are committed in one transaction.

This is an initial normalization layer, not a complete semantic equivalence engine. Category inference is rule/text based and unknown rules fall back to an engine-rule-independent `other:<rule>` category only when no known category matches. It does not yet prove that two differently located findings are the same root cause.
