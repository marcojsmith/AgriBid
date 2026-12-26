# Plan: efficiency review

Spec: [spec.md](./spec.md) - Branch: `perf/lead-photo-critical-path`

Iteration order subject to dependencies: #1, #8, #6, #5, #2, #4, #3, #9, #10, #7. Implement with Terra 6.1; the parent arranges crucial final review with Opus 5.6.

- [~] #1 Lead media priority, display copies, deferred distant slides and moderation previews.
- [~] #8 Bounded watch lookups implemented on `perf/scale-watch-state-lookups`; pending review and merge.
- [~] #6 Auth waterfall and pending heart feedback: pending heart feedback and identity-bound toggles implemented on `perf/heart-tap-feedback`; checks passed, review pending.
- [~] #5 Reuse bid state; verify proxy, ties, extensions and concurrent consistency.
- [~] #2 Active browse on `feat/closing-time-browse-index`: dormant close-time projection and bounded manual reconciliation; lifecycle synchronization, verified migration, cursor generation and public read path remain.
- [ ] #4 Sale pagination and summaries; verify close, cursor and counts.
- [ ] #3 Live projection; verify bid consistency and public visibility.
- [ ] #9 Bounded dirty engagement refresh and reconciliation.
- [ ] #10 Candidate filtering for saved-search alerts.
- [ ] #7 Public bootstrap and caching; verify fail-closed visibility and purge before any rollout.

## Follow-ups

- #2: The first slice deliberately has no automatic projection updates, readiness marker, public reader or backfill on deploy. Add atomic synchronization for assignment, publication, import, sale edits, soft-close bids, withdrawal, hiding and deletion; handle large imports and old rows with resumable reconciliation and race-safe verification. Design an ordered, bounded public read path and explicit cursor generations before switching reads. Until then the existing public query is authoritative and the 2,500-row acceptance test remains skipped.
- #5: A proxy response stamped one millisecond ahead can sort above a higher manual bid placed within that millisecond, suppressing an outbid alert and reporting the wrong seller top amount. Fix notification leader selection separately. Coordinate integration with PR #601: its current-sale leader can be undefined and changes relisted-lot leader semantics; recheck types and preserve bid validation behavior when combining the branches.

## Measurement and gates

2026-12-26 #2 infrastructure: lint, type-check, build and full coverage passed after restoring the locked `convex-test` patch (8,166 tests passed, one future acceptance test skipped; 97.41% statements and 93.23% branches). A deploy and both reconciliation phases were exercised on a separate local backend; no public browse improvement is claimed yet.

2026-12-26 #2: A convex-test fixture with 2,500 closed, unsettled staggered lots ahead of 21 open lots does not finish within 15 24-item page requests. The acceptance test is skipped until the public read path is implemented. On a separate empty local Convex backend with the same ordering and 24-item pages, the current query returned all 21 open lots after 106 sequential subscriptions in 7.0 s. In a later idempotent reconciliation pass over 2,521 projected lots, each phase took 26 calls: the lot scan took 1.35 s and projection scan 1.60 s. These are single local runs, not production latency or physical-read measurements. The isolated backend uses ports 3250/3251 and its own Docker volume; its temporary fixture files are under the system temp directory `agribid-browse-index-isolated`.

2026-12-26 #5: The ordinary mocked mutation fixture reads the lot once instead of three times, and the sale once instead of three times (including soft close); the prior leader is queried once instead of twice. The post-write leader query remains to preserve existing notification behavior. The fixture also makes a third bids query for bidder numbering. Counts are scoped logical calls, not physical reads; latency and real backend contention were not measured. Full coverage passed (8,164 tests, 97.42% statements and 93.23% branches); the later void/legacy fixture also passed targeted testing.

2026-12-26 recheck: in-flight feedback is suppressed after unmount, page or account changes; successful watches use current alert preferences at completion. StrictMode and concurrent initial watch creation with one counter increment have targeted regression tests.

2026-12-26 review follow-up: full coverage passed (8,154 tests; 97.42% statements, 93.22% branches); type-check and build passed. Pending hearts request the desired watched state atomically, including after another tab changes it. Old clients retain toggle semantics. Preview builds using an older backend reject the new optional mutation argument; do not fall back to an unguarded toggle. Test against an isolated backend with the matching functions.

2026-12-26 #6: lint, type-check, build and full coverage passed (8,150 tests; 97.43% statements, 93.23% branches). The first coverage run exposed an unpatched `convex-test` installation; `bun install --frozen-lockfile` restored the repository patch and the scheduled-drain test passed.

2026-12-26: A single current-build isolated lab trace used the existing HTTP/2 harness at 375×812, 4× CPU slowdown, 562.5 ms network latency and a 150 ms backend proxy. On cold guest /login, Clerk script ran from 1.34 to 3.21 s, the login chunk arrived at 3.76 s, Clerk client/environment at 4.70 s and its sign-in chunk at 7.20 s. In one cold saved-buyer /dashboard/bids trace, Clerk script arrived at 3.23 s, token response and Authenticate at 5.21 s, and authenticated identity transition at 5.96 s. In a separate same-condition guest sample the identifier field became visible at 7.74 s cold and 2.19 s on a repeat navigation. These are individual lab observations, not p50/p95 or production timings; field visibility is not a full usability measurement. They do not establish an avoidable app-owned auth serialization, so the route-specific preload is unchanged. The test backend was started without deploying functions or changing fixture data. Preview browser navigation and snapshot timed out; the fallback lab browser checked the pending lot heart and toast at 375×812, 768×1024 and 1440×900, with no horizontal overflow. This used a blocked Clerk script and existing test data; signed-in completion, account switching and grid hearts were not visually checked.

2026-12-26 re-review: Group identifiers now increase monotonically within the mounted hook, preventing collisions when removed lots return. Authentication recovery on the lot and grid hearts respects the guest hold and offers sign-in after the hold; heart lookups are skipped while the account changes.

2026-12-26 review follow-up: Card lookups now follow the same time and status rule as the rendered hearts; seller cards also switch to closed state when their close time passes. Groups compact only beyond twice the ideal count, avoiding unbounded single-ID subscriptions while retaining cached state. Guest heart feedback uses the bounded sign-in hold. A fake-client test exercises the real Convex subscription and account identity.

2026-12-26: In convex-test with 500 watch rows, instrumented indexed reads returned 500 watch documents for the legacy full list; a watched primary lot used one probe and one document; a 24-card page with 12 watched and 12 unwatched used two 12-ID queries, 24 probes and returned 12 documents. Two half-watched pages used 48 probes and returned 24 documents. JSON results measured 17,501 bytes for the legacy list, 422 for one page, and 844 for two pages (fixture IDs, excluding protocol and auth). A stable full first group can be reused as another is added. For a user with three watches all on the 24-card page, both methods returned three documents; the full list returned 106 JSON bytes with one range query, while the scoped method returned 108 bytes across two queries and needed 24 index probes. Changing filters or short batches can cause rereads. Real session bandwidth, cache reuse and watch-list distributions are unmeasured; the fixture does not establish end-to-end savings. The old list keeps its cap for older clients; replacing repeated pagination with a single bounded take fixes lists over 100 where Convex rejects multiple paginate calls. See ADR 0055.

2026-12-25: Home's hero is already high priority and discovered after showcase/sale queries. A fixture-only preview with no backend was checked at 375x812, 768x1024 and 1440x900, including the meter thumbnail. It uses one local image and is not a representative network or sharpness test. An equivalent current-build waterfall and real-phone timing were unavailable; the older lab measurements in the review are historical, not current user timings. Capture before/after traces with an isolated backend before claiming an impact. No paid services, host changes or enabling settlement are included.
