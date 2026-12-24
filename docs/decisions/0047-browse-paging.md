# 0047 - Browsing pages straight from an index

Date: 2026-12-24 | Status: Accepted

## Context

"Active" browsing read up to 1,001 lots for every page, filtered them in memory and sliced by offset, so lots past 1,000 could not be reached. The browse card was sent the whole lot summary.

## Decision

- Without a search term, every list is one Convex `paginate` over an index, with the filters in the query. Orders are unchanged: newest first, oldest first by make, by year for a year range.
- "Active" adds to the filter the sales that had started, and had not fully ended, when the list did. That time travels in the list's cursors (`@<ms>:<cursor>`), so every page asks the same question: a cursor belongs to its filter, and the filter must not move with the clock. A client that alters the time gains nothing, as each page is checked against the server's clock. Closed lots are dropped from the page.
- Unstarted sales must be excluded in the database. `paginate` counts rows that pass the filter, so lots dropped afterwards still use up the page: with 2,500 lots of an upcoming sale ahead, filtering on all published sales took 212 page subscriptions and 28 s to show 41 lots on a real backend; excluding them took 9 and 1.1 s.
- One page reads at most 1,000 index rows (`maximumRowsRead`), with or without "Active". The count for older builds reads at most 1,001 rows and says "1000+" when that is not all of them.
- The browse page keeps loading by itself until the first screen is full or the list ends.
- `matchesLotFilter` states the filter rules for search results and checks each page; a test keeps it and the database filter in step.
- A numeric cursor (the old offset) on an active list is answered with `InvalidCursor`, which `usePaginatedQuery` turns into a fresh first page.
- `view: "card"` returns only what the browse card shows, without `totalCount`. Calls without it (older builds) get the full row and the count.
- Search keeps offset paging (ADR 0045).

## Consequences

- No lot is out of reach when browsing, and a cursor is a position that lots closing or settling do not move.
- A Convex cursor belongs to its exact filter. With "Active", a list someone has paged restarts at page one when one of its sales closes, or when the first page is re-run after a data change and another sale has started meanwhile. Without "Active" ("Closed", "All"), the filter holds the draft sales, so creating or publishing a sale restarts the list. Time passing alone never does.
- A sale that starts while a list is open joins it when the list next starts.
- "Closed" and "All" now apply the max hours filter; before, they ignored it.
- A page can hold fewer lots than asked for, or none, while more follow. With many lots filtered out ahead of the wanted ones, filling a screen takes several requests (measured on a real backend: 8 page subscriptions for "Closed" by make past 2,500 open-sale rows; Convex answered `SplitRequired` with a `splitCursor` and the client split the pages).
- Older builds still cost a second read of up to 1,001 rows for `totalCount`, and may show an empty page with a Load more button.
