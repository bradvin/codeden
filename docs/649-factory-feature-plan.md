# Feature splitting and builder rules

[Issue 649](https://github.com/leonvanzyl/codeden/issues/649) describes a project that wants to send a saved-search picker and its API to different builders. The parent tracks the feature. Each child has its own scope, acceptance criteria, dependencies, and labels.

On branch `feat/649-factory-splitting-and-builder-rules`, based on the fork's published `main` at `b7be1c4a`. The existing whole-feature workflow is the default.

| Work | Acceptance and verification | Owner | Status |
| --- | --- | --- | --- |
| Contracts and dispatch | Optional project settings for whole, approval, and automatic planning, split guidance, label criteria and ordered builder rules. Old settings and items still load. Dispatch uses current issue labels and records the first match or the ordinary builder fallback. Validate payloads, dependency graphs and provider/model availability. | GPT-6.2 Sol High | Implemented in `3a49f24e` and `30ad6e73` |
| Planning and execution | Decide before any builder starts. Approval holds external writes. Materialize linked scoped issues idempotently, including after a partial failure or restart. Classify children individually. Independent work can run together, dependent work waits for merged prerequisites. Track the parent without starting its own builder. Preserve trust, pause and capacity rules. | GPT-6.2 Sol High | Implemented in `30ad6e73` |
| Factory Tuning and item UI | Edit planning mode, guidance, classification criteria and ordered rules. Review proposed splits and see relationships, progress, blocking dependencies and builder reasoning on work items. Exercise the interactions and capture screenshots. | Claude Opus 5.5 | Implemented in `0ebd2b76` |
| Independent verification | Exercise the saved-search example, manual label correction, unavailable model fallback, rejected and approved splits, retry/recovery and the default path using deterministic fixtures. Review contracts, persistence, orchestration and UI. | GPT-6.2 Sol Medium | Passed |

## Verification

The server and UI use the same decision endpoint and the same definition of work that needs a person. The daily digest includes pending split decisions and failed plans (`b4f22e07`). The factory guide and changelog describe the new settings (`644299be`).

- The factory tests cover recovery after a lost GitHub response, inherited trust, holds and stops during dispatch, stale decisions, dependency readiness, label changes, and model availability. GitHub sub-issue creation and linking were verified with the repository's fake GitHub transport.
- Browser checks covered approving and retrying plans, keeping a feature whole, navigating between a parent and its children, saving and reopening builder rules, and the mobile layout. Independent QA verified the board's merged count during and after the CI watch, and the saved settings when an incomplete row shares a label with a valid criterion.
- Workspace typecheck, lint, tests and build passed. The fast suite passed 4,999 tests with 43 skipped. The packed CLI installed, served its health endpoint and authenticated web UI, and passed its self-update tests against a local registry.
