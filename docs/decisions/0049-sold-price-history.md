# 0049 - Sold-price history by make and model

Date: 2026-12-24 | Status: Accepted

## Context

Buyers and sellers want to know what machines have sold for (#534). The owner decided that an admin chooses between showing sold prices to everyone, with search engines indexing them, and showing them to signed-in users only, without indexing.

## Decision

- The setting `sold_price_visibility` is `everyone` or `signed_in`. Unset means `signed_in`, so a deploy makes nothing new public. `admin.platformSettings.updateSoldPriceVisibility` sets it and writes an audit entry; `soldPrices.getSoldPriceAccess` reads it, for anyone.
- Every history query (`getSoldPrices`, `getSoldMakes`, `getSoldModels`) enforces it. A refused caller gets a `ConvexError` with code `SIGN_IN_REQUIRED`, never an empty result.
- The history pages may be indexed and listed in the sitemap only in `everyone` mode. No page or URL exists yet; the screen PR applies this.
- The setting governs this feature only. Lot, sale and seller pages still show sold prices as before.
- A row is a `sold` lot that passes `publicLotCheck`, with a make and a model, that is not a demo sale. A lot reported but not hidden by reports is still public, so it is listed.
- Demo sales are never listed: imported lots (`seedId` starting `wbt:`) and lots won by a `mock-` bidder (`isDemoSale`). Their prices and dates are not real sales.
- The price is `currentPrice` and the date `settledAt`, as on the seller page. A row holds lot id, title, make, model, year, price, date and the small first photo, and nothing about the buyer, seller or bids.
- Rows are paged from `by_status_and_make_and_settledAt` or `by_status_and_make_and_model_and_settledAt`, newest sale first, at most 50 a page. Hidden, demo, no-model and draft-sale lots are left out in the query, so they do not leave a page short. A lot whose sale no longer exists is dropped after the page is read.
- The makes and models to choose from come from the sold lots, not the equipment catalogue: each query jumps along the index from one value to the next, at most 500 of them, reading at most 1,000 lot rows. `partial: true` says a limit was reached and some may be missing.

## Consequences

- No imported lot appears, so on a showcase of imported lots the history is empty. Of the 597 public lots on production on 2026-12-24 (none sold), 273 had no make and 331 lacked a make or a model.
- Make and model are matched as stored, so two spellings are two entries.
- Listing makes or models reads past lots that are left out (demo, hidden, draft sale). Past 1,000 rows the list is partial; a maintained list is then the next step.
- The query filter holds the draft sales, so creating or publishing a sale restarts a history list at page one (ADR 0047).
- The screen needs to check `getSoldPriceAccess` before calling the other queries, or catch the error.
- The sitemap is cached (ADR 0041), so after a switch to `signed_in` listed history URLs can linger for up to a day.
