# Plan: make buying simple for a first-time buyer

Models: workers Sonnet 5.6, diff reviews Opus 5.6 (owner, 2026-12-22). One worker at a time, one PR per row.

| WP  | Goal                                                                                                                       | Tier                               | Depends | Status | PR   |
| --- | -------------------------------------------------------------------------------------------------------------------------- | ---------------------------------- | ------- | ------ | ---- |
| 1   | True and plain copy: photos line, invoice line, Help answers, sale/lot wording, contact details on Help, page reload       | crucial (FAQ data migration)       | none    | done   | #507 |
| 2   | Search results use the shared lot card; bidding goes through the lot page's full-cost sheet                                | crucial (bidding)                  | 1       | done   | #510 |
| 2b  | `getLotById` stops serving lots of draft sales and flag-hidden lots to the public                                          | crucial (public data)              | 2       | done   | #511 |
| 3   | Registration: account creation first, "what you'll need", deposit shown up front, approval returns to the lot              | crucial (auth, schema)             | 2       | done   | #515 |
| 3b  | Someone registering to sell gets no deposit step, row or reminder; opened from Sell, the status page leads back to selling | standard                           | 3       | done   | #517 |
| 4   | Outbid shown first, alert prompt after the first bid, real alert status                                                    | standard                           | 3       | done   | #520 |
| 5   | After winning: wait time, overdue message, help link, admin override of the pay-by date                                    | crucial (payment deadline, schema) | 4       | done   | #524 |
| 6   | Home page for newcomers: mockups for the owner, then build                                                                 | standard                           | 1       | done   | #527 |

## Notes

- **WP2b:** one rule, `canViewLot` (`convex/lib/lotVisibility.ts`), applies to every read of a lot by id. It also covers the bid, neighbour and watchlist reads, and refuses new watches, reports and views on withheld lots. A lot with a public status and no sale (unsold lots leave their sale) stays public. `placeBid` is unchanged: it refuses draft-sale lots by the sale's status. It never checks `hiddenByFlags`; it refuses hidden lots only because hiding sets `pending_review`.
- **Open (reports):** `flagLot` auto-hides only `approved` lots, which buyers cannot see, so reports never hide a published lot. It also accepts reports on non-public lots. The owner decides how reports on live lots should work; both are fixed together afterwards.
- **Open (error messages):** `reviews.ts`, `admin/fees.ts`, `consideration.ts`, `assertLotOwnership` and `placeBid` answer differently for a missing and an existing lot. This reveals only that an id exists.
- **WP3:** the Clerk rules are now style objects (inputs 52 px, checked in dev at 375, 768 and 1440 px; production not checked). The lot a buyer registers from is `profiles.registrationLotId`; a `?callbackUrl=` still wins. Beyond the brief's deposit step, the same refund wording was corrected in `DepositLines`, the Fees & rules sheet and the deposit page. The header's "Sign in" and "Register to bid" on `/login` and `/sign-up` now pass the return path on. Sellers skipping the deposit was left open here; see WP3b.
- **WP3b:** display and routing only (`forReturnPath` in `src/lib/registrationCopy.ts`), keyed on a `/sell` return path. A deposit marked paid, received or refund-requested is always shown. Without the path the deposit appears, worded as needed to bid. The approval notice cannot know the path, so it says for everyone that selling needs no deposit.
- **WP4:** an open lot always says "Outbid" or "Leading"; an extension is a second line, and outbid rows sort first (closed, unsettled ones last). The alerts row reads the admin switch, this phone and the saved preferences. The prompt after a bid uses the heart prompt's 30-day "Not now". "Subscribed" now means this phone, so a heart tap no longer promises alerts because another device has them. Review fixes: the lot page shows a win only for a sold lot; the Bidding order holds still under a finger, focus or an open sheet; phones show the alerts row on the Bidding tab.
- **WP5:** nothing happens when the pay-by date passes, and `claimLotPaid` still accepts a late claim. An admin can move an `awaiting` payment to a later day (end of that day in South Africa, at most 60 days ahead) with an audited reason; the buyer is told the date, never the reason. No penalty or cancellation. Buyer and admin screens count a payment late from the day after the pay-by day, and buyer copy names the day without a time. WP6 added the wait time (1 business day); the one sentence is `PAYMENT_CONFIRMATION_WAIT_TEXT` in `convex/constants.ts`. No schema field was needed. The same PR fixes the lot page's sideways scroll on phones.
- **WP6:** Home is option 2 ([pages](../../../docs/architecture/ui-design/pages.md#home-page-)). Counts are of open lots: `getPublishedAuctions` returns `openLotCount` from the rows it already reads plus the sale's counter; "+" marks a lower bound, and a sale in overtime claims one lot. "See all lots" is `/?lots=all` (the search results with no query; the search query reads at most 1 000 lots). Category chips come from the four soonest live sales and lead to `/?lots=all&category=…`, for which `getActiveLots` gained `categoryId`. The sale page keeps the category, make and price filters Home had. Home's sticky bar was dropped.
- **Deposit:** the live setting was recorded as off on 2026-12-22. Before it is switched on, the real bank details must be in Admin, or buyers are asked to pay with no account to pay into.

## Open questions

- ~~How long does payment confirmation take?~~ Answered 2026-12-23: within 1 business day, for payments and deposits.
- Outbid pushes that fall between 21:00 and 06:00 are dropped, not sent in the morning. Owner decides.
- While the admin switch for watched-lot alerts is off, no outbid notice is written, not even in the app. Owner decides.

## Follow-up after the first-time buyer review (closed 2026-12-25)

A second review of the buyer journey led to three fixes, all merged:

- Payment notices open the linked lot in Won, and a reported payment shows as being checked (#549).
- Deposits cannot be enabled without usable EFT details (#559). Real bank details still have to be entered in Admin before the deposit is switched on.
- The imported showroom stock reads as an auction, the reserve is explained beside the bid, and empty live sales are left out of the gallery (#568). Not checked in a browser on production.

Left, and tracked elsewhere:

- Automatic settlement is still off by default; switching it on waits for the owner (#529, [platform improvements](../platform-improvements_20261223/plan.md) WP3c).
- The signed-in journey from sign-up to collection is untested. It needs a Clerk development instance and a non-production Convex deployment (#530, platform improvements WP16).
