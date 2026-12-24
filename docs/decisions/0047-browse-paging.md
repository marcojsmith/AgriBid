# 0047 - Browsing pages straight from an index

Date: 2026-12-24 | Status: Accepted

## Context

"Active" browsing read up to 1,001 lots for every page, filtered them in memory and sliced by offset, so lots past 1,000 could not be reached. The browse card was sent the whole lot summary.

## Decision

- Without a search term, every list is one Convex `paginate` over an index, with the filters in the query. Orders are unchanged: newest first, oldest first by make, by year for a year range.
- "Active" adds the published sales to the filter. Lots of sales that have not started, and lots that have closed, are dropped from the page. The filter must not depend on the clock: a cursor belongs to its filter, and a cached page read before a sale starts would otherwise hand out a cursor the next request refuses.
- One page reads at most 1,000 index rows (`maximumRowsRead`), with or without "Active". The count for older builds reads at most 1,001 rows and says "1000+" when that is not all of them.
- The browse page keeps loading by itself until the first screen is full or the list ends.
- `matchesLotFilter` states the filter rules for search results and checks each page; a test keeps it and the database filter in step.
- A numeric cursor (the old offset) on an active list is answered with `InvalidCursor`, which `usePaginatedQuery` turns into a fresh first page.
- `view: "card"` returns only what the browse card shows, without `totalCount`. Calls without it (older builds) get the full row and the count.
- Search keeps offset paging (ADR 0045).

## Consequences

- No lot is out of reach when browsing, and a cursor is a position that lots closing or settling do not move.
- A Convex cursor belongs to its exact filter. When a sale is published or closed while someone has loaded more pages, their list restarts at page one. Time passing, and creating a draft sale, do not.
- "Closed" and "All" now apply the max hours filter; before, they ignored it.
- A page can hold fewer lots than asked for, or none, while more follow. With large upcoming or unsettled sales, filling a screen takes several requests.
- Older builds still cost a second read of up to 1,001 rows for `totalCount`, and may show an empty page with a Load more button.
