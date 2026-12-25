# Plan: efficiency review

Spec: [spec.md](./spec.md) ? Branch: `perf/lead-photo-critical-path`

Iteration order subject to dependencies: #1, #8, #6, #5, #2, #4, #3, #9, #10, #7. Implement with Terra 6.1; the parent arranges crucial final review with Opus 5.6.

- [~] #1 Lead media priority, display copies, deferred distant slides and moderation previews.
- [ ] #8 Bounded watch lookups; compare whole-session work.
- [ ] #6 Auth waterfall and pending heart feedback.
- [ ] #5 Reuse bid state; verify proxy, ties, extensions and concurrent consistency.
- [ ] #2 Active browse; verify close and cursor behavior.
- [ ] #4 Sale pagination and summaries; verify close, cursor and counts.
- [ ] #3 Live projection; verify bid consistency and public visibility.
- [ ] #9 Bounded dirty engagement refresh and reconciliation.
- [ ] #10 Candidate filtering for saved-search alerts.
- [ ] #7 Public bootstrap and caching; verify fail-closed visibility and purge before any rollout.

## Measurement and gates

2026-12-25: Home's hero is already high priority and discovered after showcase/sale queries. A fixture-only preview with no backend was checked at 375?812, 768?1024 and 1440?900, including the meter thumbnail. It uses one local image and is not a representative network or sharpness test. An equivalent current-build waterfall and real-phone timing were unavailable; the older lab measurements in the review are historical, not current user timings. Capture before/after traces with an isolated backend before claiming an impact. No paid services, host changes or enabling settlement are included.
