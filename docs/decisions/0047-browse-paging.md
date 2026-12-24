# 0047 - Browsing pages straight from an index

Date: 2026-12-24 | Status: Accepted

## Context

"Active" browsing read up to 1,001 lots for every page, filtered them in memory and sliced by offset, so lots past 1,000 could not be reached. The browse card was sent the whole lot summary.

## Decision

- Without a search term, every list is one Convex `paginate` over an index, with the filters in the query. Orders are unchanged: newest first, oldest first by make, by year for a year range.
- "Active" adds to the filter the sales that had started and not fully ended when the list did (one sale on a sale page; none means an empty page without reading lots). Past its end, a sale without a closing gap also requires `extendedEndTime` after the sale's end. A staggered sale stays whole until its last lot closes. Closed lots let through are dropped from the page. The list's start time travels in its cursors (`@<ms>:<cursor>`); a client that alters it gains nothing, as each page is checked against the server's clock.
- The filter must not follow the clock. The first page has no cursor to hold a time, so every re-run uses a new one, and Convex refuses a cursor once its filter changes: a filter comparing lots with the current time reset lists to the top on each bid or settlement during a closing window. The filter now changes only as a sale opens, passes its end and fully ends.
- Bulk rows must be excluded in the database. `paginate` counts rows that pass the filter, so lots dropped afterwards still use up the page. Measured on a real backend, to load the whole list: 2,500 unstarted lots ahead took 212 page subscriptions and 28 s when all published sales were in the filter, 9 and 1.1 s without them. 5,000 closed, unsettled lots gave no open lot in 90 s (252 subscriptions) when a sale was filtered whole, and all 21 open lots in 2.6 s (17) with the per-lot rule.
- Nothing else writes when a sale starts, and Convex may serve a list it cached before. A cron, "announce sale openings", saves each newly started sale once a minute (`updatedAt`), which re-runs those lists for open pages and new visitors. It is on by default and listed in Admin, Performance ("Refresh lists when sales open"), where it can be switched off; switching all jobs off (`cronJobs:setAllCronJobsEnabled`) stops it too. While it is off, a newly opened sale can stay out of browsing until something else changes the sale or the cached list.
- One page reads at most 1,000 index rows (`maximumRowsRead`), with or without "Active". The count for older builds reads at most 1,001 rows and says "1000+" when that is not all of them.
- The browse page keeps loading by itself until the first screen is full or the list ends.
- `matchesLotFilter` states the filter rules for search results and checks each page; a test keeps it and the database filter in step.
- A numeric cursor (the old offset) on an active list is answered with `InvalidCursor`, which `usePaginatedQuery` turns into a fresh first page.
- `view: "card"` returns only what the browse card shows, without `totalCount`. Calls without it (older builds) get the full row and the count.
- Search keeps offset paging (ADR 0045).

## Consequences

- No lot is out of reach when browsing, and a cursor is a position that lots closing or settling do not move.
- A Convex cursor belongs to its exact filter. With "Active", a list not yet split into pages can restart at page one at the first data change after a sale opens, passes its end or fully ends; an admin edit of an end time also restarts it. Without "Active" ("Closed", "All"), the filter holds the draft sales, so creating or publishing a sale restarts the list.
- A sale shows in browsing up to a minute after it starts (the empty "Active" list says so). A list already split into pages takes it in when the list next starts.
- While a staggered sale is closing, its closed lots still waiting for settlement pass the filter and are dropped. Settlement (50 a minute) keeps up with gaps of 2 seconds or more; with a 1-second gap, or settlement stopped, a screen takes more requests until the sale's last lot closes.
- "Closed" and "All" now apply the max hours filter; before, they ignored it.
- A page can hold fewer lots than asked for, or none, while more follow. With many lots filtered out ahead of the wanted ones, filling a screen takes several requests (measured on a real backend: 8 page subscriptions for "Closed" by make past 2,500 open-sale rows; Convex answered `SplitRequired` with a `splitCursor` and the client split the pages).
- Older builds still cost a second read of up to 1,001 rows for `totalCount`, and may show an empty page with a Load more button.
