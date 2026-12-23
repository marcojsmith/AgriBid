# Plan: platform improvements

Spec: [spec.md](./spec.md)

Models (owner, 2026-12-23): coordinator and workers Sonnet 5.6, Opus 5.6 reviews every diff.
One worker at a time. Each row is one PR. Tick the item in its GitHub issue when the PR merges, and close the issue when its list is complete.

## Tracker

| WP  | Goal                                                              | Issue | Tier                                 | Depends | Status  | PR  |
| --- | ----------------------------------------------------------------- | ----- | ------------------------------------ | ------- | ------- | --- |
| 1   | Error report lookup uses its index range                          | #529  | standard                             | none    | todo    |     |
| 2   | Contributing guide, security policy and code of conduct           | #536  | standard                             | none    | todo    |     |
| 3   | Settlement on by default; admins see failed lots and can retry    | #529  | crucial (settlement)                 | #491    | todo    |     |
| 4   | Generated sitemap for public sales, lots and sellers              | #534  | crucial (public data, live routing)  | none    | todo    |     |
| 5   | Search across make, model, year, category and description         | #534  | crucial (schema)                     | none    | todo    |     |
| 6   | Browse and filters stay correct beyond 1,000 lots                 | #534  | crucial (public data)                | 5       | todo    |     |
| 7   | Sold-price history, with the admin visibility setting             | #534  | crucial (public data, settings)      | 4, 5    | todo    |     |
| 8   | Saved searches with alerts                                        | #534  | crucial (schema, notifications)      | 5, 6    | todo    |     |
| 9   | Increment tables                                                  | #532  | crucial (bidding)                    | none    | todo    |     |
| 10  | Staggered closing: backend and every reader of a lot's close time | #532  | crucial (bidding, settlement)        | 3, 9    | todo    |     |
| 11  | Staggered closing: sale builder and buyer screens                 | #532  | crucial (mutations)                  | 10      | todo    |     |
| 12  | Accounting CSV exports and reconciliation check                   | #533  | crucial (money)                      | #501    | todo    |     |
| 13  | Seller statement per payout                                       | #533  | crucial (money, other people's data) | #501    | todo    |     |
| 14  | Tagged releases with upgrade notes                                | #536  | standard                             | 2       | todo    |     |
| 15  | Read API and signed webhooks                                      | #536  | crucial (public surface)             | 3, 12   | todo    |     |
| 16  | Browser test of the full sale, failure paths and load test        | #530  | crucial (test environment)           | owner   | blocked |     |
| 17  | Dispute cases                                                     | #531  | crucial (money, other people's data) | owner   | blocked |     |
| 18  | Shill-bid flags                                                   | #531  | crucial (other people's data)        | owner   | blocked |     |
| 19  | Admin MFA                                                         | #531  | crucial (auth)                       | owner   | blocked |     |
| 20  | Terms acceptance records                                          | #531  | crucial (schema)                     | owner   | blocked |     |
| 21  | Numbered VAT invoices                                             | #533  | crucial (money)                      | owner   | blocked |     |

## Notes for the briefs

Found by reading `c2ce4bcc` on 2026-12-23. Re-check before briefing.

- **WP1.** `submitErrorReportHandler` in `convex/errors.ts` calls `.withIndex("by_fingerprint")` with no range, then filters.
- **WP3.** #491 and #501 belong to another coordinator, on `bugfix/settlement-isolation-and-ledger`; build on what it merges. `settle_expired_auctions` has `defaultEnabled: false` in `convex/cronRegistry.ts`. It is off in production. Check read-only whether a stored setting or only the default keeps it off: if only the default, merging this switches it on live, which needs the owner's go-ahead first.
- **WP4.** `public/sitemap.xml` is static with three pages. `vercel.json` serves files before the app fallback, and its routes are live link-preview routing (ADR 0028).
- **WP5, WP6.** `findLots` in `convex/auctions/queries/browse.ts` searches `title` only and takes `MAX_RESULTS_CAP + 1` rows before filtering. Many imported lots are titled only "Tractor" and have no make, model or year, so search cannot fix those; report how many.
- **WP7.** Admin setting with two modes: everyone, with pages indexable and in the sitemap; or signed-in users only, not indexable and absent from the sitemap. Enforce it on the server. Never show buyer names.
- **WP9.** `getMinIncrement` in `convex/auctions/proxy_bidding.ts` returns one flat amount per lot. With no table set, nothing changes. Cover proxies that cross a band.
- **WP10.** The gap is optional per sale and off by default (owner). Every reader of `extendedEndTime ?? endTime` must agree, including the due-lot index range in `convex/auctions/settlement/settle.ts`. Write an ADR.
- **UI packages.** Show the owner mockups first, one page at a time, mobile first.

## Decisions taken (owner, 2026-12-23)

- #535 is not approved yet; #506 stays a draft.
- Gap between lot closings: optional per sale, off by default.
- Sold prices: an admin chooses between everyone (with SEO) and signed-in users (without SEO).
- #501: recorded when the payout is created, so what sellers are paid does not change.

## Waiting on the owner

- **WP2:** a private contact for security reports, or permission to enable GitHub's private vulnerability reporting.
- **WP16:** a Clerk development instance with test users and a Convex deployment that is not production.
- **WP17:** who decides a dispute, and the time limits.
- **WP18:** which patterns flag a lot, and what happens next.
- **WP19:** every admin enrolled in MFA before it is enforced.
- **WP20:** final legal text.
- **WP21:** VAT number, invoice numbering format and required wording.
- **#536:** which paid services to offer and at what price; where a public demo should run.

## Run log

- 2026-12-23: issues #529 to #536 filed and this track written.
