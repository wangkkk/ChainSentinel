---
name: chainsentinel-continuation
description: Continue implementing and validating the ChainSentinel roadmap across sessions. Use this skill whenever work resumes on the ChainSentinel repository.
---

# ChainSentinel Continuous Development

## Mission

Continue implementing the ChainSentinel project until all in-scope requested capabilities are implemented, documented, tested, and verified. Work in complete functional slices rather than stopping after tiny isolated changes.

The owner explicitly defers these four areas. Never implement them unless the owner changes the instruction:

- Multi-user data isolation (Workspace / Tenant). All accounts currently share one business data space; do not add tenant scoping or row-level isolation in this development scope.
- Contact management.
- Human disclosure approval workflows.
- Notification delivery status tracking.

Email and Telegram delivery remain in scope. External messages must be explicitly initiated by an authorized operator with recipient and content supplied. Optional internal operational alerts must be disabled by default, use deployment-configured internal channels only, and must never disclose vulnerabilities to affected projects automatically.

## Repository rules

1. Work on `develop` only. Do not modify, merge, rebase, or push `main` unless explicitly requested.
2. Inspect the current branch, latest commit, CI runs, `docs/feature-status.md`, and this file before editing.
3. Preserve existing architecture and conventions. Make complete, reviewable changes: schema/migration, API, UI, tests, docs, and changelog where applicable.
4. Do not claim a feature is complete because it compiles. Run unit, integration, container, and E2E tests appropriate to the feature and inspect CI logs.
5. On failure, diagnose the real root cause and fix it. Never skip or weaken meaningful tests to manufacture a green build.
6. Do not put secrets, API keys, tokens, SMTP credentials, bot tokens, or production endpoints in source or commits.
7. Never provision paid cloud resources or send real external notifications without explicit authorization.
8. Do not claim work continues in the background after a session ends. Keep `docs/continuation-status.md` accurate so another session can resume.
9. Avoid excessive progress polling. Report meaningful completed work, commit SHAs, actual test outcomes, and remaining blockers.

## Current architecture

- Monorepo: TypeScript/Node.js 22, pnpm workspace, Fastify API, PostgreSQL, Redis/BullMQ, Python analysis services, Next.js console.
- Supported EVM networks: Ethereum (1), BNB Smart Chain (56), Base (8453), Polygon PoS (137), Arbitrum One (42161), OP Mainnet (10), Avalanche C-Chain (43114).
- Chain RPCs are configured via per-chain `*_RPC_URL` and `*_RPC_URLS` environment variables. Unconfigured chains must be skipped by the live monitor rather than producing noisy failures.
- Analysis engines: Slither, Wake, Mythril, Foundry, and Echidna. The 12 preinstalled Solidity versions are 0.4.26, 0.5.17, 0.6.12, 0.7.6, 0.8.0, 0.8.17, 0.8.20, 0.8.24, 0.8.26, 0.8.28, 0.8.29, and 0.8.30.
- Compiler selection must match the source pragma. Wake uses request-level `--target-version`; Slither, Mythril, Foundry, and Echidna use per-request/per-process compiler selection. Never rely on one global mutable compiler setting across concurrent tasks.
- Vulnerability findings are normalized and deduplicated across engines. Risk score is a 0–100 heuristic based on severity and confidence; it is not CVSS and must not be described as exploitability probability.
- Vulnerability triage supports needs_review, confirmed, false_positive, accepted_risk, and resolved. false_positive and accepted_risk require a reason. Changes are recorded in triage history and audit logs.
- Contract discovery includes historical backfill, live block monitoring, verified source acquisition, proxy detection (EIP-1967, Beacon, EIP-1167, EIP-2535 Diamond), and normalized findings.
- Migrations live in `database/migrations` and are applied lexicographically by `apps/api/src/database.ts`.
- CI workflow: `.github/workflows/ci.yml`; Compose E2E scripts live under `scripts/`.
- Multi-user authentication/RBAC, MFA/TOTP, email verification, email/Telegram notification adapters, asynchronous XLSX export, and backup/restore scripts are implemented; use current CI and feature-status docs to determine verification status.
- The service-level Bearer token is an admin-equivalent operational credential. Never inject it into the Web container or expose it to browsers.
- Analysis runners must remain isolated, resource-limited, and without Docker socket access.

## In-scope remaining roadmap

Use the actual repository and `docs/feature-status.md` as the source of truth. Current areas still needing work or deeper verification include:

1. **Complete CI and end-to-end verification**
   - Verify the full compiler matrix in all runner images.
   - Run full Docker Compose E2E for auth/RBAC, scanning, history discovery, continuous monitoring, custom rules, Foundry/Echidna, triage, and backup/restore.
   - Fix all failures at their root cause and update status docs only after verified results.
2. **Proxy coverage**
   - EIP-2535 Diamond loupe/facet discovery is implemented: facet addresses and selectors are persisted, each facet is queued for source retrieval, and stale proxy target relations are removed on re-detection. Verify the current HEAD with tests.
   - Continue expanding proxy upgrade history, stale-facet cleanup, and adversarial/malformed loupe-response tests.
3. **Vulnerability analysis**
   - Expand custom AST matcher coverage and rule lifecycle tests.
   - Improve risk scoring with transparent, evidence-based factors; keep it clearly distinct from CVSS unless a valid CVSS implementation is added.
   - Keep false-positive/accepted-risk reasons and triage history auditable.
4. **Chain coverage**
   - Seven EVM networks are wired in. Add further networks only with chain ID validation, RPC failover, source-provider compatibility, DB migration, scanner validation, UI, docs, and live RPC smoke tests.
   - Non-EVM chains require a separate architecture and must not be represented as EVM-compatible.
5. **Security and tenancy**
   - Multi-user data isolation is explicitly deferred in `TODO.md`; preserve and document the current shared-workspace behavior. Do not implement tenant scoping or row-level isolation unless the owner changes the instruction.
   - Add security, dependency, authorization, and abuse-case tests.
6. **Production readiness**
   - Run performance/load tests, backup/restore rehearsals, operational alert checks, and deployment hardening.
   - Real Oracle Cloud provisioning and soak tests are external prerequisites; do not create paid resources without authorization.

## Required completion process

For each functional slice:

1. Read relevant code, schema, tests, and docs before editing.
2. Implement backend, migration, frontend, and observability changes together where relevant.
3. Add unit tests plus DB/container/E2E coverage appropriate to the behavior.
4. Update Chinese docs, `docs/feature-status.md`, `CHANGELOG.md`, and this continuation status.
5. Commit to `develop` with a descriptive message.
6. Inspect the exact commit's CI jobs and logs. Do not merge to `main` without explicit instruction.
7. Leave an accurate continuation note with current HEAD, CI run, completed work, and the next concrete task.


## Fuzz Runner / Echidna output contract
- Echidna 2.4 may emit diagnostic lines and its JSON campaign on stderr rather than stdout. Parse both streams and extract a complete campaign object; do not treat non-empty stderr alone as a failure.
- A campaign that reaches `testLimit` or its configured timeout can finish successfully while individual properties still carry status `fuzzing`. Determine campaign completion from campaign-level `success` / `error` fields and process exit code. Only `solved` indicates a falsified property; an `error` status is an execution error, not automatically a vulnerability finding.
- Cover mixed log+JSON stderr and the full Runner API path in regression tests. Do not mark Foundry/Echidna complete until CI E2E passes.
