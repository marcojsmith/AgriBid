# 0046 - Accounting CSV exports and a read-only reconciliation check

Date: 2026-12-24 | Status: Accepted

## Context

Accounting needs the money records out of the app: fees, lot payments, registration deposits and seller payouts, by date (#533). Nothing exported them, and nothing checked that the fee ledger, a sale's payment and its payout agree. VAT invoices, numbering and wording are still the owner's decision and are not part of this.

## Decision

- **Four admin-only exports** in `convex/admin/accountingExports.ts`: `exportFees` (`lotFees`), `exportLotPayments`, `exportDeposits` and `exportPayouts`. The screen is Admin → Finance → Accounting (v0.86.0): the browser asks for every page, then saves one file or reports one result, and reports neither after a failure or cancel.
- **One page of CSV per call.** `{ from, to, cursor, pageSize }` gives `{ csv, rowCount, isDone, continueCursor }`, at most 200 rows. The caller repeats until `isDone` and joins the strings; only the first page has the byte order mark and header. There is no row cap on a range, so nothing is cut off.
- **They are mutations,** so that each page can write an `ACCOUNTING_EXPORT` audit entry with the export, range and row count. Auditing only the first page would let a kept cursor read more rows without an entry.
- **Dates are South African calendar days, both ends included.** Every export filters on the row's `createdAt`, the one date every row has in every status, so each row falls in exactly one period and never moves to another:

  | Export       | `createdAt` is                                                                                |
  | ------------ | --------------------------------------------------------------------------------------------- |
  | Fees         | When the ledger row was written: settlement, or payment confirmation for a setting commission |
  | Lot payments | When the lot sold                                                                             |
  | Deposits     | When the buyer's reference was issued                                                         |
  | Payouts      | When the buyer's payment was confirmed                                                        |

  The other dates (confirmed, received, refunded, paid) are columns. Each table gained a `by_createdAt` index.

- **A period already exported can gain rows.** A payout, and the commission row the setting writes with it, is stamped with the time the buyer's payment was confirmed, even when the row is written weeks later (the backfill, or Mark paid on an older sale). The filter keeps that date, so the row belongs to the period of the confirmation. The fee and payout exports have a `Recorded at (SAST)` column (`_creationTime`) with when each row was really written; compare it with the date of the last export.

- **Stored amounts only,** written with two decimals. Nothing is worked out from current rates. The fee ledger holds no VAT, so the fee export has none; VAT is on the payment (buyer side) and payout (seller side) rows.
- **Columns** are dates, amounts, status, payment and payout references, lot number and title, sale, and the party's name and user id. No ID numbers, bank details, addresses, documents, phone numbers or email addresses. The fee and payment exports also say `Demo sale` `yes` or `no`: a sale bought by a `mock-` bidder, the same rule the reconciliation uses. Demo rows are kept.
- **Seller ids.** Names are looked up by `profiles.userId` (ADR 0002). `getAuthUser` gives the auth `_id` and `userId` the same Clerk subject, so current lots have one form. A seller id from before Clerk that matches no profile shows as `Unknown User`, with the id in its column: no helper maps it.
- **Spreadsheet safety** (`convex/lib/csv.ts`): text is always quoted, and `'` goes before a leading `=`, `+`, `-` or `@` (also behind leading whitespace, which an import may trim) and a leading tab or line break. It also goes before one that follows `;`, a tab or a line break inside the text, because a spreadsheet whose list separator is `;` may split the cell there. Numbers are bare, so negative amounts stay numbers.
- **Reconciliation** is a query, `admin/reconciliation.checkReconciliation`, over the lots sold (`settledAt`) in the range, 100 a page. It reads and reports; it writes and corrects nothing. It reports:
  - no payment, no ledger rows, or more than 50 ledger rows (not checked);
  - a ledger or payout sale price that differs from the payment's bid (from the lot's price when there is no payment);
  - buyer ledger rows that don't round to the payment's premium, and seller ledger rows that don't equal the payout's commission;
  - a payment or payout whose own stored lines don't add up, and a payout whose VAT is not its commission at its own stored `vatRatePct`;
  - a payment or payout naming a seller other than the lot's, or a payment naming a buyer other than the lot's winner (ids are compared exactly: a payment copies the lot's and a payout the payment's);
  - a deposit credit that differs from what the buyer's deposit shows as credited to that lot (a credit from before amounts were stored counts as the whole deposit, up to the total);
  - a confirmed payment without a payout, a payout without a confirmed payment, and a payout naming another payment.
- **Premium tolerance.** The payment's premium is whole rand (ADR 0017) and each ledger row is rounded to the cent, so a difference of up to 50 cents, plus half a cent per row, is not reported. The commission is compared to the cent (ADR 0023).
- **Unpaid demo sales.** A sale won by a `mock-` bidder never has a payment, and imported ones have no ledger rows. These are counted (`demoLotsWithoutPayment`), not reported. A demo sale with ledger rows still has them checked.

## Consequences

- A payment or deposit that is received in a later period than it was raised appears under the earlier one. For money received in a period, export from the start of trading and filter the `Confirmed`, `Received`, `Refunded` or `Paid` column.
- A deposit row holds its current state only. A buyer who pays again after a refund overwrites the earlier receipt date and amount; the audit log keeps the events.
- The fee export lists what the ledger holds, including rows of showcase demo sales (party user id `mock-…`).
- The check covers lots that are still `sold`. Sold lots with no `settledAt` are counted (`undatedSoldLots`) because no range includes them.
- Deploying adds four indexes, which Convex builds itself. No data migration or backfill.
