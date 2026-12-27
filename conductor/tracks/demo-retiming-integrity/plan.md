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

The per-lot slices retain voided demo bids, recalculate assigned real leaders after demo deletion, and leave lots unchanged when a watcher scan fills. They do not make retiming safe to run: the existing job
can still move a sale before later batches, and a full watcher scan leaves that lot unchanged after the sale has moved. It does not cancel or alter
already scheduled jobs. Keep the import and seed hold in the runbook.

Review follow-up: open-lot reset holds unstamped lots with non-voided real bid history before per-lot writes. Imported lots are normally unstamped, and held lots retain demo bids, watches, leader, status and extension after the sale moves. Stamped histories use the current assignment and rerank only after a demo bid is removed. This is not a sale-wide hold: retiming can move the sale start past real bids, causing legacy settlement to ignore them; an old extension can close before the moved sale; and a sold lot in an open-role sale can lose its demo winning bid. Dense batches can approach transaction limits. Legacy jobs, coordination and recovery remain unresolved.

Demo decoration skips a lot if 500 bids fill its scan or any non-voided bid exists; otherwise it can decorate while retaining fully numbered voided history. Unnumbered histories and number scans exceeding 500 are held to avoid creating partial stored labels. The bounded read shares the insertion transaction, but real-backend contention and dense-history transaction headroom remain unmeasured.

Decoration also holds lots with any real bid history or proxy row, and when the watcher scan plus planned additions exceeds 500. These conservative holds do not establish sale-wide safety.
