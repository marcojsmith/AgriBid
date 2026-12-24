# 0040 - Failed settlements are recorded per lot and can be retried

Date: 2026-12-24 | Status: Accepted

## Context

A lot that throws during settlement stays `assigned` and is retried every run (0033), but only the job's first error message was stored. An admin could not tell which lots were failing or why, or retry one (#529).

## Decision

- `settlementFailures` holds one row per failing lot: first and last write, when it was last checked, a write count and the error. The error is its first line without Convex's request id, up to 300 characters, shown to admins only.
- Because the job runs every minute, it rewrites a row only when the last write is 15 minutes old (`RUN_RECORD_INTERVAL_MS`), whatever the error says, so text that differs on every run cannot defeat the limit. `attempts` counts writes, not failed runs.
- The run writes the rows and cleans up in one nested mutation after settling. A throw there loses the record only, never a settled lot.
- A row counts only while its lot is `assigned` and the row was first written under the lot's present assignment. No settling path has to remember to clear a row.
- The clean-up takes up to 100 rows not checked for 15 minutes, longest unchecked first (`checkedAt`), deletes those that no longer count and stamps the rest.
- `admin.settlementFailures.list` looks at up to 300 rows, newest write first, and returns at most 100 that count, with `capped` set when there are or may be more.
- `admin.settlementFailures.retry` settles one lot through the same `settleDueLot` nested mutation. It needs a row that counts, and a lot the job would pick up (`assigned`, published sale, past its close). Without a row it does not settle, even a due lot. It works while the job is off. It always rewrites the row on failure. Audit-logged.

## Consequences

- A row for a lot that has settled can stay in the table for about 15 minutes, or while the job is off. The list does not show it.
- A retry settles the lot only. The sale is closed by the next job run, or by an admin closing it.
- The heaviest run of 0033, and a run of 75 failures with 100 rows to delete, stay under 75% of each transaction limit (`convex-test`, not a real backend).
- With more than 200 rows waiting to be cleaned up ahead of them, failures can be missing from the list until the clean-up runs; `capped` is then true.
