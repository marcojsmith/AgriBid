# 0039 - Failed settlements are recorded per lot and can be retried

Date: 2026-12-24 | Status: Accepted

## Context

A lot that throws during settlement stays `assigned` and is retried every run (0033), but only the job's first error message was stored. An admin could not tell which lots were failing or why, or retry one (#529).

## Decision

- `settlementFailures` holds one row per failing lot: first and last write, a write count and the error (300 characters, admins only).
- Because the job runs every minute, a row is rewritten only when the error text changes or the last write is 15 minutes old (`RUN_RECORD_INTERVAL_MS`). `attempts` counts writes, not failed runs.
- The run writes the rows, and removes out-of-date ones, in one nested mutation after settling. A throw there loses the record only, never a settled lot.
- A row counts only while its lot is `assigned` and the row was first written under the lot's present assignment. Each run reads at most 100 rows, least recently written first, and deletes those that no longer count. No settling path has to remember to clear a row.
- `admin.settlementFailures.list` returns at most 100 rows, newest write first, with a `capped` flag.
- `admin.settlementFailures.retry` settles one lot through the same `settleDueLot` nested mutation, only if the job would pick it up (`assigned`, published sale, past its close). It works while the job is off, like a manual run. Audit-logged.

## Consequences

- With the job off, rows for lots settled by another path stay in the table until the next run. The list does not show them.
- A retry settles the lot only. The sale is closed by the next job run, or by an admin closing it.
- The heaviest run of 0033 now uses 2 637 of 4 096 index ranges, and 2 712 when the clean-up reads a full 100 rows (`convex-test`, not a real backend).
- Rows beyond 100 are not listed or cleaned until earlier ones go.
