# 0021 - Seller payout records, snapshotted at payment confirmation

Date: 2026-12-01 | Status: Accepted, amended 2026-12-23 (#501)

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
- **Commission source**, in this order:
  1. The lot's seller fee rows in `lotFees` (what settlement charged), read through the index `by_lot_and_appliedTo`, so buyer rows can never crowd them out.
  2. The lot's own commission snapshot `resolvedSellerCommissionPct` (set from the sale at assignment; settlement charges it without a percentage row), added to any fixed seller rows, as `admin/fees.ts` shows it.
  3. Only when neither exists, the current `seller_commission_pct` setting: it is what the Sell wizard promised, and it applies to a lot whose sale set no seller commission and that no seller fee applied to.

- **The setting-based commission is recorded with the payout** (2026-12-23, #501). When `createSellerPayout` takes step 3 and the commission is above zero, it writes one `lotFees` row in the same transaction ("Seller Commission", seller side, `source: "platform"`, no `feeId`, the rate, sale price and amount the payout used) and raises the `lotFees.sellerTotal` counter. Later reads take step 1 and give the same figure. A later fee recalculation adds no seller row to such a lot. The rate is still read at confirmation, not at settlement, so what the seller is paid did not change. Until the buyer pays, the ledger and fee totals do not include it. No backfill: production had no ledger or payout rows.

  VAT is the VAT setting in force at confirmation.

- **Before confirmation.** The seller sees a live breakdown with the same formula (`livePayoutBreakdown`), labelled "Waiting for payment · Payout within N days of confirmation".
- **Marking paid.**
  - Done through `admin/sellerPayouts.markPayoutPaid({ lotId, paidAt, reference })`.
  - Rules: admins only; a payout can be marked paid only once; the reference must be 1 to 60 characters; `paidAt` can be at most an hour in the future and no earlier than confirmation, allowing five minutes of clock skew.
  - For a sale confirmed before payout records existed, it first creates the row from the payment's `confirmedAt` (due date = `confirmedAt` + payout days), in the same transaction, then marks it paid. The audit entry notes that the record was created.
  - It sends the seller an in-app notice and writes the audit entry `SELLER_PAYOUT_PAID`.
  - There is no admin UI yet.
- **Backfill.** `internal.sellerPayouts.backfillLegacyPayouts` creates the missing rows for confirmed payments from their `confirmedAt`, 100 per call, idempotent, with a cursor. Payments with no confirmation date are skipped.
- **Collection date.** Stored on `lotPayments` (`collectionAt`, `collectionRecordedAt`). The seller sets it through `sellerSales.setCollectionDate`, but only once payment is confirmed.

## Consequences

- Until the backfill runs, Sale details derives the due date of a sale confirmed before this shipped from its `confirmedAt`. After the backfill the row holds it. Only a sale with no confirmation date (or no payment record) says "This older sale has no payout record here."
- A pending payout past its due date reads "Overdue · Was due by <date>".
- Changing a rate after confirmation no longer changes what a sale says it paid.
- The admin payouts page can list due payouts with one indexed range, without recomputing fees.
