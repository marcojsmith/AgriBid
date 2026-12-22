# Plan: make buying simple for a first-time buyer

Models: workers Sonnet 5.6, diff reviews Opus 5.6 (owner, 2026-12-22). One worker at a time, one PR per row.

| WP  | Goal                                                                                                                 | Tier                               | Depends | Status | PR   |
| --- | -------------------------------------------------------------------------------------------------------------------- | ---------------------------------- | ------- | ------ | ---- |
| 1   | True and plain copy: photos line, invoice line, Help answers, sale/lot wording, contact details on Help, page reload | crucial (FAQ data migration)       | none    | done   | #507 |
| 2   | Search results use the shared lot card; bidding goes through the lot page's full-cost sheet                          | crucial (bidding)                  | 1       | done   | #510 |
| 2b  | `getLotById` stops serving lots of draft sales and flag-hidden lots to the public                                    | crucial (public data)              | 2       | review | #511 |
| 3   | Registration: account creation first, "what you'll need", deposit shown up front, approval returns to the lot        | crucial (auth, schema)             | 2       | todo   |      |
| 4   | Outbid shown first, alert prompt after the first bid, real alert status                                              | standard                           | 3       | todo   |      |
| 5   | After winning: wait time, overdue message, help link, admin override of the pay-by date                              | crucial (payment deadline, schema) | 4       | todo   |      |
| 6   | Home page for newcomers: mockups for the owner, then build                                                           | standard                           | 1       | todo   |      |

## Notes

- **WP2b:** one rule, `canViewLot` (`convex/lib/lotVisibility.ts`), applies to every read of a lot by id. It also covers the bid, neighbour and watchlist reads, and refuses new watches, reports and views on withheld lots. A lot with a public status and no sale (unsold lots leave their sale) stays public. `placeBid` is unchanged: it refuses draft-sale lots by the sale's status. It never checks `hiddenByFlags`; it refuses hidden lots only because hiding sets `pending_review`.
- **Open (reports):** `flagLot` auto-hides only `approved` lots, which buyers cannot see, so reports never hide a published lot. It also accepts reports on non-public lots. The owner decides how reports on live lots should work; both are fixed together afterwards.
- **Open (error messages):** `reviews.ts`, `admin/fees.ts`, `consideration.ts`, `assertLotOwnership` and `placeBid` answer differently for a missing and an existing lot. This reveals only that an id exists.
- **WP3:** Clerk's own styles outrank our Tailwind classes in `clerkAppearance` (seen in dev: inputs are 36 px, not the designed 52 px; production not checked). WP1 fixed only the card width.
- **WP5:** today nothing happens when the pay-by date passes, and `claimLotPaid` still accepts a late claim. The override lets an admin set a later date with a reason and an audit entry, and tells the buyer. Do not add an automatic penalty or cancellation.
- **Deposit:** the live setting was recorded as off on 2026-12-22. Before it is switched on, the real bank details must be in Admin, or buyers are asked to pay with no account to pay into.

## Open questions

- How long does payment confirmation usually take? Blocks the wait time in WP5.
