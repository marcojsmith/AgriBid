# Plan: efficiency review

Spec: [spec.md](./spec.md) - Branch: `perf/lead-photo-critical-path`

Iteration order subject to dependencies: #1, #8, #6, #5, #2, #4, #3, #9, #10, #7. Implement with Terra 6.1; the parent arranges crucial final review with Opus 5.6.

- [~] #1 Lead media priority, display copies, deferred distant slides and moderation previews.
- [~] #8 Bounded watch lookups implemented on `perf/scale-watch-state-lookups`; pending review and merge.
- [ ] #6 Auth waterfall and pending heart feedback.
- [ ] #5 Reuse bid state; verify proxy, ties, extensions and concurrent consistency.
- [ ] #2 Active browse; verify close and cursor behavior.
- [ ] #4 Sale pagination and summaries; verify close, cursor and counts.
- [ ] #3 Live projection; verify bid consistency and public visibility.
- [ ] #9 Bounded dirty engagement refresh and reconciliation.
- [ ] #10 Candidate filtering for saved-search alerts.
- [ ] #7 Public bootstrap and caching; verify fail-closed visibility and purge before any rollout.

## Measurement and gates

2026-12-26 re-review: Group identifiers now increase monotonically within the mounted hook, preventing collisions when removed lots return. Authentication recovery on the lot and grid hearts respects the guest hold and offers sign-in after the hold; heart lookups are skipped while the account changes.

2026-12-26 review follow-up: Card lookups now follow the same time and status rule as the rendered hearts; seller cards also switch to closed state when their close time passes. Groups compact only beyond twice the ideal count, avoiding unbounded single-ID subscriptions while retaining cached state. Guest heart feedback uses the bounded sign-in hold. A fake-client test exercises the real Convex subscription and account identity.

2026-12-26: In convex-test with 500 watch rows, instrumented indexed reads returned 500 watch documents for the legacy full list; a watched primary lot used one probe and one document; a 24-card page with 12 watched and 12 unwatched used two 12-ID queries, 24 probes and returned 12 documents. Two half-watched pages used 48 probes and returned 24 documents. JSON results measured 17,501 bytes for the legacy list, 422 for one page, and 844 for two pages (fixture IDs, excluding protocol and auth). A stable full first group can be reused as another is added. For a user with three watches all on the 24-card page, both methods returned three documents; the full list returned 106 JSON bytes with one range query, while the scoped method returned 108 bytes across two queries and needed 24 index probes. Changing filters or short batches can cause rereads. Real session bandwidth, cache reuse and watch-list distributions are unmeasured; the fixture does not establish end-to-end savings. The old list keeps its cap for older clients; replacing repeated pagination with a single bounded take fixes lists over 100 where Convex rejects multiple paginate calls. See ADR 0055.

2026-12-25: Home's hero is already high priority and discovered after showcase/sale queries. A fixture-only preview with no backend was checked at 375x812, 768x1024 and 1440x900, including the meter thumbnail. It uses one local image and is not a representative network or sharpness test. An equivalent current-build waterfall and real-phone timing were unavailable; the older lab measurements in the review are historical, not current user timings. Capture before/after traces with an isolated backend before claiming an impact. No paid services, host changes or enabling settlement are included.
