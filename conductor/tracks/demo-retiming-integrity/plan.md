# Demo retiming integrity plan

Spec: [spec.md](./spec.md)

- [~] Preserve stored real bidder numbers for completely numbered histories;
  partly numbered histories fall back to derived labels and may be relabelled.
  Lots whose bounded scans fill are left unchanged.
- [ ] Design and implement bounded sale-wide coordination with transactional
      protection against new bids, assignment changes, settlement, overlapping
      runs and retries. A multi-transaction scan alone is not a safety certificate.
- [~] Legacy retime batches stop without writes, including first batches. Already moved sales need investigation and an explicit recovery procedure; separately queued decoration jobs are unchanged.
- [~] Opaque index cursors cover unnumbered and duplicate lot numbers in bounded batches. Concurrent assignment or renumbering can move lots across the cursor; coordination remains required.
- [ ] Correct reset state and counters for more than 500 bids or watchers,
      retained real and voided history, extensions and mixed demo/real leaders.
- [ ] Verify transaction headroom, settlement timing and projection consistency;
      retain the authoritative public reader until separate readiness work lands.

The per-lot slices retain voided demo bids, recalculate assigned real leaders after demo deletion, and leave lots unchanged when a watcher scan fills. They do not make retiming safe to run: the existing job
can still move a sale before later batches, and a full watcher scan leaves that lot unchanged after the sale has moved. Legacy retime batches now stop, but already queued decoration jobs remain. Keep the import and seed hold in the runbook.

Review follow-up: open-lot reset holds unstamped lots with non-voided real bid history before per-lot writes. Imported lots are normally unstamped, and held lots retain demo bids, watches, leader, status and extension after the sale moves. Stamped histories use the current assignment and rerank only after a demo bid is removed. This is not a sale-wide hold: retiming can move the sale start past real bids, causing legacy settlement to ignore them; an old extension can close before the moved sale; and a sold lot in an open-role sale can lose its demo winning bid. Dense batches can approach transaction limits. Legacy jobs, coordination and recovery remain unresolved.

Demo decoration skips a lot if 500 bids fill its scan or any non-voided bid exists; otherwise it can decorate while retaining fully numbered voided history. Unnumbered histories and number scans exceeding 500 are held to avoid creating partial stored labels. The bounded read shares the insertion transaction, but real-backend contention and dense-history transaction headroom remain unmeasured.

Decoration also holds lots with any real bid history or proxy row, and when the watcher scan plus planned additions exceeds 500. These conservative holds do not establish sale-wide safety.

Cursor pagination is a partial improvement, not a safety certificate. The new cursor is scoped to the sale index and cannot safely translate a legacy lot-number cursor. Legacy retime jobs stop and log the original arguments without scheduling a successor; inspect previously moved sales and unfinished scheduled work before any recovery, and do not blindly restart. A concrete recovery procedure is still outstanding. Already queued `seedLiveDemo` jobs remain possible. Concurrent writes, overlapping new chains, retries, and dense-history transaction limits remain unresolved. The hold and settlement setting remain unchanged.

Stopped legacy jobs report success; search the exact warning in the runbook. The failure and retention semantics of changing this to a thrown error on the self-hosted deployment remain unverified.
