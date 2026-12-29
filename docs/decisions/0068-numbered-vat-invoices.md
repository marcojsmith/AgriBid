# 0068 - Numbered VAT tax invoices are issued at payment confirmation and never edited

Date: 2026-12-29 | Status: Accepted

## Context

AgriBid charges VAT on its own fees only (ADR 0017): the buyer's premium and the seller's commission. A VAT vendor must give a numbered tax invoice for each, within 21 days (#533). The statement of ADR 0048 is not a tax document. The owner approved the screens on 2026-12-29; whether the business is VAT registered is still unanswered.

## Decision

- **Off until complete.** Nothing is issued until the settings hold a VAT number (10 digits starting 4), the registered legal name (`business.legalName`, new), street address, town and postal code.
- **Two series**, `INV-000001` (buyer and seller invoices together) and `CN-000001` for credit notes, numbered in the mutation that writes the document, from `invoiceSequences`. No seed or reset clears it. Prefix and next number are editable until the first document of the series, then locked. A prefix ends in `-` or `/` and the two differ, so numbers never collide.
- **Issued when the buyer's payment is confirmed** (admin, or a deposit covering it), not at settlement. A zero fee has no invoice. Demo sales (a `mock-` buyer or seller, or the mock seller's account by its email) have none. A missing payout record holds the seller's invoice; only a commission of zero means none.
- **Never blocks money.** Each invoice runs in its own nested mutation, so a failure rolls back its number (no gaps) and leaves a row in `invoiceWaiting` with a reason and a due date of confirmation + 21 days. It is held the same way while invoicing is off, or the recipient lacks a name or full address, or is marked VAT registered with no VAT number. An admin issues the waiting ones in batches; a user's own are issued when they save their invoice details (25 at once, the rest in scheduled batches). Saving the business settings issues nothing.
- **One exception to "in that mutation".** When the deposit covers a lot inside a sale mutation (settlement, accepting a top bid), it writes both waiting rows and schedules the invoices, which run just after it commits and remove the rows. A job that never runs therefore loses nothing. Settlement's heaviest run had 56 index reads of headroom left, and inline invoicing needed about 1,150.
- **No back-issue.** Only confirmations made after this shipped are invoiced or queued. The legacy payout backfill neither issues nor queues.
- **Amounts** come from `lotPayments` (premium, VAT) and `sellerPayouts` (commission, VAT, rate), never the fee ledger. `lotPayments` now stores `vatRatePct`; for an older row the current rate is used only if it gives the stored VAT within R1, else it is held. A premium percentage is printed only when `premiumRate` was stored at the sale (no fixed buyer fees); otherwise "Buyer's premium and fees".
- **Snapshots.** A document stores supplier, recipient (encrypted), lot, lines and amounts. Rows are never patched or deleted (keep five years). "Replaced" and "credited" are derived from the documents that point back.
- **Credit notes** (admin) take value off at the invoice's VAT rate, or everything left for a cancelled sale, with a typed reason. They change no payment, payout or ledger row. **A corrected invoice** (admin) is for a wrong name, address or VAT number: a new number, today's party details, identical amounts. Neither is possible on a replaced invoice, and a credited invoice cannot be replaced.
- **Invoice details are separate fields** (`profiles.invoiceName`, `invoiceStreetAddress`, `invoiceTown`, `invoicePostalCode`, `invoiceVatNumber`, encrypted). The recipient name is the invoice name, else company name, else full name; each address field is the invoice value, else the profile's. A profile field is only decrypted when no saved value replaces it, so saving clears an unreadable one. KYC fields, which are checked against ID and proof of address and lock on approval, and the public seller name are never written.
- **Access.** A user reads only documents addressed to them; a buyer never sees the seller's, or the reverse. Admins read all. Partial search covers the newest 500 documents and returns at most 50.

## Consequences

- **A user can put a name and address that nobody reviewed on their own invoices** (for example their farming company). The change is audit-logged without the values. An admin can see the result and issue a credit note or, after the user fixes it, a corrected invoice.
- Until the settings are complete, every confirmation adds two waiting rows.
- An older payment whose VAT rate cannot be established stays on the waiting list; there is no screen or function to force it.
- Recipient names are encrypted, so name search decrypts and filters rather than using an index.
- Printing is the browser's print dialog, as for the statement. There is no PDF service.
