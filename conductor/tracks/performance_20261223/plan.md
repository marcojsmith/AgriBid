# Plan: performance

Spec: [spec.md](./spec.md)

Models (owner, 2026-12-23): coordinator and workers Sonnet 5.6, Opus 5.6 reviews every diff.
One worker at a time, shared with the other AgriBid coordinators. Each row is one PR.

**Working order:** P1, P10, P8, P11, P3, P4 (with N4), P7 PR 1, then (owner, 2026-12-24) A, #553, B, C, the rest of P7, P5, P9, P2, P6. Buyer-facing data savings come first (Sol review, 2026-12-23). If P8 or P9 is still waiting on another track, take the next one. #424's counters were checked on production on 2026-12-23 and match, so P3 is not blocked.

## Tracker

| WP   | Goal                                                                                                                                | Review item | Tier                                      | Depends       | Status    | PR              |
| ---- | ----------------------------------------------------------------------------------------------------------------------------------- | ----------- | ----------------------------------------- | ------------- | --------- | --------------- |
| P1   | Hashed files cached for a year; right preconnect; self-hosted fonts                                                                 | 1, 2        | crucial (live routing)                    | none          | done      | #542            |
| P2   | Backend tests run in Node instead of jsdom                                                                                          | 4           | standard                                  | none          | todo      |                 |
| P3   | Lot page stops reading the whole sale for a total and neighbouring lots                                                             | 3           | crucial (public data)                     | none          | done      | #552            |
| P4   | Home loads in fewer steps and the hero photo gets priority                                                                          | 6           | crucial (public data)                     | P3            | done      | #554, #555 (N4) |
| P5   | Smaller first load: stable library chunks, lazy toasts and header menus                                                             | 9           | standard                                  | P1            | done      | #573            |
| P6   | Admin fee and error totals come from counters                                                                                       | 10          | crucial (money totals, schema)            | #537          | todo      |                 |
| P7   | Bid history reads only the rows it shows                                                                                            | 7           | crucial (bidding, schema)                 | none          | done      | #556, #562      |
| G    | Signed-in visitors no longer see the guest "Register to bid" button before sign-in loads on lot and sale pages; guests do not wait  | none        | crucial (auth; owner approved 2026-12-24) | P7; before P5 | done      | #565            |
| G2   | Home banner: hold the guest "Register to bid" for signed-in visitors while sign-in loads (rule as G, ADR 0039); when a slot is free | none        | crucial (auth; owner approved 2026-12-24) | none          | todo      |                 |
| P8a  | Make and keep small versions of new lot photos (nothing shows them yet)                                                             | 5           | crucial (uploads, schema, live data)      | #498          | done      | #545            |
| P8b1 | The importer and a backfill make small versions                                                                                     | 5           | crucial (live data)                       | P8a           | done      | #550            |
| P8b2 | Pages show the small versions                                                                                                       | 5           | crucial (public data)                     | P8b1 run      | done      | #551            |
| P9a  | Search also matches make, model, year, category and description (platform WP5)                                                      | 8           | crucial (public data, schema, backfill)   | none          | done      | #576            |
| P9b  | Browse pages from an index instead of reading up to 1,001 lots (platform WP6)                                                       | 8           | crucial (public data, schema)             | P9a backfill  | in review |                 |
| P10  | Gallery video loads on Play; sale search waits for a pause in typing                                                                | N1, N2      | standard                                  | none          | done      | #543            |
| P11  | A retried photo upload reuses the uploaded file                                                                                     | N3          | crucial (uploads)                         | none          | done      | #547            |
| M1   | Commit the mobile audit scripts and [results](./mobile-audit-2026-12-24.md)                                                         | none        | standard (tooling and docs)               | none          | done      | #548            |
| A    | The closing bid sheet keeps the accepted amount and cannot submit again                                                             | none        | crucial (bidding, money)                  | none          | done      | #557            |
| #553 | The sale page shows at most 100 lots per status                                                                                     | none        | crucial (public data, owner-approved)     | A             | done      | #558            |
| B    | Clerk start-up: signed-in screens useful sooner, public pages do not wait                                                           | none        | crucial (auth)                            | #553          | done      | #560            |
| C    | Layout shift: every audited screen at 0.25 or less, aim 0.1                                                                         | none        | standard                                  | B             | done      | #561            |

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
- **P8b (from P8a, 2026-12-23).** `retireOldDemo` is unbatched: do not backfill demo lots without batching it. `wbtImport.upsertLots` needs a lower `MAX_LOTS_PER_CALL` once lots have photo sizes. The seeding clear functions delete all lots in one transaction. Backfilled version rows need `userId` = the lot's seller, and `lotId`. Old-draft cleanup is capped at 20 a run, once a day.
- **P9.** `findLots` in `convex/auctions/queries/browse.ts` reads `MAX_RESULTS_CAP + 1` lots for each page, then filters and slices. Agree one brief and one owner with the platform-improvements coordinator. LESSONS 2026-12-22 covers offsets that shift as lots close.

## Independent review (GPT-6.2 Sol, 2026-12-23)

Focused on user benefit and data transfer. Its code claims were checked against the code before being added here; its savings are calculated or estimated, not measured. These refine approved packages:

- **P1.** The 304 responses carry no body, so caching saves about one round trip for each file on a repeat visit, not a re-download. Preload at most one font, chosen by measurement.
- **P3.** Previous and next lot already use a narrow index; leave them. The broad reads are `getPublishedAuction` (sale header), `getEventFacets` and the "more lots" `getEventLots`. Replace the first two with a small title and count read, and load the recommendations later.
- **P4.** Show a usable hero without waiting for the engagement ranking.
- **P5.** Measure total cold bytes and requests per route before splitting. Count Clerk's browser loader separately.
- **P7.** Split into two PRs. First, a small one: the page shows 3 rows but receives up to 20, so send the short list and fetch the rest on "Show all". Then the stored bidder numbers. `toLotDetail` also returns both `images` and `photos` and is re-sent on every bid; find the users of `images` before removing it, and keep live price, eligibility and extensions intact.
- **P8.** Include the lot gallery: the thumbnails (64 px wide) in `LotGallery.tsx` load the full photo. Start with 160 px thumbnails and 320 and 640 px WebP cards, with the full photo on zoom. Test AVIF before adding it.
- **P9.** Return only the fields the browse card uses. `getBrowseLots` sends the full lot summary.

## Approved additions (owner, 2026-12-23)

- **P10 (N1 and N2, standard).** The cold-start video is the first gallery slide and uses `preload="metadata"`: load it only on Play, with the lead photo as its poster. The search box on a sale page starts a new query on every keystroke (`AuctionContainerDetail.tsx`): wait for a short pause in typing.
- **P11 (N3, crucial, uploads).** A photo whose check fails after a completed upload is sent again in full on retry (`usePhotoUploads.ts`). Reuse the uploaded file. Confirm that `checkUpload` can safely run twice, and that a refused or swept file falls back to a fresh upload.
- **N4, goes with P4** (its own PR if large). Sale and lot pages stay blank until settings and the VAT rate arrive: show the title and photos first. Prices, fees, deposit and bidding stay hidden until their values load. Check for layout shift.
- **P9** is one brief and two PRs, owned by this track, and covers platform-improvements WP5 and WP6.

## Approved additions (owner, 2026-12-24)

From the [mobile audit](./mobile-audit-2026-12-24.md).

- **A (crucial, bidding).** After an accepted or cancelled bid, the confirm sheet that is sliding out keeps the reviewed amount and cannot submit.
- **#553 (crucial, public data).** The sale page shows at most 100 lots per status.
- **B (crucial, auth).** Clerk start-up: signed-in screens are useful sooner on a first visit, and public pages do not wait for sign-in. First find why Home's own queries start about 4 s after the header's (7.9 s against 3.7 s on a throttled first visit, measured 2026-12-24, observed and not investigated).
- **C (standard).** Layout shift: every audited screen at 0.25 or less, aim 0.1. Re-measure first.
- **With P7 PR 2.** The bid history must not say "No bids yet." while it is still loading on a lot with bids.

## Follow-ups

- The sale page's own search (`convex/auctions/queries/eventLots.ts`) still matches only title, make and model, not year, category or description (from P9a review).
- Imported sales can exceed `MAX_SALE_LOTS` (100), and the admin cannot then close them by hand or change their dates (found in #553; crucial, state machine).
- The sales list (`summarizeAuction`) takes a sale's closing time from at most 21 lots per status, so it can miss a soft-close extension that the sale page shows (found in #553; standard).
- A closed sale above 500 lots would show "x of 500 lots sold" without a "+", and a filtered count on any sale above 500 has none either (#553; needs wording, no such sale exists).
- `useNow(5000)` re-renders whole pages (`Home`, `AuctionDetail`, `AuctionContainerDetail`, `SellerPage`, `LotBrowser`). Profile before changing it.
- The bid path reads the most recent bid three times for each bid placed.
- Browsing during a staggered sale's close passes its closed, unsettled lots through the database filter and drops them afterwards (ADR 0047). With 2,500 of them a list took 216 page subscriptions and 71 s on a real backend. It needs a settlement backlog (settlement off or stalled, or 1-second gaps), so automatic settlement should be on before a staggered sale runs (accepted in P9b review, #578).
- ESLint rule banning `Buffer` in `convex/` files without `"use node"`, tests excluded (after #546; standard, small).
- Page the orphan sweep: it checks only the newest 500 files aged 1 to 8 days that have no upload record, so a large import or backfill can push older abandoned uploads out of that window. Its walk over all upload records is also slower since the backfill added about 6,600 rows (from P8b1; crucial, file deletion).
- The seeding clear functions delete every lot in one transaction. With the backfilled photo versions that now exceeds the read limit, so they fail without deleting. Batch them before they are next needed (from P8b1).
- Small versions are sized by their longest edge, so a tall photo's copy is narrower than a card on a 3x phone: 82 of 593 lead photos on the test data are upscaled by more than 1.2x. Sizing by width would need an ADR 0034 change and new copies (from P8b2; owner's call).
- Card copies stop at 640 px, so two-up grids at 768 to 1023 px on 2x screens and wide desktop cards are up to about 1.5x stretched; accepted to keep the byte savings (from P8b2 review).
- Hearts that ignore a tap without showing why while sign-in loads: `useCardWatch` (Home, sale page, search results), `SellerPage`, and the "More in this sale" cards on the lot page. Only the lot page's gallery heart shows it is waiting (from B review; standard).

- Layout shift (from the C review; standard, small): the Help contact row's held space collapses when no phone or WhatsApp is set, and the background jobs placeholder is a screen high on wide screens too, where the card below may then be seen to move.
- 2026-12-24: P5 done (#573, v0.76.1, deployed). P9a in review: search matches make, model, year, category and description. On the live catalogue, 11 of 597 public lots are titled only "Tractor" with no make, model or year (measured, public query); search text averages 171 characters a lot (calculated from the public fields).
- 2026-12-24: P9a done (#576, merged as 0b4f74f9, v0.78.0, deployed; backfill 597 lots, 0 stale). P9b in review: a page of 12 browse rows is 5,449 bytes instead of 11,238 (measured in convex-test); a first "active" page reads about a page of lots instead of every match, up to 1,001 (calculated).

## Deviations

- **P9a.** Search is two tiers, title matches first and then the other `searchText` matches, instead of one ranked search, so today's results keep their order and are complete before the backfill (approved in coordination, 2026-12-24; ADR 0045). The same words can list more lots.
- **P9b.** "Active" uses native index cursors: a list restarts at page one, by the client's own reset, at most once as a sale opens, passes its end or fully ends, never because time merely passes; an old offset cursor resets the same way. The list's start time travels in the cursors. A once-a-minute job ("Refresh lists when sales open", switchable) saves each newly opened sale so cached lists re-run; the empty "Active" list says a new sale can take a minute. A page reads at most 1,000 rows and the browse page loads on by itself until its first screen is full; "The lots loaded so far have closed." is gone. A closing staggered sale stays whole in the filter, so a backlog of unsettled lots costs extra requests (all from P9b review). "Closed" and "All" now apply the max hours filter, which they ignored. Card rows are opt-in (`view: "card"`), so older builds keep full rows. Search still pages by offset.
- **P9b note.** A lot finalised while someone pages leaves or moves within the result, which shifts offset cursors (true before P9a, and more frequent with staggered closing). P9b's cursors must not shift.
- **P9b (agreed ahead).** Convex looks at no more than 1,024 search hits, so "no result lost beyond 1,000" holds only for browsing without a search term. With a term, status, category, make and sale filter inside the index and the cap applies after them (approved in coordination, 2026-12-24).
- **#553.** The bound is 500 lots per sale over all statuses, read in status order, not per status. Above it the facets' `total` is the number read (a true lower bound), no longer the exact counter, so the sale page cannot claim lots it cannot list. The sale header's closing time now comes from the extension index, so it has no lot bound. Documents read for a 140-lot sale, one bid and one watcher counter a lot (measured in convex-test): header 101 to 2, facets 103 to 141, first page of 24 150 to 189, all lots 302 (100 cards) to 421 (140 cards).
- **P7, PR 1.** The short list is an optional `preview` argument rather than a second query. With "Show all" open the page keeps both lists subscribed, so opening and closing never blank the rows; that case reads the bidder numbering twice per bid until PR 2 stores the numbers. `images` is removed from `getLotById`: no build since #417 reads it, and a build older than that already fails on the lot page (it calls `getRelatedLots`, removed in #511).
- **P7, PR 2.** A bidder who first bids after a lot's 500th bid now gets their "Bidder N", not "Bidder" (approved in coordination, 2026-12-24). No backfill: lots that already had bids keep the old read until none is left (ADR 0038). With "Show all" open the page still keeps both lists subscribed: on a numbered lot each reads its rows and one number per bidder shown (measured, 500 bids by 20 bidders: 9 and 43 documents, was 506 and 523); a lot without numbers still reads the numbering twice. While the history loads, the space of its rows is held. A sold or unsold imported lot counts its source's bids but lists one or none, so `getLotById` also returns `listedBidCount` for those lots (the same capped look as the history: it stops at 4 valid bids or 40 rows).
- **B.** Measured over HTTP/2: the audit's HTTP/1.1 server, not sign-in, made Home's queries start about 4 s after the header's. Public pages already queried without waiting for sign-in, so nothing there changed. Rendering the shell or heading earlier was not tried as a change: a guarded page already shows the header and a loader, and "ready" means real content. A Clerk preconnect gained nothing measurable and was dropped.
- **P4.** The server picks the sales so the lots can be asked for with them, and the page checks the pick (ADR 0035). The hero does not wait for a separate ranking request: the ranked lot comes in the same answer as the grid, so it is never swapped in afterwards.
- **N4.** Showing the title and photos first gains no time on the test backend: the settings and VAT rate are answered together with the lot or sale. What a visitor did see was the page jumping, so the work also holds space for late parts. The sale page's deposit lines are held for a deposit that is on (the app's default); with it off, the header gets shorter if the settings ever arrive after the sale.

## Run log

- 2026-12-23: review finished and this track written. #537 merged. Sol review added; working order changed to put buyer-facing savings first.
- 2026-12-23: P1 done (#542, v0.73.3, deployed and verified on production: hashed assets `max-age=31536000, immutable`, missing asset 404 `no-store`, crawler previews unchanged; third-party font origins 2 to 0; font bytes for Home unchanged at 86 kB, all measured). P10 in review.
- 2026-12-23: P10 done (#543, v0.73.4, deployed; measured: no video request before Play, and 7 searches to 1 for a 7-letter word). P8 split into P8a and P8b.
- 2026-12-23: P8a done (#545, v0.73.5, merged and deployed; measured on one production photo, 242 kB original: thumb 5.6 kB, small 18 kB, large 66 kB, all WebP). P11 in review.
- 2026-12-24: P8b split into P8b1 (backfill and importer) and P8b2 (show the versions). P8b1 in review.
- 2026-12-24: P8b1 done (#550, merged as 07733f67, v0.73.10, deployed). The backfill ran on production: 2,152 of 2,152 photos, 0 failed, 164.6 MB added, lot records otherwise unchanged. P8b2 in review: on the test backend at 375 px, Home images 1,275 to 608 kB, a sale page's first 12 cards 3,149 to 735 kB, a lot page 2,112 to 1,200 kB (measured).
- 2026-12-24: P8b2 done (#551, merged as cd347a96, v0.73.11). P3 in review: a lot page load in a 100-lot sale reads 2 documents for the sale instead of 314, plus 16 when "More in this sale" is near (measured in a convex-test). One difference from the brief's "identical": with more than 100 lots in one status (imported sales only; the app caps a sale at 100) the old strip chose among the first 100 created, the new one takes the true lowest numbers.
- 2026-12-24: P4 done (#554, merged as 06ddb28a, v0.73.13, deployed). N4 in review: on the test backend at 375 px, layout shift 0.160 to 0.002 on a lot page and 0.325 to 0.002 on a sale page; time to title, photo and price unchanged (measured).
- 2026-12-24: N4 done (#555, merged as 5259a803, v0.73.14). P7's first PR in review: on a lot with 30 bids and 8 photos, each bid sends a viewer 1,613 bytes of history and lot detail instead of 4,292 (measured in convex-test).
- 2026-12-24: P7's first PR done (#556, v0.73.15). Owner approved the order A, #553, B, C, then the rest. Asked to check the live site (notification bell, one photo and one video upload in Sell), the owner replied "Live site works" (not itemised). A in review.
- 2026-12-24: #553 done (#558; verified on production, 140/140 and 119/119 lots reachable). B in review: over HTTP/2 on the test backend at 375 px, first-visit ready My bids 7.8 to 6.2 s, ID step 7.1 to 5.6 s, admin Today 7.4 to 5.8 s, public pages and layout shift unchanged (measured). The committed audit's first-visit times were inflated by HTTP/1.1.
- 2026-12-24: B done (#560, deployed). C in review: on the test backend over HTTP/2 at 375 px, every screen is at 0.1 or less (measured, [results](./mobile-audit-2026-12-24-layout-shift.md)).
- 2026-12-24: C done (#561, deployed). P7 PR 2 in review: on a lot with 500 bids and 20 bidders, the 3-row bid history reads 9 documents instead of 506, the full list 43 instead of 523, with the same bytes returned (measured in convex-test).
- 2026-12-24: P7 done (#562). G in review: with a real signed-in test user at 375 px, "Register to bid" never appears on the lot or sale page; a guest sees it at about 0.56 s, as before; with Clerk blocked and a signed-in cookie it appears after 10 s (measured on the test backend).
- 2026-12-24: G done (#565, deployed). P5 in review: after an app-only deploy a returning visitor downloads 28-69 kB of scripts and styles instead of 180-218 kB (gzip, calculated from measured file lists); guests' first visit is 5-37 kB smaller, signed-in about 10 kB larger. Lazy toasts dropped (ADR 0043).
