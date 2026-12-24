# 0045 - What public lot search matches

Date: 2026-12-24 | Status: Accepted

## Context

Public search matched a lot's title only. Make, model, year, category and description could not be found. Convex search takes one field per index, orders hits by relevance only, and looks at no more than 1,024 of them. A single index over a longer text would reorder the title results people get today, and would find nothing on rows not yet backfilled.

## Decision

- `lots.searchText` holds title, make, model, year, category name and description (`lib/lotSearchText`, capped at 8,000 characters). Nothing private: no address, serial number, rejection reason or seller details. A year of 0 and empty values are left out.
- Every writer of those fields refreshes it; a category rename refreshes its lots in scheduled batches.
- Search is two tiers: title matches first, in the order they had before, then lots that match only on `searchText`, without repeats. Page cursors are offsets into that combined list.
- The second tier is one search per public status (assigned, under consideration, sold, unsold), appended in that order and sharing one allowance of 1,001 rows, so hits are never spent on lots the public may not see. Within a status the order is by relevance.
- The `search_text` index has `status`, `categoryId`, `make` and `auctionId` as filter fields, so Convex's cap on hits applies after them.
- The title indexes stay.

## Consequences

- No result found before is lost or reordered, and the new backend is correct before the backfill: the second tier is just empty.
- A search runs one title search and one text search per status: two under "active", four under "closed", five under "all". The text searches share their allowance, so at most twice the lot rows are read.
- With "closed" or "all", text matches are grouped by status. A lot that is finalised while someone pages moves group, which can shift offsets by one.
- The same words find more lots. Any word can match, so a description that mentions a make appears after the title matches.
- Convex's 1,024-hit cap applies to each of those searches separately. A query with a search term can miss matches beyond it, and results stop at the 1,001 rows each tier reads. Browsing without a term is not affected (ADR 0047).
- `syncLotSearchText` is a call each new writer must remember. `lotSearch:verifySearchText` counts rows that are out of date.
