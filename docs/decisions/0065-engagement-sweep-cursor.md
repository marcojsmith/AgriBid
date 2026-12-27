# 0065 - Resume the stale engagement sweep

Date: 2026-12-27 | Status: Accepted

## Context

The five-minute refresh sweeps at most one bounded batch of engagement scores for sales that are no longer published. Restarting at the first row every time can leave later stale scores untouched indefinitely.

## Decision

Keep one internal continuation cursor, advance it transactionally with the sweep and reset it at the end. A later pass revisits earlier rows, including sales closed after they were scanned. Use Convex pagination rather than a timestamp-only key, which could skip rows with equal creation times.

## Consequences

The sweep adds a state read and, for multi-page scans, a state write. Concurrent refreshes contend on that state; real-backend contention and cursor behavior have not been measured. This does not implement dirty score tracking or remove the existing caps on scoring lots and sales.
