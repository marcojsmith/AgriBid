# Demo retiming integrity plan

Spec: [spec.md](./spec.md)

- [~] Preserve stored real bidder numbers for completely numbered histories;
  partly numbered histories fall back to derived labels and may be relabelled.
  Lots whose bounded scans fill are left unchanged.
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
can still move a sale before later batches, and an assigned lot can retain a
deleted demo bid's price when a lower real bid remains. It can still delete
voided demo bids on lots below the scan bound. It does not cancel or alter
already scheduled jobs. Keep the import and seed hold in the runbook.
