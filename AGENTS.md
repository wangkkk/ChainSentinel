# Repository agent instructions

Before making any change in this repository:

1. Read `docs/CODEX_HANDOFF.md` first. It is the consolidated product, implementation, validation, and remaining-work handoff.
2. Read `.agents/skills/chainsentinel-continuation/SKILL.md`.
3. Read `docs/continuation-status.md` and `docs/feature-status.md`.
4. Inspect the current `develop` HEAD and the latest GitHub Actions run before continuing.
5. Work only on `develop`. Do not modify or merge `main` without explicit owner approval.
6. Continue the in-scope roadmap until implementation and CI verification are complete.

The owner explicitly defers four areas: multi-user data isolation (Workspace/Tenant), contact management, human vulnerability disclosure approval, and notification delivery status tracking. Do not implement these areas.
