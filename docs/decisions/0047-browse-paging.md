# 0047 - Browsing pages straight from an index

Date: 2026-12-24 | Status: Accepted

## Context

"Active" browsing read up to 1,001 lots for every page, filtered them in memory and sliced by offset, so lots past 1,000 could not be reached. The browse card was sent the whole lot summary.

## Decision

- Without a search term, every list is one Convex `paginate` over an index, with the filters in the query. Orders are unchanged: newest first, oldest first by make, by year for a year range.
- "Active" adds the published sales that have started to the filter. A sale whose every lot has ended but is not settled is left out. Lots that ended inside a still-open sale are dropped from the page.
- `matchesLotFilter` states the filter rules for search results and checks each page; a test keeps it and the database filter in step.
- A numeric cursor (the old offset) on an active list is answered with `InvalidCursor`, which `usePaginatedQuery` turns into a fresh first page.
- `view: "card"` returns only what the browse card shows, without `totalCount`. Calls without it (older builds) get the full row and the count.
- Search keeps offset paging (ADR 0045).

## Consequences

- No lot is out of reach when browsing, and a cursor is a position that lots closing or settling do not move.
- A Convex cursor belongs to its exact filter. When a sale opens, is settled or has its last lot end while someone has loaded more pages, their list restarts at page one. Creating a draft sale does not.
- "Closed" and "All" now apply the max hours filter; before, they ignored it.
- A page can hold fewer lots than asked for, or none, while more follow.
- Older builds still cost a second read of up to 1,001 lots for `totalCount`.
