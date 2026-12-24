# 0044 - A staggered lot's close is derived from its lot number

Date: 2026-12-24 | Status: Accepted

## Context

All lots of a sale closed at the sale's end time. The owner wants an optional gap per sale, off by default, so that lots close one by one in lot-number order (#532). Settlement must still read only due lots by index (ADR 0033).

## Decision

- A sale may have `auctions.lotCloseGapSeconds`: a whole number of seconds from 1 to 600. There is no default.
- A lot's scheduled close is `endTime + (lotNumber - 1) * gap`. Its close is `extendedEndTime` when a soft close set one, else the scheduled close. `convex/lib/lotClose.ts` is the only place that works this out.
- Nothing is stored on the lot. A changed end time or gap, a relist or a reassignment can leave nothing stale, and nothing needs a backfill.
- "Position" is the lot number, not a count of the lots present. A number missing from a published sale leaves its slot empty, so removing a lot never moves another lot's advertised close. A draft is renumbered from 1 at publish. A lot with no number closes at the sale's end time, as before.
- A soft close extends only the lot that was bid on, also past later lots' closes.
- Admins set the gap through `createAuction` and `updateAuction` (`null` removes it) and read it back from the admin sale queries. It cannot change once the sale is closed, or published with `startTime` reached.
- Lot queries send each lot's scheduled close as `auctionEndTime`, so buyer screens need no change. A sale's `endTime` stays the first lot's close; its `effectiveEndTime` is the last open lot's. The public sale list also sends `lastLotCloseTime` for a staggered sale.
- Settlement reads a staggered sale's due lots in two index ranges: extended lots by `extendedEndTime`, the others by `lotNumber` up to the number now closed (`by_status_and_auctionId_and_extendedEndTime_and_lotNumber`). A sale without a gap is read as before.
- The rules that use the sale's end time are unchanged: lots cannot be added to a published sale, and its dates cannot change, once that time has passed.

## Consequences

- The last lot closes `(highest lot number - 1) * gap` after the sale's end time. Lot numbers that are sparse or start high, possible only in imported sales, push closes later than the lot count suggests.
- Reads that look for staggered sales past their end time go back 7 days (`STAGGER_LOOKBACK_MS`): over 1 000 lot numbers at the longest gap. Past that a lot still closes and settles, but its sale drops out of the live ranking and it gets no closing-soon alert.
- A published sale with more than 100 assigned lots cannot change its gap, as it cannot change its dates.
- Not yet worded for staggered sales: "Closes <date>" on an upcoming sale page and the date on a closed one show the first lot's close, and the admin sale page says the window has ended once the first lot has closed. The sale builder (WP11) covers these.
