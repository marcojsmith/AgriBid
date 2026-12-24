# 0042 - Optional bid increment table per sale

Date: 2026-12-24 | Status: Accepted

## Context

Each lot carries one flat `minIncrement`, set from its starting price. A lot that starts low and ends high keeps the small step it started with (#532).

## Decision

- A sale may have an `auctions.incrementTable`: price bands, each a `from` price and an `increment`. There is no default table. Without one, bidding uses the lot's `minIncrement` as before.
- With a table, the band holding the current price decides the minimum next bid and the lot's `minIncrement` is ignored. A price equal to `from` is in that band. The first bid may still equal the opening price.
- A proxy war does not walk the bands step by step. The winner pays one increment above the losing maximum, using the band of that maximum, and never more than their own maximum. A losing maximum the price has already reached sets no floor. A standing maximum that cannot reach the next increment is not raised.
- Valid tables start at R0, have rising `from` prices, whole-rand increments above R0 and at most 20 bands. Increments need not rise with price.
- Admins set it through `createAuction` and `updateAuction` (`null` removes it). It cannot change once the sale is closed, or published with `startTime` reached.
- The table is not copied onto lots. A lot follows the sale it is in now.
- Lot queries send the current price's increment as `minIncrement`, so buyer screens work unchanged. The stored lot value is not touched.

## Consequences

- Buyers are not shown the table, only the next bid.
- The lot page's three quick amounts step by the current band, so near a band edge the second and third are valid bids but not successive band steps.
- Lot queries are no longer a way to read a lot's stored `minIncrement` when its sale has a table. Nothing writes the queried value back.
