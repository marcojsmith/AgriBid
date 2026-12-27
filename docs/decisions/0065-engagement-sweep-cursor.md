# 0065 - Resume the stale engagement sweep

Date: 2026-12-27 | Status: Accepted

## Context

The five-minute refresh sweeps at most one bounded batch of engagement scores for sales that are no longer published. Restarting at the first row every time can leave later stale scores untouched indefinitely.

## Decision

Keep one internal continuation cursor, advance it transactionally with the sweep and reset it at the end. A later pass revisits earlier rows, including sales closed after they were scanned. Use Convex pagination rather than a timestamp-only key, which could skip rows with equal creation times.

## Consequences

The sweep adds a state read and, for multi-page scans, a state write. Concurrent refreshes contend on that state; real-backend contention and cursor behavior have not been measured. This does not implement dirty score tracking or remove the existing caps on scoring lots and sales.

Recognized invalid cursor errors reset the stored continuation in the same transaction as score updates; the sweep retries from the beginning on the next run. Other errors still abort the transaction. Convex client code recognizes `InvalidCursor` in the message or structured system error. The pinned e2e backend image also emitted exactly `Failed to parse cursor` for corruption or a secret change and `Key is invalid for instance ...` for a different instance name with the same secret; these undocumented shapes are matched narrowly and may change in other backend versions. Recovery of these shapes inside this mutation remains unverified on a real backend.

Unknown cursor errors still abort score updates on every refresh until corrected. After diagnosing such an error and backing up the deployment, an operator can use the Convex dashboard data editor to set the sole `engagementSweepState` row?s `cursor` to `null`; the next refresh starts at the beginning. Do not reset for an unrelated database failure. Isolating the sweep into its own transaction remains future work.
