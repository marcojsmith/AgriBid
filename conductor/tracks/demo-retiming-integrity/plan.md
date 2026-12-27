# Demo retiming integrity plan

Spec: [spec.md](./spec.md)

- [~] Preserve existing real bidder-number rows during demo cleanup; the first
  slice retains all numbers when a real number is present or a read reaches its
  bound. Mixed legacy histories with missing numbers need further work.
- [ ] Design and implement bounded sale-wide coordination with transactional
      protection against new bids, assignment changes, settlement, overlapping
      runs and retries. A multi-transaction scan alone is not a safety certificate.
- [ ] Handle already scheduled legacy batches, including chains that may have
      moved a sale before deployment; provide an explicit recovery procedure.
- [ ] Replace the lot-number cursor, which skips unnumbered lots and can skip
      duplicate boundary numbers. Test stable continuation and concurrent changes.
- [ ] Correct reset state and counters for more than 500 bids or watchers,
      retained real and voided history, extensions and mixed demo/real leaders.
- [ ] Verify transaction headroom, settlement timing and projection consistency;
      retain the authoritative public reader until separate readiness work lands.

The bidder-number slice does not make retiming safe to run: the existing job
can still move a sale before later batches and reset a lot despite a real bid
past its 500-row limit. It does not cancel or alter already scheduled jobs.
