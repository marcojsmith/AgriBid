# 0020 - Seller payout records, snapshotted at payment confirmation

Date: 2026-12-01 | Status: Accepted

## Context

My listings (`improve-screen-mockups`, mylistings-r1) shows the payout for a sold lot: sale price − commission − 15% VAT on the commission (ADR 0017). It also shows whether the buyer has paid. After that it reads "Pending · Due by <date>", or "Paid · <date> · Reference <ref>" once paid. The owner decided the payout falls due a set number of days after AgriBid confirms the buyer's payment (default 7).

Until now nothing stored what AgriBid owes a seller or whether it had been paid. The figure was computed on the fly each time, so a change to the commission or VAT rate would silently change what an old sale says it paid.

## Decision

- **New table `sellerPayouts`.**
  - One row per sold lot (`by_lotId`).
  - Fields: `salePrice`, `commission`, optional `commissionRate`, `vatRatePct`, `vat`, `payout`, `status` (`pending` | `paid`), `confirmedAt` and `dueAt`. Once paid it also holds `paidAt`, `paidReference` and `paidBy`.
  - Indexes: `by_status_and_dueAt` (for the admin payouts list, later) and `by_sellerId_and_status`.
- **Snapshot at confirmation.**
  - The row is written when the buyer's payment is confirmed. That happens when an admin confirms it (`admin/lotPayments.confirmLotPayment`), or when a deposit covers the whole amount (`lib/lotPayments.applyDepositCredit`).
  - `createSellerPayout` is idempotent per lot.
  - `dueAt = confirmedAt + seller_payout_days`. This platform setting defaults to 7 and accepts 1 to 60.
- **Commission source.** The lot's seller fee rows in `lotFees`, which record what was charged at settlement. When a lot has none, the `seller_commission_pct` setting is used. VAT is the VAT setting in force at confirmation.
- **Before confirmation.** The seller sees a live breakdown with the same formula (`livePayoutBreakdown`), labelled "Waiting for payment · Payout within N days of confirmation".
- **Marking paid.**
  - Done through `admin/sellerPayouts.markPayoutPaid({ lotId, paidAt, reference })`.
  - Rules: admins only; a payout can be marked paid only once; the reference must be 1 to 60 characters; `paidAt` can be at most an hour in the future and no earlier than confirmation.
  - It sends the seller an in-app notice and writes the audit entry `SELLER_PAYOUT_PAID`.
  - There is no admin UI yet.
- **Collection date.** Stored on `lotPayments` (`collectionAt`, `collectionRecordedAt`). The seller sets it through `sellerSales.setCollectionDate`, but only once payment is confirmed.

## Consequences

- Sales confirmed before this ships have no payout row, and Sale details says "This older sale has no payout record here." There is no backfill.
- Changing a rate after confirmation no longer changes what a sale says it paid.
- The admin payouts page can list due payouts with one indexed range, without recomputing fees.
