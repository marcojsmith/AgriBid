# ADR 0023 · Admin payout queue order

- **Status** Accepted
- **Date** 2026-12-01

## Context

Admin → Finance → Payouts lists seller payouts (ADR 0021) in two views. To pay must surface the most urgent first. Paid is the transfer history an admin checks against the bank statement. The `sellerPayouts` table already had `by_status_and_dueAt`. A paid row has three candidate times: `paidAt`, the transfer date the admin enters and may backdate, `updatedAt`, when the admin recorded it, and `dueAt`.

## Decision

- To pay reads `by_status_and_dueAt` ascending, so overdue payouts lead.
- Paid reads a new index, `by_status_and_paidAt`, descending: newest transfer date first, matching the bank statement. A transfer recorded late with an earlier date sorts by that date, not by when it was recorded.
- "Overdue", "Due today" and "Due in N days" compare South African calendar days. A payout is overdue from the day after its due date, not from the hour, because the list shows a due day, not a time.
- Both views are cursor-paginated at up to 50 rows a page. Tab counts use `countUpTo` and stop at 100, shown as "100+".
- Every amount is the row's snapshot. The admin list and the seller's Sale details render it through one component (`PayoutAmountRows`).

## Consequences

- Deploying adds one index, which Convex backfills. No data migration.
- A late, backdated record may appear below newer transfers in Paid. That is intended.
- The seller's Sale details still marks a payout overdue once the due instant passes. The admin list waits until the next calendar day. Aligning the two is left to the seller-side owner.
