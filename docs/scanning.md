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

- Execute tools in isolated containers/workspaces.
- Enforce wall-clock timeout, memory, CPU, output-size, and disk limits.
- Disable outbound network access during analysis unless narrowly required.
- Do not run exploit transactions against public networks.
- Fuzzing requires a controlled local fork or test harness and explicit safety constraints.
- No findings does not mean a contract is safe.

## Current implementation

The Python service currently reports whether Slither and Aderyn executables are present. It does not execute either engine. The scan endpoint returns `not_implemented` until safe execution and source acquisition are ready.
