# Plan: make buying simple for a first-time buyer

Models: workers Sonnet 5.6, diff reviews Opus 5.6 (owner, 2026-12-22). One worker at a time, one PR per row.

| WP  | Goal                                                                                                                 | Tier                               | Depends | Status | PR   |
| --- | -------------------------------------------------------------------------------------------------------------------- | ---------------------------------- | ------- | ------ | ---- |
| 1   | True and plain copy: photos line, invoice line, Help answers, sale/lot wording, contact details on Help, page reload | crucial (FAQ data migration)       | none    | done   | #507 |
| 2   | Search results use the shared lot card; bidding goes through the lot page's full-cost sheet                          | crucial (bidding)                  | 1       | review | #510 |
| 2b  | `getLotById` stops serving lots of draft sales and flag-hidden lots to the public                                    | crucial (public data)              | 2       | todo   |      |
| 3   | Registration: account creation first, "what you'll need", deposit shown up front, approval returns to the lot        | crucial (auth, schema)             | 2       | todo   |      |
| 4   | Outbid shown first, alert prompt after the first bid, real alert status                                              | standard                           | 3       | todo   |      |
| 5   | After winning: wait time, overdue message, help link, admin override of the pay-by date                              | crucial (payment deadline, schema) | 4       | todo   |      |
| 6   | Home page for newcomers: mockups for the owner, then build                                                           | standard                           | 1       | todo   |      |

## Notes

- **WP2b:** `getLotById` checks only the lot status, so anyone with the id can open a lot of a draft sale or one hidden by reports. Apply the `getLotHeadline` rule, and keep access for admins (moderation opens hidden lots), the seller and, for a hidden lot, its winner.
- **WP3:** Clerk's own styles outrank our Tailwind classes in `clerkAppearance` (seen in dev: inputs are 36 px, not the designed 52 px; production not checked). WP1 fixed only the card width.
- **WP5:** today nothing happens when the pay-by date passes, and `claimLotPaid` still accepts a late claim. The override lets an admin set a later date with a reason and an audit entry, and tells the buyer. Do not add an automatic penalty or cancellation.
- **Deposit:** the live setting was recorded as off on 2026-12-22. Before it is switched on, the real bank details must be in Admin, or buyers are asked to pay with no account to pay into.

## Open questions

- How long does payment confirmation usually take? Blocks the wait time in WP5.
