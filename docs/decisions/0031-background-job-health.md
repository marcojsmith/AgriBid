# ADR 0031 · Background job health

- **Status** Accepted
- **Date** 2026-12-22

## Context

Cron jobs can be switched off, fail or stop firing with nothing telling an admin, and lots then stay unsettled (#259 item 14). A mutation that throws rolls back every write, including a "it failed" row and anything it scheduled.

## Decision

- **One row per job** (`cronStatus`): last successful run, last failure and its message, and when an admin last switched it on.
- **Failures survive the rollback** because each mutation job's work is a nested mutation (`convex/cronWork.ts`), a sub-transaction. The cron wrapper catches its error and commits the record. Action jobs record from a separate mutation and rethrow.
- **Writes are throttled.** A job that runs more often than every 15 minutes is recorded at most every 15 minutes (at most 96 writes a day); slower jobs on every scheduled run. A change between good and failing is written at once. Runs of a disabled job write nothing.
- **Stalled** means enabled and silent for more than `2 × max(interval, 15 min) + 5 min`, counted from the last record or switch-on. A job with no row is not stalled, so a deploy raises no false alarm.
- **Overdue lots** are computed on read with the settle job's own due-lot query, five minutes after the close, over at most 100 published sales and 101 lots.

## Consequences

- A throwing mutation job now shows as a **successful** run in the Convex dashboard. The error is in the function logs and on the admin screens. Rethrowing would discard the record.
- A job enabled before this shipped that never once records (it never fires, or every run dies on a limit) is not called stalled. Overdue lots still show for settlement.
- Each enabled mutation job run is now two function calls.
