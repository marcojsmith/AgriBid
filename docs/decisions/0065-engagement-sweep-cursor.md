# 0065 - Resume the stale engagement sweep

Date: 2026-12-27 | Status: Accepted

## Context

The five-minute refresh sweeps at most one bounded batch of engagement scores for sales that are no longer published. Restarting at the first row every time can leave later stale scores untouched indefinitely.

## Decision

Keep one internal continuation cursor, advance it transactionally with the sweep and reset it at the end. A later pass revisits earlier rows, including sales closed after they were scanned. Use Convex pagination rather than a timestamp-only key, which could skip rows with equal creation times.

## Consequences

The sweep adds a state read and, for multi-page scans, a state write. Concurrent refreshes contend on that state; real-backend contention has not been measured. This does not implement dirty score tracking or remove the existing caps on scoring lots and sales.

Recognized invalid cursor errors reset the stored continuation in the same transaction as score updates; the sweep retries from the beginning on the next run. Other errors still abort the transaction. Convex client code recognizes `InvalidCursor` in the message or structured system error. The pinned e2e backend image also emitted exactly `Failed to parse cursor` for corruption or a secret change and `Key is invalid for instance ...` for a different instance name with the same secret; these undocumented shapes are matched narrowly and may change in other backend versions. An independent review tested throwaway pinned e2e image `2b4141b9` and production-image digest `d715e9ec` (not production): empty, garbage, truncated, different secret, instance name and query cursors recovered and a prior write committed, both directly and in a nested call. This does not establish contention behavior or compatibility with other versions.

Unknown cursor errors still abort score updates on every refresh until corrected. Check function logs and admin job health for `refresh_engagement_scores` errors; the wrapper may still mark the dashboard run successful. After diagnosing such an error and backing up the deployment, an operator can use the Convex dashboard data editor to set the sole `engagementSweepState` row's `cursor` to `null`; the next refresh starts at the beginning. Do not reset for an unrelated database failure. Isolating the sweep into its own transaction remains future work.
