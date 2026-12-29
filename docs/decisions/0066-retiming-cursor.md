# 0066: Demo retiming cursor and legacy batches

Date: 2026-12-27 | Status: Accepted

## Context

Lot numbers may be missing or repeated across a batch boundary. A legacy
continuation records only a number, so it cannot identify which members of a
duplicate group were already processed. An earlier batch may already have
moved the sale and changed lots.

## Decision

Use Convex's opaque index continuation for new batch chains, and cap each
page at 100 lots. Keep accepting the old argument shape but stop those jobs
before writes or scheduling, with a log containing the original arguments. Do not infer a
new cursor or restart a partially completed chain.

## Consequences

The cursor walks all lots in a stable index, including missing and duplicate
numbers. It is not a snapshot or a sale-wide lock: assignments, renumbering,
bids, settlement, overlapping chains and retries still need coordination.
Dense histories may exceed transaction limits. Older jobs may already have
changed a sale, and separately queued decoration jobs remain possible. A
recovery procedure is outstanding; keep the operational hold and investigate
before any recovery. Production settings remain unverified.
