# 0033 - Each due lot settles in its own nested mutation

Date: 2026-12-23 | Status: Accepted

## Context

The expiry run settled a batch of due lots in one transaction. One lot that threw rolled back the whole batch, on every run, so no other lot settled until it was fixed (#491).

## Decision

- The run calls `auctions.internal.settleDueLot` once per lot with `ctx.runMutation`, inside try/catch. A throw undoes that lot's writes only, and is logged with the lot id and the error message.
- A failed lot stays `assigned` in its sale, so its winner and bids are kept, its sale stays open and the next run tries it again. It is not moved to `pending_review`. The admin overdue settlement warning counts it.
- A run settles up to `SETTLEMENT_BATCH_SIZE` (50) lots and attempts at most `SETTLEMENT_MAX_ATTEMPTS` (75). Failed lots do not count towards the batch.
- A run continues at once only if due lots remain and at least one settled.

## Consequences

- 75 or more lots that keep failing at the front of the queue (earliest-closing sales first) block the lots behind them. Passing that needs stored state, such as a failure mark on the lot, which is a schema change.
- A run with failed lots counts as a successful job run, so the job is no longer marked "failing" for them. The overdue warning and the logs show them.
- Failed lots are retried on every run and log each time.
- Manual closure of a sale still settles all its lots in one transaction.
