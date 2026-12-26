# 0059 - Prepare a dormant browse projection

Date: 2026-12-26 | Status: Accepted

## Context

Active browsing spends many subscriptions on closed, unsettled staggered lots. Existing cursors depend on stable filters and the source of each lot's close includes its sale and any extension. Enabling a partial projection could hide open lots or expose withheld ones.

## Decision

Prepare a private, rebuildable per-lot projection of sale opening and effective closing times, indexed by lot and by sale and close. Bounded internal reconciliation reads current authoritative rows in a transaction and deletes entries for missing, withheld or ineligible rows. A separate projection scan removes orphans. Neither phase certifies completeness: changes during a pass can require another pass.

This is infrastructure only. No public query uses the projection. Bid extensions, single or bulk admin status edits, assignment, manual unassignment, flag hide, dismissal restore, seller draft deletion, seller withdrawal, bid voids, consideration resolution and expiry, and admin early closure reconcile their lot in the same transaction; other writers remain unsynchronized. No backfill, scheduled work or readiness marker is enabled. Settlement remains independent. A future change must synchronize every source write, provide a race-safe backfill and verification, and design stable ordered pagination before any read switch. Public visibility and bidding must still be checked against authoritative data.

## Consequences

Reconciliation repairs up to two rows atomically; three or more are left untouched so dormant data cannot reject a bid or assignment. Before any read cutover, operators must page `browseProjection:findDuplicates`, repeat `browseProjection:repairDuplicates` for each reported lot until `hasMore` is false, then restart the scan and reconcile both phases until verification is clean. Repair removes at most 32 extra rows per transaction and re-reads the authoritative lot when complete. Scans can race writes and do not certify readiness; no production operation is run automatically. Errors other than duplicate overflow still abort their enclosing transaction.

The new table may be empty or stale indefinitely and must not be used for public decisions. Reconciliation can be exercised on an isolated backend without changing existing lot or sale data. This slice does not improve browse performance; it makes the incremental work reviewable without risking missing lots during rollout.
