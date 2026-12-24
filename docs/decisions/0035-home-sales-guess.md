# 0035. The server guesses Home's sales and the page checks

- Status: accepted
- Date: 2026-12-24

## Context

Home's lot queries took sale ids, so they could only start once the sales had
arrived. Which sales are live depends on the clock, and a cached Convex query
does not re-run as time passes, so the page has to be the one that decides.

## Decision

- `getHomeShowcase` can be asked without sale ids. It picks the sales by the
  page's rule (`pickHomeSales`) and returns their ids with the lots.
- The page uses that answer only while the ids match its own pick. Once they do
  not, it drops the guess for the rest of the visit, asks with its own ids, and
  keeps showing what it last loaded until that answer arrives.

## Consequences

- The usual visit needs one step instead of two.
- The ranked lot comes with the grid, so the hero needs no separate request and
  is not swapped afterwards. The cost: a change to a sale's top ranked rows
  (refreshed every 5 minutes) now re-reads the open lots, which the separate
  ranking query avoided. A bid re-reads them once instead of twice.
- The rule exists twice. `src/lib/homeSales.showcase.test.ts` holds the copies
  together; a mismatch costs a second request, never a wrong list.
- The guess can miss: more than 12 published sales (the page reads them 12 at a
  time), or a soft close that reorders more than four live sales.
- `getHomeLots`, `getHomeFacets` and `getMostEngagedLotAcrossSales` stay for
  pages loaded before this change.
