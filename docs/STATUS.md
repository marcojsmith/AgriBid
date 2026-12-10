# AgriBid - Status

**This is the live source of truth for what is done, in progress, and next.** Read it at the start of every session (human or agent) and update it in the same PR as the work it describes. Full history is in [`CHANGELOG.md`](./CHANGELOG.md), lessons in [`LESSONS.md`](./LESSONS.md), decisions in [`decisions/`](./decisions/), detailed plans in `conductor/tracks/`.

Last updated: 2026-12-10

## How to keep this file useful

- **Starting work:** move the item from _Next_ to _In progress_, add the branch name and one line on scope, and link its track in `conductor/tracks/` if it has one.
- **Finishing work:** move it to _Done_ with the date and PR number. Keep only the last ~10 items here; older ones live in `CHANGELOG.md`.
- **Non-obvious lesson or real choice:** add a line to `LESSONS.md` or an ADR to `decisions/` instead of writing it here.
- **Unanswered product questions** go under _Open questions_, tagged with which item they block. Do not guess silently.
- One line per item; link to a track, issue or PR instead of copying detail.

## In progress

- Branch `chore/cleanup-bundle-1` (0.59.1): preserve the current page and an unspent bid-again marker through header sign-in, validate callbacks, recognise the current admin by Clerk subject in audit logs, and remove unused admin stats and a re-export. Schema comment only; no deployment. Version may need a bump on rebase over AD2.

- PR #475 latest review: scan started sales for live lots without a one-hour cutoff, flag all incomplete close rankings, return the next opening time for AD3 refresh, and preserve the cap on filtered seller-bio scans. See ADR 0025 for limits and client behavior.

- PR #475 second review: cap-aware queue emptiness, timed deposit ages, bounded live-sale uncertainty and candidate limits, fee-ledger overflow detection, and the `lotsStillUnsold` relisting semantics are addressed; see ADR 0025 for read budgets and frontend flags.

- Branch `feature/admin-dashboard-backend` (track `improve-screen-mockups`, AD2, 0.60.0; ADR 0025): the backend reads for the admin Today screen, in `convex/admin/dashboard.ts`. `getTodayQueues` (13 "Needs you" rows; overdue first; a failed read is left out and listed in `unavailable`, never 0), `getLiveNow` (two sales closing soonest) and `getBidsToday` (bids today, two busiest open lots; split from the sales read, which can still re-run when a scanned lot changes) and `getBusinessComparison` (month to date against the same SAST cutoff last month: sold value, lots sold and lots still unsold, fee income with VAT apart). Every read is bounded (`take`) and index-driven; counts stop at 500 (`capped`: show `${count}+`); no counters, no backfill. **Deviations for AD3 and follow-ups:** draft sales are counted by opening time (`readinessUnchecked: true`), because the publish checks cannot run in a bounded read; first-time registrations are `{ available: false }` until a `registrationClearedAt` is written when a registration first clears; fee VAT is summed from the buyer payment and seller payout records that exist, with `lotsMissingBuyerVat` and `lotsMissingSellerVat` counting the lots without one; the four queries take an optional `tick` the screen should change at SAST midnight and close times. Backend and docs only. **Owed ops:** `bunx convex deploy` before the AD3 frontend ships (four public queries and four indexes: `lotPayments.by_status_and_paidClaimedAt` and `by_status_and_payBy`, `registrationDeposits.by_status_and_paidClaimedAt` and `by_status_and_refundRequestedAt`); no migration or backfill.
