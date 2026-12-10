# ADR 0025 · Admin Today: bounded reads, not counters

- **Status** Accepted
- **Date** 2026-12-10

## Context

The admin Today screen (locked 2026-11-30, board changes A-1 to A-13 adopted 2026-12-08) needs three things from the backend: the "Needs you" work queues, a live-sales section, and a month-to-date business comparison. The design notes suggested exact transactional counters for queue sizes. Thirteen queues sit on eleven tables, and most of them change in several places (lot review alone is written by submit, withdraw, approve, return, hide and restore). A counter that drifts shows the owner a wrong number on the one screen they trust, and each needs a backfill.

## Decision

- **Bounded reads.** Every dashboard figure is a read of at most `take(501)` rows through an index, oldest first. A queue that reaches 500 reports `capped: true` ("500+"). No counters, no new write path, no backfill, no migration. The cost is one bounded read per queue per refresh; the owner is the only reader.
- **A failed read is not a zero.** Each queue is read separately. If one fails, its row is left out and its key is listed in `unavailable`; `allClear` is true only when every queue was read and all are zero.
- **Row summary.** `{ key, count, capped, oldestAt, oldestDueAt, overdueCount, dueTodayCount }`, plus `legacyUntimed` on lot review and `readinessUnchecked` on draft sales. `oldestDueAt` is the earliest deadline, which the "Due Tue 1 Dec" line and the overdue ordering need.
- **Order.** Overdue queues first, by oldest deadline; then due today, by oldest deadline; then waiting queues in the owner's order (lot reports, claimed buyer payments, refunds, deposit checks, documents, support, bios, then the rest); known zeros last.
- **Deadlines.** Lot review uses the SA business-day close (`closeOfBusinessDay`, with public holidays) from the `lot_approval_business_days` setting. Payouts use the deadline saved at confirmation and the SAST calendar-day rule (overdue from the day after, as `dueState` does). Draft sales and unpaid payments use the instant (overdue the moment the opening time or pay-by passes).
- **Lot review count.** `count` includes lots with no `submittedAt` (older rows); `legacyUntimed` says how many, and they take no part in age or deadline maths. Lots hidden by reports are excluded (they are in lot reports).
- **Draft sales: readiness is not checked.** The publish checks read every lot and photo of a sale (up to 100 lots each), which does not fit a bounded dashboard read. Today counts drafts due to open within 24 hours (or up to seven days late, to leave out abandoned drafts) and flags `readinessUnchecked: true`. The sale builder still revalidates at publish. A cheap readiness flag on the auction, kept up to date when lots or settings change, would restore the owner's "only when ready" rule; it needs write-path changes, so it is a follow-up.
- **Two new `lotPayments` indexes** (additive): `by_status_and_paidClaimedAt` (the oldest claim, which `updatedAt` cannot give) and `by_status_and_payBy` (unpaid past their deadline). Every other read uses an existing index.
- **Live now.** The two sales closing soonest, by the next close of any lot still open (so a soft-closed lot keeps its sale open after the sale's end). Bids today and the ranking read bids from the start of the SAST day, up to 2000 (`capped`); the top lots are the two busiest still-open lots among the 25 busiest.
- **Business comparison.** Month to date against last month up to the same SAST day and time (the end of last month when it is shorter). Sold value, lots sold and unsold count at final settlement (`settledAt` of a `sold` or `unsold` lot; under consideration is not an outcome). Fee income is the sum of the stored `lotFees` rows (buyer and seller apart), never recomputed from current percentages. VAT is shown apart: on buyer fees from the buyer's payment record, on seller fees from the seller's payout record, and nothing is VAT on the bid. A sold lot with no fee row, or without both VAT records (payment not confirmed yet, or settled before payout records), is counted in `lotsMissingFees` / `lotsMissingVat` and left out of the sums rather than estimated.
- **Not computable: first-time registrations.** Nothing records when a registration first cleared, and counting it means scanning profiles. It returns `{ available: false }`. A write-once `registrationClearedAt` (set when documents and any deposit first clear, with an index) is the follow-up.
- **Cut-off figures are floors.** Per period the read covers 300 sold and 500 unsold lots (fees need three reads per sold lot). If a period has more sold lots, `sales.capped` is true and fees become `{ available: false }`, not a floor.
- **Clock.** A Convex query result is cached until its data changes, so an overdue state would not move at SAST midnight on its own. `getTodayQueues` and `getLiveNow` take an optional `tick` that the screen changes at the boundaries; the value is ignored.
- Admin-only (`requireAdmin`), with argument and return validators. Results hold ids, counts, timestamps and lot or sale titles only.

## Consequences

- Deploying adds two indexes to `lotPayments`, which Convex backfills. No migration, no data change.
- A queue over 500 shows "500+" and its oldest and overdue figures cover the first 500 only.
- Today's draft-sale row can count a sale that would fail its publish checks.
- The registrations figure stays unavailable until `registrationClearedAt` exists.
