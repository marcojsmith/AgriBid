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
- **One cents rule for seller percentages.** Every seller percentage amount rounds through one exact helper, `percentOfCents` (`convex/lib/money.ts`). It works in integers, with the rate as whole `RateUnits` and a `BigInt` product, and rounds half up. Plain floating point lands a cent low on half cents (1.5% of R 1 001 is R 15,015, but `1001 * 0.015 * 100` is 1501.4999…). The helper is used by:
  - `calculateSellerPayout`, which now also takes `commissionPct`, for the Sell estimate and for VAT on the commission;
  - `sellerPercentFee`, for settlement's seller ledger rows (which the fee breakdown shows), the legacy seller fee line, and the payout's commission fallbacks (the lot snapshot and the commission setting).

  So the Sell estimate, the fee breakdown, Sale details and the admin list show identical cents. One shared case table (`src/test/sellerPayoutCases.ts`) asserts it on each surface. Buyer-side ledger rows keep their old rounding, so buyer totals cannot move.

- **One rate conversion, at most four decimal places.** Rates are stored in two forms: a fraction (0.08) on fee rows, sale defaults and lot snapshots, and a percentage (8) in the commission setting and the VAT rate.
  - `rateUnits(value, form)` (`convex/lib/money.ts`) is the only place either form becomes a rate. It gives a whole number of "percent × 10 000" units: 8% is 80 000. `percentOfCents` accepts nothing else, and the `RateUnits` type enforces that.
  - The conversion moves the decimal point on the rate's decimal digits, read to 12 significant digits. It never multiplies in floating point, so the same rate gives the same units in either form. Float noise from dividing by 100 (`1.1 / 100`) disappears.
  - New rates may carry at most four decimal places of a percentage (`assertRatePrecision`). Finer values are refused with a clear message, so 8.000049% can't be entered. The check covers the seller commission setting, sale fee defaults (buyer premium and seller commission), percentage fee rows, and the lot's commission snapshot when a lot joins a sale. A sale stored earlier with a finer commission must be corrected before lots can join it.
  - Existing rows are not rewritten. A finer stored rate rounds half up to four places, the same from either form (0.00645% becomes 0.0065%, R 65,00 on R 1 000 000, on every surface).
- **Bids are whole rand.** Payment creation rounds a fractional bid to whole rand (`convex/lib/lotPayments.ts`). That is out of scope here: bids are entered in whole rand.

- **Needs attention.** A confirmed buyer payment with no payout row cannot be marked paid. To pay lists those payments, read-only and admin-only, with the reason for each (no confirmation date, lot deleted, lot no longer sold, or confirmed before payout records existed). The section appears when there are some, or when the scan stopped short without finding any (see below). The read is bounded (200 payments scanned, 20 shown, with "There may be more"), and it shows no personal data. While any exist, the empty state never says "No payouts due".
- **The issue scan stays a bounded scan of the newest 200 confirmed payments.** It is not resumable or index-driven. A payout row is written in the same transaction that confirms a buyer's payment (by an admin, or by the deposit), so a confirmed payment without one comes only from a sale confirmed before payout records existed (the L1 backfill creates those) or from a lot changed afterwards. When the scan stops short without finding any, Needs attention says that only the latest sales were checked and to contact support if a payout is missing, and the empty state says "No payout records to pay in the latest confirmed sales." It never says "No payouts due" in that case. To pay shows no empty state at all until both the list and the scan have loaded. If confirmed payments ever grow so that an older gap matters, add a "has payout" flag to `lotPayments` with an index on status and that flag. That makes the scan index-driven, and needs a one-off backfill of the flag.
- **The Mark paid dialog's clock ticks.** Today (the default date) and the latest allowed date follow a once-a-minute clock, so they move on at SAST midnight while the dialog is open. A date the admin picked stays. If another admin pays the payout while the dialog is open, it closes with "Already marked paid" and focus moves to the next row, unless its own save is the cause. When two admins submit together, the loser's save fails with "already marked paid" (`PAYOUT_ALREADY_PAID_MESSAGE`). That takes the same path, with one notice and no error toast as well.

## Consequences

- Deploying adds one index, which Convex backfills. No data migration.
- A late, backdated record may appear below newer transfers in Paid. That is intended.
- Production has 0 `sellerPayouts` rows and 0 confirmed payments, so no reconciliation or migration is needed for the move to cents or to day-based paid dates.
- Mark paid no longer accepts a timestamp. Any caller must send `paidOn`.
