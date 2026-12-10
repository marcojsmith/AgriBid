# Changelog

Full history of what shipped, newest first. `STATUS.md` keeps only the last ~10
items; this file is the complete record. Items are drawn from merged PRs on
`main` (PR numbers in parentheses), completed conductor tracks and the original
build checklist. Dates are merge dates.

## Unreleased

- Cleanup bundle (v0.59.1): header sign-in returns to the current page with a validated callback and preserves an unspent bid-again marker; audit entries recognise the signed-in admin by Clerk subject; unused admin stats and a pay-by re-export are removed; a schema comment is repaired. No backend behaviour change.

- Admin Today backend (AD2, v0.60.0; ADR 0025): four admin-only reads in `convex/admin/dashboard.ts`, all bounded and index-driven. `getTodayQueues` returns the 13 "Needs you" rows (lot review against the SA business-day deadline, drafts opening within 24 hours, claimed buyer payments, payouts due today or overdue, deposit claims and refund requests apart, buyer documents once per registration, seller bios, lot and seller reports, open support tickets, transport quotes, and unpaid payments past their deadline), each with count, a cap flag (show `${count}+`), oldest time, overdue and due-today counts, ordered overdue first; a queue whose read fails is left out and listed as unavailable, never shown as 0. `getLiveNow` returns up to two sales from a bounded live selection; `getBidsToday` returns bids today (SAST day, newest 2000) and the two busiest open lots, separately from the sales read, which can still re-run when a scanned lot changes. `getBusinessComparison` compares month to date with the same SAST cutoff last month: sold value, lots sold and lots still unsold, grouped by settlement time and AgriBid fee income from the stored fee rows, with VAT shown apart and never on the bid. First-time registrations are `{ available: false }` (no record of when a registration first cleared). Four new indexes (two on `lotPayments`, two on `registrationDeposits`). The current month is read with no upper bound, so a later settlement re-runs the query. Backend only; the screen is AD3.
