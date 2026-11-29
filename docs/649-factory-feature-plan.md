# Feature splitting and builder rules

[Issue 649](https://github.com/leonvanzyl/codeden/issues/649) describes a project that wants to send a saved-search picker and its API to different builders. The parent tracks the feature. Each child has its own scope, acceptance criteria, dependencies, and labels.

On branch `feat/649-factory-splitting-and-builder-rules`, based on the fork's published `main` at `b7be1c4a`. The existing whole-feature workflow is the default.

| Work | Acceptance and verification | Owner | Status |
| --- | --- | --- | --- |
| Contracts and dispatch | Optional project settings for whole, approval, and automatic planning, split guidance, label criteria and ordered builder rules. Old settings and items still load. Dispatch uses current issue labels and records the first match or the ordinary builder fallback. Validate payloads, dependency graphs and provider/model availability. | GPT-6.2 Sol High | Ready |
| Planning and execution | Decide before any builder starts. Approval holds external writes. Materialize linked scoped issues idempotently, including after a partial failure or restart. Classify children individually. Independent work can run together, dependent work waits for merged prerequisites. Track the parent without starting its own builder. Preserve trust, pause and capacity rules. | GPT-6.2 Sol High | After contracts |
| Factory Tuning and item UI | Edit planning mode, guidance, classification criteria and ordered rules. Review proposed splits and see relationships, progress, blocking dependencies and builder reasoning on work items. Exercise the interactions and capture screenshots. | Claude Opus 5.5 | After contracts |
| Independent verification | Exercise the saved-search example, manual label correction, unavailable model fallback, rejected and approved splits, retry/recovery and the default path using deterministic fixtures. Review contracts, persistence, orchestration and UI. | GPT-6.2 Sol Medium | After implementation |

The server and UI share contracts and decision endpoints. Keep GitHub writes behind the existing port and exercise failure cases with the repository's fake GitHub. Update the factory guide, design and changelog fragment. Validate with typecheck, lint, the fast test suite and build. The review PR targets `bradvin/codeden:main` and includes screenshots of the implemented flows.

GPT-6.2 Astra High coordinates integration. The owner authorized an uncapped run.
