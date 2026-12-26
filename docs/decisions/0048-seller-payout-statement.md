# 0048 - The seller statement is a view of the stored payout, not a tax document

Date: 2026-12-24 | Status: Accepted

## Context

A seller needs the money for one payout on one page: hammer price, commission, VAT on the commission and net paid, matching the ledger to the cent (#533). VAT invoices, the VAT number, invoice numbering and required wording are still the owner's decision.

## Decision

- **`sellerStatements.getMyPayoutStatement({ lotId })`**, for the lot's seller only. There is no admin path. Every refusal is `null`: signed out, unknown lot, someone else's lot, a lot that is not sold, no payout row, or a payout owed to another seller.
- **Amounts are the `sellerPayouts` row** (ADR 0021): sale price, commission, VAT rate, VAT, net, due date, and the transfer date and reference once paid. No current setting or rate is read.
- **A statement, not a tax invoice.** It has no invoice wording, VAT number or number of its own. Its reference is the sale's payment reference (`lotPayments.reference`).
- **Nothing about the buyer**, and no bank details, ID numbers or addresses.
- **It names the caller**, from their own profile only (`sellerName`): `companyName`, else the registration `fullName`, else `firstName` and `lastName`, else the account `name`. Not shortened as the public seller name is; left out when none is set.
- **Fee lines** are the lot's seller rows in `lotFees` written up to the payout row (a later row was not part of it) and always add up to the stored commission:
  - when the rows add up to it, they are shown as they are;
  - when they are short and there is no percentage row, the difference is added as a derived commission line. Lots settled before snapshot commissions were written to the ledger (before 2026-11-23, #412) have this shape: the payout charged the lot's `resolvedSellerCommissionPct` with no row;
  - otherwise the rows cannot be reconciled with the payout, and the stored commission is shown alone as one line.
  - A derived line is named as `admin/fees.ts` names it ("Auction Seller Commission" when the lot has a commission snapshot, else "Seller Commission") and has a rate only when that rate of the sale price is exactly its amount.

## Consequences

- A derived line is not in the ledger. The reconciliation check (ADR 0046) reports such a lot as `commission_differs`, or `no_ledger_rows` when it has no rows at all. The statement writes and corrects nothing.
- The statement does not say which lines are derived.
- A sale confirmed before payout records existed has no statement until the backfill writes its row (ADR 0021).
- The screen is `/dashboard/listings/:lotId/statement`, linked from Sale details only when the query returns a statement. There is no PDF backend: it is saved with the browser's print dialog, and a print style hides the header, footer, buttons and toasts.
