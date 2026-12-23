# Plan: performance

Spec: [spec.md](./spec.md)

Models (owner, 2026-12-23): coordinator and workers Sonnet 5.6, Opus 5.6 reviews every diff.
One worker at a time, shared with the other AgriBid coordinators. Each row is one PR.

## Tracker

| WP  | Goal                                                                     | Review item | Tier                                 | Depends        | Status | PR  |
| --- | ------------------------------------------------------------------------ | ----------- | ------------------------------------ | -------------- | ------ | --- |
| P1  | Hashed files cached for a year; right preconnect; self-hosted fonts      | 1, 2        | crucial (live routing)               | none           | todo   |     |
| P2  | Backend tests run in Node instead of jsdom                               | 4           | standard                             | none           | todo   |     |
| P3  | Lot page stops reading the whole sale for a total and neighbouring lots  | 3           | crucial (public data)                | none           | todo   |     |
| P4  | Home loads in fewer steps and the hero photo gets priority               | 6           | crucial (public data)                | P3             | todo   |     |
| P5  | Smaller first load: stable library chunks, lazy toasts and header menus  | 9           | standard                             | P1             | todo   |     |
| P6  | Admin fee and error totals come from counters                            | 10          | crucial (money totals, schema)       | #537           | todo   |     |
| P7  | Bid history reads only the rows it shows                                 | 7           | crucial (bidding, schema)            | none           | todo   |     |
| P8  | Small photo versions on cards and thumbnails                             | 5           | crucial (uploads, schema, live data) | #498           | todo   |     |
| P9  | Browse and search page from an index instead of reading up to 1,001 lots | 8           | crucial (public data, schema)        | platform WP5/6 | todo   |     |

## Decisions taken (owner, 2026-12-23)

- **Order:** after #537 and the #498/#514 PR, before the [platform-improvements](../platform-improvements_20261223/plan.md) packages. P9 is done once, together with that track's WP5 and WP6, because they rewrite the same query.
- **Merging:** squash-merge with `--admin` once Lint, Type check, Test and Build pass on the head commit and the Opus review is clean. This covers every PR in this track.
- **Live data:** after a merge deploys, the coordinator may run that package's documented backfill on production, after a `convex export` backup, and then check the result. Backfills add fields and files; they never delete originals. Anything beyond that needs the owner.

## Notes for the briefs

Found by reading `c2ce4bcc` on 2026-12-23. Re-check before briefing.

- **P1.** Production sends `public, max-age=0, must-revalidate` for `/assets/index-*.js`. The routes in `vercel.json` are live link-preview routing (ADR 0028). A `continue` route before `filesystem` also matches missing files, so the `/assets/.*` 404 route must set its own `no-store`; `src/lib/chunkReload.ts` relies on old chunks returning 404. Check a real file and a missing one on a Vercel preview before merging. `index.html` preconnects to `dynamic.convex.cloud`; the live origin comes from `VITE_CONVEX_URL`, and `siteUrlPlugin` in `vite.config.ts` already fills in `%SITE_URL%`. Fonts are Inter 400 to 700 and Lora 500 to 700: keep every weight that is used, so the look does not change. Check whether a Content-Security-Policy or the service worker names the Google font hosts.
- **P2.** Sample of 14 files (193 tests): 4.13 s in jsdom, 2.25 s in Node, all passing in both. Use Vitest projects: Node for `convex/` and `api/`, jsdom for `src/`. The number of test files and tests must stay the same, and coverage thresholds must still apply. `src/test/setup.ts` may need a DOM-free part. LESSONS 2026-12-18 and ADR 0027 cover jsdom and Node versions.
- **P3.** `useLotPageData.ts` calls `getEventFacets` only for `total` and `capped`, and `getEventLots` with a limit of 5. Both go through `loadEventLots`, up to 101 lots for each of four statuses. A per-sale counter exists (`syncAuctionLotCount`), but its backfill, `migrations:backfillAuctionLotCounts` (#424), is not recorded as run on production. Check that read-only first; the total must be right for sales without a counter. Confirm the counter counts the same lots the page counts today.
- **P4.** `getPublishedAuctions` must finish before the featured lot, lot grid and facets start, and the hero photo waits for the ranking. `getHomeLots` and `getHomeFacets` both call `loadOpenLots`. Hero `<img>`: `src/components/home/HomeHero.tsx`. The page must still update live.
- **P5.** Entry chunk 596 kB (178 kB gzip): react-dom 198, Convex 55, Sonner 33. Vite 8 uses rolldown (`build.rolldownOptions`). A toast fired before the lazy toaster mounts must still appear. Compare total first-load gzip on Home and the lot page, not only the entry file.
- **P6.** `getFeeStats` collects `lotFees`; `getErrorReportStats` collects `errorReports`, stack traces included. #537 changes `convex/admin/fees.ts` and the fee ledger, so start from its merged version. A `lotFees` counter exists (`recomputeLotFeeCounters`), but it may not hold the amounts. Money totals must match a full recount in a test. `batchFetchReadCounts` in `convex/notifications.ts` has the same problem; include it if small.
- **P7.** `getLotBidHistory` reads the 500 oldest bids to number bidders and 40 newest to show 20. Labels must not change: "Bidder N" in first-bid order, counting voided bids, with nothing derived from the user id. Store the number once per lot and bidder inside the bid transaction, and fall back to today's read for lots without stored numbers. Every path that inserts a bid must set it, including proxy bids, seeds and imports. Bidder ids must never reach the public query result.
- **P8.** `convex/storageCleanup.ts` deletes files that no table references, and that cron is on in production. **Small versions must be registered as referenced in the same PR, or the sweep deletes them.** Also cover lot deletion, photo replacement, the upload content check (ADR 0032), the claim and sweep steps (ADR 0029) and `scripts/import-wbt.ts`. `images` is an object or a legacy array of storage ids. Cards fall back to the original when no small version exists. Eight live lead photos averaged 278 kB. Identity and address documents are encrypted and must never go through this path. Settle where resizing runs (browser at upload, or a server action) before briefing: the backend is self-hosted, and native image libraries may not load there.
- **P9.** `findLots` in `convex/auctions/queries/browse.ts` reads `MAX_RESULTS_CAP + 1` lots for each page, then filters and slices. Agree one brief and one owner with the platform-improvements coordinator. LESSONS 2026-12-22 covers offsets that shift as lots close.

## Follow-ups

- `useNow(5000)` re-renders whole pages (`Home`, `AuctionDetail`, `AuctionContainerDetail`, `SellerPage`, `LotBrowser`). Profile before changing it.
- The bid path reads the most recent bid three times for each bid placed.

## Run log

- 2026-12-23: review finished and this track written.
