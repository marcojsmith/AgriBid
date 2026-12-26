# 0052 - Sold lots on seller pages

Date: 2026-12-25 | Status: Accepted

## Context

The owner wants an admin to choose whether seller pages show sold lots (#570).

## Decision

- One site-wide setting, `seller_page_sold_lots`, on when unset. `admin.platformSettings.updateSellerSoldLots` sets it (admins only, audited); `getPlatformSettings` returns it as `sellerPagesShowSoldLots`.
- `sellers.getSellerPage` and `getSellerPageLots` enforce it: off means no sold rows and a sold count of 0, for every viewer including the seller.
- Which sellers have a page does not change. A seller with only sold lots keeps the page, the link to it and the sitemap entry.
- It covers seller pages only. Lot and sale pages still show sold results, so it is not a privacy control and the admin screen does not call it one.

## Consequences

- Lots hidden by reports stay hidden whatever the setting (#581).
- A page can have no lots to list; it says so and links to the auctions.
- The province line may still come from sold lots.
- It is separate from `sold_price_visibility` (ADR 0049), which governs the price history only.
