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
- **One overdue rule.** The admin list and the seller's Sale details both use the shared SAST calendar-day rule (`convex/lib/sastDay.ts`, through `dueState`). The stored `dueAt` is unchanged. Sale details refreshes its clock every minute, so a payout turns overdue at SAST midnight while the page is open.
- **Paid date by SAST day.** Mark paid sends the transfer date as a SAST calendar date (`paidOn`, "YYYY-MM-DD"). The server validates it and refuses a date after today (SAST) or before the SAST day of the buyer's confirmation. It then derives the stored `paidAt`: midday SAST on that day, clamped to no earlier than `confirmedAt` and no later than now. The browser's clock and time zone never set the stored time.
- **Seller amounts in cents.** The seller payout snapshot (commission, VAT on commission, payout) is computed in integer cents (`calculateSellerPayout`). Every seller payout display shows cents when they are not zero, through one helper (`formatRandToCent` in `convex/lib/money.ts`, `formatRandCents` in the UI): "R 2 835,68", but "R 47 216". Buyer totals and buyer-side amounts stay in whole rand and are unchanged.
- **Needs attention.** A confirmed buyer payment with no payout row cannot be marked paid. To pay lists those payments, read-only and admin-only, with the reason for each (no confirmation date, lot deleted, lot no longer sold, or confirmed before payout records existed). The section appears only when there are some. The read is bounded (200 payments scanned, 20 shown, with "There may be more"), and it shows no personal data. While any exist, the empty state never says "No payouts due".

## Consequences

- Deploying adds one index, which Convex backfills. No data migration.
- A late, backdated record may appear below newer transfers in Paid. That is intended.
- Production has 0 `sellerPayouts` rows and 0 confirmed payments, so no reconciliation or migration is needed for the move to cents or to day-based paid dates.
- Mark paid no longer accepts a timestamp. Any caller must send `paidOn`.
