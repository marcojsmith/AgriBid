# 0047 - Browsing pages straight from an index

Date: 2026-12-24 | Status: Accepted

## Context

"Active" browsing read up to 1,001 lots for every page, filtered them in memory and sliced by offset, so lots past 1,000 could not be reached. The browse card was sent the whole lot summary.

## Decision

- Without a search term, every list is one Convex `paginate` over an index, with the filters in the query. Orders are unchanged: newest first, oldest first by make, by year for a year range.
- "Active" adds to the filter the sales that had started when the list did (one sale on a sale page; none started means an empty page without reading lots). For a sale past its end time it also requires the lot to be still open then: extended past that time, or, with a closing gap, numbered above the last one due (`lib/lotClose`). That time travels in the list's cursors (`@<ms>:<cursor>`), so every page asks the same question: a cursor belongs to its filter, and the filter must not move with the clock. A client that alters the time gains nothing, as each page is checked against the server's clock. Lots that closed after it are dropped from the page.
- Bulk rows must be excluded in the database. `paginate` counts rows that pass the filter, so lots dropped afterwards still use up the page. Measured on a real backend, to load the whole list: 2,500 unstarted lots ahead took 212 page subscriptions and 28 s when all published sales were in the filter, 9 and 1.1 s without them. 5,000 closed, unsettled lots gave no open lot in 90 s (252 subscriptions) when a sale was filtered whole, and all 21 open lots in 2.6 s (17) with the per-lot rule.
- Nothing else writes when a sale starts, and Convex may serve a list it cached before. A cron, "announce sale openings", saves each newly started sale once a minute (`updatedAt`), which re-runs those lists for open pages and new visitors. It is not an admin-switchable job.
- One page reads at most 1,000 index rows (`maximumRowsRead`), with or without "Active". The count for older builds reads at most 1,001 rows and says "1000+" when that is not all of them.
- The browse page keeps loading by itself until the first screen is full or the list ends.
- `matchesLotFilter` states the filter rules for search results and checks each page; a test keeps it and the database filter in step.
- A numeric cursor (the old offset) on an active list is answered with `InvalidCursor`, which `usePaginatedQuery` turns into a fresh first page.
- `view: "card"` returns only what the browse card shows, without `totalCount`. Calls without it (older builds) get the full row and the count.
- Search keeps offset paging (ADR 0045).

## Consequences

- No lot is out of reach when browsing, and a cursor is a position that lots closing or settling do not move.
- A Convex cursor belongs to its exact filter. With "Active", a list restarts at page one when one of its sales changes (closes, say), and a list not yet split into pages restarts when a sale opens. Without "Active" ("Closed", "All"), the filter holds the draft sales, so creating or publishing a sale restarts the list. Time passing alone never does.
- A sale shows in browsing up to a minute after it starts. A list already split into pages takes it in when the list next starts.
- "Closed" and "All" now apply the max hours filter; before, they ignored it.
- A page can hold fewer lots than asked for, or none, while more follow. With many lots filtered out ahead of the wanted ones, filling a screen takes several requests (measured on a real backend: 8 page subscriptions for "Closed" by make past 2,500 open-sale rows; Convex answered `SplitRequired` with a `splitCursor` and the client split the pages).
- Older builds still cost a second read of up to 1,001 rows for `totalCount`, and may show an empty page with a Load more button.
