# 0058 - CI enforces coverage; the commit hook no longer runs the tests

Date: 2026-12-26 | Status: Accepted

## Context

The coverage thresholds in `vitest.config.ts` were enforced nowhere: CI and the pre-commit hook both ran the tests without coverage. The hook also repeated the full suite that CI runs on every pull request, and that run was a large part of each commit's wait (#600).

## Decision

The owner approved both on 2026-12-26.

- The CI `Test` job runs `bun run test:coverage`, so a missed threshold fails a required check.
- The pre-commit hook keeps the `eslint-disable` check, lint-staged (including its type check) and the build, and drops the full test run.
- Before committing, run targeted tests for what changed.

## Consequences

- A failing test or a coverage drop outside the targeted tests shows up on the pull request, not at commit time. It still blocks the merge.
- The CI `Test` job takes longer, because coverage is measured.
