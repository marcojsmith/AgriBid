# Standing decisions

The owner's standing rules for agents. Coordinators put this page in every brief instead of repeating the rules. Add a new rule here, with its date, in the next PR.

## Merging

- Agents may merge once the review for the PR's tier has passed and the required checks (`Lint`, `Type check`, `Test`, `Build`) are green, with `~/.claude/skills/thread-orchestrator/scripts/merge-when-ready.sh` (owner, 2026-12-28).
- `--admin` only after that review has passed, never to skip it (owner, 2026-12-28).
- A worker merges only when its brief says so.

## Reviews (owner, 2026-12-28)

- The first review is Opus only for bidding and sale timing, money, auth and access scope, and schema or data migrations. Everything else is Sonnet.
- A recheck covers only the fix commits, on Sonnet.
- At most 2 review rounds per PR.

## Models and workers

- The coordinator proposes a line-up for each phase and the owner confirms it (owner, 2026-12-23).
- Every handoff launch names its model.
- No silent model swaps: if a model is unavailable or at its limit, say so and propose a replacement.
- At most two workers across all tracks, unless the owner asks for more (owner, 2026-12-24).
- Fable 5.2 and GPT-6.2 Astra only when the owner names them (owner, 2026-12-10; source: `thread-orchestrator` skill).
- **(to confirm)** Routing aliases: no owner rule that defines a model alias was found in the repo or in recent threads. A 2026-12-14 coordinator handoff says routing comes from recent failed runs, not from `model-router/quota.md`, which was stale.

## Production

- Read-only for agents. Any production read beyond public pages (for example the retiming queue preflight) needs the owner's OK each time.
- Workers make no production writes, settings changes or ops.
- Automatic settlement being off is intended. Don't raise it (owner, 2026-12-25).

## Test users and backends

- Production and development share one Clerk instance. Use the existing `perf-{new,id,address,deposit,status,buyer,seller,admin}+clerk_test@example.com` users; do not create new ones (owner, 2026-12-24).
- Tests only sign these users in. They never change Clerk users or settings ([ADR 0061](decisions/0061-browser-test-harness.md), [ADR 0062](decisions/0062-load-test-acting-identities.md)).
- Keys are in the git-ignored `.env.local`. The audit backend's admin key and saved sign-ins are in `~/docker/agribid-perf` ([perf scripts](../scripts/perf/README.md)). Never write secrets into the repo or a thread.

## Shared machine and worktrees

- Run heavy local jobs (load tests, audits, e2e, the full gate) under the machine lock: `bash ~/.claude/skills/thread-orchestrator/scripts/machine-lock.sh run --label "<wp>" -- <cmd>`.
- Keep a worktree until its PR is merged or closed.
- Never use the shared git stash without a unique tag.

## Versions, ADRs and the changelog

Follow [`AGENTS.md`](../AGENTS.md).
