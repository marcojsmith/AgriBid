# 0055 - Scoped watch state for displayed lots

Date: 2026-12-26 | Status: Accepted

## Context

The full watched-ID subscription reads up to 1,000 rows even when a page needs one heart. Larger lists are truncated. Cards can be appended while an earlier page remains displayed.

## Decision

Use the existing user-and-lot index for the primary lot and batches of at most 12 displayed cards, matching browse's page size. Retain group membership through reordering and remove only departed IDs; new IDs form their own bounded groups. Keep a known answer for the same signed-in account while its group refreshes, and hold newly added hearts until their state resolves. A mismatched identity clears cached answers. The client's expected identity is included in the query key and checked against Convex authentication to prevent stale results during account changes. Continue the full-list endpoint for old clients; replace its multiple paginate calls with one bounded take while retaining its cap. Watching itself stays paginated.

## Consequences

Large watchlists no longer limit heart correctness on these pages, and watches of another account are never queried. Groups are compacted when their count exceeds twice the ideal, merging the smallest groups first; cached values survive this refresh. Small watchlists and long scrolling sessions can cost more probes and auth work than one shared full-list subscription; filter changes can replace batches. Fixture counts and unmeasured session tradeoffs are recorded in the efficiency track. No migration or backfill is needed.
