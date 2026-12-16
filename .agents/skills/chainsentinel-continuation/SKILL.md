---
name: chainsentinel-continuation
description: Continue implementing and validating the ChainSentinel roadmap across sessions. Use this skill whenever work resumes on the ChainSentinel repository.
---

# ChainSentinel Continuous Development

## Mission

Continue the ChainSentinel implementation until every unfinished project feature requested by the owner is implemented, documented, and verified. The owner explicitly excludes these three feature areas from this mission:

- Contact management.
- Human disclosure approval workflows.
- Notification delivery status tracking.

Do not implement those excluded areas unless the owner later changes the instruction. Email and Telegram delivery is in scope. External messages to affected projects or contacts must be explicitly triggered by an authorized operator with supplied recipient/content. Optional automatic alerts are permitted only to deployment-configured internal operator channels, must be disabled by default, and must never act as automatic vulnerability disclosure.

## Non-negotiable repository rules

1. Work only on the `develop` branch. Do not modify, merge, rebase, or push to `main` unless the owner explicitly asks.
2. Inspect the current branch, recent commits, CI runs, feature-status document, and existing code before changing anything.
3. Preserve existing architecture and coding conventions. Prefer small, reviewable changes.
4. Every feature change must update relevant Chinese documentation, `docs/feature-status.md`, and `CHANGELOG.md` where appropriate.
5. Never mark a feature complete based only on compilation. Add unit, integration, and end-to-end coverage as appropriate and inspect the resulting CI run.
6. When CI fails, inspect the failing step and logs, fix the root cause, and rerun. Do not hide, skip, or weaken a meaningful test merely to get a green build.
7. Do not put secrets, API keys, SMTP credentials, Telegram bot tokens, or production addresses in source code, examples, logs, or commits.
8. Keep the user informed with concrete changes, commit SHAs, test results, and remaining blockers. Do not claim background work continues after the session ends.

## Current baseline and known architecture

- Monorepo: TypeScript/Node.js 22, pnpm workspace, Fastify API, PostgreSQL, Redis/BullMQ, Python scanner.
- EVM chains currently targeted: Ethereum, BNB Smart Chain, Base.
- Analysis engines: Slither and Wake; optional Mythril deep profile.
- Contract discovery includes historical backfill, live block monitoring, verified-source acquisition, proxy detection, normalized findings, and XLSX export.
- Web console: Next.js.
- Database migrations live in `database/migrations`; migration files are applied in lexicographic order by `apps/api/src/database.ts`.
- CI workflow: `.github/workflows/ci.yml`; Docker Compose E2E scripts live under `scripts/`.
- Multi-user authentication, RBAC, account lifecycle, session cookies, audit logs, and admin bootstrap are implemented. PostgreSQL-backed login brute-force protection, TOTP MFA (including reauthentication for password changes and MFA disable), and configurable email verification are implemented; inspect current code and latest CI before assuming verification is complete.
- The API service-level Bearer token is an admin-equivalent operational credential. It must never be injected into the Web container or exposed to browsers.
- Scanner runners must remain isolated and resource-limited. Do not mount the Docker socket into an analysis runner. Slither/custom-rule runner now has a preinstalled compiler matrix; Wake, Mythril, and Foundry/Echidna remain pinned to 0.8.30 until their own compiler selection and CI coverage are added.

## Remaining in-scope roadmap

Use the actual repository and `docs/feature-status.md` as the source of truth. Expected work includes:

1. **Authentication hardening**
   - Persistent login brute-force protection with account and source-IP limits (implemented; confirm current CI).
   - TOTP MFA with encrypted secrets, single-use recovery codes, and email verification are implemented; confirm current CI.
   - Email verification using a configurable outbound email provider (Resend integration and single-use expiring tokens implemented; confirm current CI).
   - Secure token storage, expiry, single-use semantics, rate limits, and audit events.
2. **Email and Telegram notifications**
   - Configurable provider credentials via environment variables (Resend and Telegram adapters implemented; confirm current CI).
   - Explicitly initiated, authorized delivery with recipient and message supplied by the operator.
   - Safe templates, escaping, timeouts, retries where appropriate, and no secret leakage.
   - Tests using fake/mock transports; no real messages during CI.
   - Do not add contact management or a disclosure approval/status workflow.
3. **Asynchronous large XLSX exports**
   - Queue-backed export jobs, persisted job metadata, bounded worker memory, download endpoint, expiry/cleanup, and access control (implemented; confirm current CI).
   - Preserve existing synchronous export for small result sets if appropriate.
4. **Foundry and Echidna fuzzing**
   - Isolated runners, CPU/memory/time/process limits, deterministic test fixtures, explicit property harnesses, no mainnet transactions, multi-RPC failover, and per-provider adaptive throttling (implementation in place; current CI has not yet verified the latest commit).
   - Findings must be traceable and normalized without claiming fuzzing proves safety.
5. **Production deployment and disaster recovery**
   - Oracle Cloud deployment guide/configuration, consistent backups, restore rehearsal, and health checks (scripts and docs implemented; backup/restore E2E is still pending; real OCI provisioning/soak tests remain external prerequisites; do not provision paid infrastructure without explicit authorization).
   - Secrets and firewall guidance, health checks, persistent volumes, restart policies, backups, restore procedure, monitoring, and load/soak tests.
   - Validate backup restoration in CI or a reproducible local test.
6. **Any other in-scope unfinished items found in docs or code**
   - Do not assume this list is exhaustive.
   - Reconcile duplicate/conflicting roadmap entries and correct headings/status inconsistencies.

## Required workflow when resuming

1. Read this skill, `README.md`, `docs/feature-status.md`, `CHANGELOG.md`, and relevant architecture/security docs.
2. Check current `develop` HEAD and recent GitHub Actions runs. Inspect any failed or in-progress CI job before feature work.
3. Identify the next smallest complete in-scope feature slice.
4. Implement database migration, API/service code, UI/configuration only where needed, tests, and documentation together.
5. Run typecheck, build, unit/integration tests, and relevant Docker Compose E2E.
6. Push commits only to `develop`; verify the resulting CI run.
7. Update `docs/feature-status.md` with separate implementation and verification status. Record real-world requirements (e.g. provider credentials or infrastructure) as deployment prerequisites, not as fabricated completed tests.
8. Repeat until all in-scope roadmap items are complete or a genuine external prerequisite blocks them.

## Definition of done

A feature is done only when:
- Code and migration are committed on `develop`.
- Configuration variables are documented in `.env.example` without real secrets.
- Unit/integration/E2E tests cover normal paths, invalid input, authorization, failure/retry behavior, and relevant security boundaries.
- CI passes for the current commit.
- Chinese user/developer documentation and feature status are accurate.
- Operational limitations and external prerequisites are stated plainly.

If a task is too large for one session, update `docs/continuation-status.md` with the exact commit, files changed, current CI run URL/ID, last verified step, failure details, and the next concrete action. Never write a vague "continue development" note.
