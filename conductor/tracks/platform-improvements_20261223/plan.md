# Plan: platform improvements

Spec: [spec.md](./spec.md)

Models (owner, 2026-12-23): coordinator and workers Sonnet 5.6, Opus 5.6 reviews every diff.
At most two workers in total across tracks (see Handoff). Each row is one PR. Tick the item in its GitHub issue when the PR merges, and close the issue when its list is complete.

## Tracker

| WP  | Goal                                                              | Issue | Tier                                 | Depends | Status  | PR               |
| --- | ----------------------------------------------------------------- | ----- | ------------------------------------ | ------- | ------- | ---------------- |
| 1   | Error report lookup uses its index range                          | #529  | standard                             | none    | done    | #563             |
| 2   | Contributing guide, security policy and code of conduct           | #536  | standard                             | none    | done    | #564             |
| 3a  | Record failed lots and add an admin retry (backend)               | #529  | crucial (settlement, schema)         | #491    | done    | #566             |
| 3b  | Admin screen for failed lots (mockup to the owner first)          | #529  | crucial (settlement)                 | 3a      | done    | #582             |
| 3c  | Settlement on by default (ask the owner before merging)           | #529  | crucial (settlement)                 | 3a      | held    |                  |
| 4   | Generated sitemap for public sales, lots and sellers              | #534  | crucial (public data, live routing)  | none    | done    | #569             |
| 5   | Search across make, model, year, category and description         | #534  | crucial (schema)                     | none    | done    | #576             |
| 6   | Browse and filters stay correct beyond 1,000 lots                 | #534  | crucial (public data)                | 5       | done    | #578             |
| 7   | Sold-price history, with the admin visibility setting             | #534  | crucial (public data, settings)      | 4, 5    | done    | #587             |
| 8   | Saved searches with alerts                                        | #534  | crucial (schema, notifications)      | 5, 6    | done    | #588             |
| 9   | Increment tables                                                  | #532  | crucial (bidding)                    | none    | done    | #572             |
| 10  | Staggered closing: backend and every reader of a lot's close time | #532  | crucial (bidding, settlement)        | 3, 9    | done    | #575             |
| 11  | Staggered closing: sale builder and buyer screens                 | #532  | crucial (mutations)                  | 10      | todo    |                  |
| 12  | Accounting CSV exports and reconciliation check                   | #533  | crucial (money)                      | #501    | done    | #577             |
| 13  | Seller statement per payout                                       | #533  | crucial (money, other people's data) | #501    | done    | #584             |
| 14  | Tagged releases with upgrade notes                                | #536  | standard                             | 2       | done    | #585             |
| 15  | Read API and signed webhooks                                      | #536  | crucial (public surface)             | 3, 12   | done    | #595             |
| 16  | Browser test of the full sale, failure paths and load test        | #530  | crucial (test environment)           | owner   | partly  | #621, #622, #623 |
| 17  | Dispute cases                                                     | #531  | crucial (money, other people's data) | owner   | blocked |                  |
| 18  | Shill-bid flags                                                   | #531  | crucial (other people's data)        | owner   | blocked |                  |
| 19  | Admin MFA                                                         | #531  | crucial (auth)                       | owner   | blocked |                  |
| 20  | Terms acceptance records                                          | #531  | crucial (schema)                     | owner   | blocked |                  |
| 21a | Numbered VAT invoices: backend (ADR 0068)                         | #533  | crucial (money, schema)              | owner   | done    | #653             |
| 21b | Numbered VAT invoices: screens (mockups approved)                 | #533  | crucial (money, other people's data) | 21a     | done    | #659             |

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
- WP2: security and conduct reports use GitHub private vulnerability reporting (enabled).
- WP3: merging may switch settlement on in production, on the condition that production is the self-hosted Convex on this machine (it is, checked).
- #536: repository description, topics and good first issues are left for now (owner, 2026-12-24, via status thread 3f34dcdc). Do not apply or ask again. This replaces the earlier approval.
- #535 and #506: also left for now (2026-12-24).

## Waiting on the owner

- **WP16:** a Clerk development instance with test users and a Convex deployment that is not production.
- **WP17:** who decides a dispute, and the time limits.
- **WP18:** which patterns flag a lot, and what happens next.
- **WP19:** every admin enrolled in MFA before it is enforced.
- **WP20:** final legal text.
- **WP21:** the VAT number (and whether the business is VAT registered). Mockups and numbering approved 2026-12-29.
- **#536:** which paid services to offer and at what price; where a public demo should run.

## Run log

- 2026-12-23: issues #529 to #536 filed and this track written.
- 2026-12-23: #538 merged; #537 merged (#491, #501 ticked). Owner put the performance track first, after #498/#514. WP5 and WP6 are done there as P9, in one brief built by that coordinator; this track ticks #534 when it merges.
- 2026-12-24 (status thread 3f34dcdc relaying the owner): keep the demo lots and bids ("It is nice to be able to test the site with the demo lots"); do not clear them in WP3. `docs/STATUS.md` on main wants demo bids cleared before automatic settlement is on, and the owner has not said how to resolve that. **WP3 gate:** build it, but before merging anything that switches settlement on in production, ask the owner, showing what settlement would do to the demo lots (winners, fees, payment deadlines, notices). The earlier switch-on approval no longer covers this on its own. Sales close 2027-03-28.
- 2026-12-24: owner approved starting WP1 now in the second worker slot (status thread, confirmed in its log). WP1 only; then back to the slot order, two workers at most. Worker: mcp:launch:ccd5de5624886e4f3b7c2d3d0d165ebf19dd9fa649462546526cdc28baa27afd.
- 2026-12-24: WP1 merged (#563, v0.73.22), ticked in #529.
- 2026-12-24 13:44 (owner, status thread, confirmed in its log): two Claude workers at once while Codex is paused; continue to the next WP on merge if fewer than two workers are running. When the Sol catalogue worker resumes it counts as one. WP2 started.
- 2026-12-24: WP2 merged (#564), ticked in #536.
- 2026-12-24 14:08: WP3 split into 3a, 3b, 3c so the owner gate covers only the default flip. WP3a started.
- 2026-12-24: agreed with the performance coordinator (mcp:launch:03cd309b7a0c243d669cbb0ebd8020b719620aae2808a932368b58702fe5c55e) to send one line when WP3a's worker finishes, before launching another, so the slot alternates.
- 2026-12-24 14:40: catalogue worker done; perf P5 has one slot, this track the other. WP3b mockup worker started (mockup only).
- 2026-12-24: WP3a merged (#566, v0.74.0). The #529 item stays unticked until the admin screen (3b) ships.
- 2026-12-24: WP3b mockups ready (conductor/opencode_tasks/mockups/wp3b/) and shown to the owner; build waits for approval.
- 2026-12-24 15:16: Codex paused until 19:12 (status thread); WP4 started alongside perf P5.
- 2026-12-24: WP4 merged (#569, v0.75.0); live /sitemap.xml lists 8 sales, 597 lots, 1 seller. Follow-ups #570, #571.
- 2026-12-24 15:43: WP9 backend started (no default bands; editor UI is a later PR after mockups).
- 2026-12-24: WP9 backend merged (#572, v0.76.0). The increment-table item in #532 stays unticked until an editor ships (mockup first). Proxy fault filed as #574, with the owner.
- 2026-12-24 16:19: WP10 started (status-thread two-worker rule; perf P5 has the other slot).
- 2026-12-24: WP10 reviewed (#575), nothing blocking. Carry into WP11: closed staggered sales show the last lot's scheduled close, not the real closing time (store `closedAt`); `Home.tsx` counts removed lot numbers in the last close; cap the `listStaggeredSalesPastEnd` read (`convex/lib/lotClose.ts`); mixed ranking keys for live sales (`homeLots.ts`, `engagement.ts`); `AdminAuctionDetail.tsx` hides Remove once lot 1 closes; staggered wording needs mockups.
- 2026-12-24: WP10 merged (#575, v0.77.0).
- 2026-12-24 16:53: WP12 backend started. WP11 (staggered closing screens) waits for a mockup and for the owner to clear the WP3b mockup.
- 2026-12-24 16:56 owner answers (status thread 3f34dcdc, confirmed in its log). Next in order when a slot frees: (1) #574: automatic bids go up to the bidder's maximum, earlier bid wins a tie, manual bids still need a full step. (2) #570: hide report-hidden sold lots on seller pages ("Yes hide it"). (3) WP3b build, mockup approved with the five suggested changes (show "See failed lots" only when the list has lots; list above the jobs card; no Attempts; hide the section when nothing fails; "Settlement is off, so nothing retries these." when the job is off). (4) #570 admin option to show or hide sold lots on seller pages: scope not spelled out; show a mockup first stating the reading (site-wide setting, report-hidden lots stay hidden either way) and the default.
- 2026-12-24: WP5 done by perf P9 (#576, v0.78.0, backfill run on production by that track); ticked in #534. WP6 (P9b) running there.
- 2026-12-24 17:27: #574 fix started (with perf P9b in the other slot). WP12 reviewed and set to merge (#577).
- 2026-12-24: WP12 backend merged (#577, v0.79.0). The export and reconciliation items in #533 stay unticked until an admin screen exists (WP12b, mockup first).
- 2026-12-24: #574 merged (#579, v0.79.1). One tie case left (raised maximum keeps its old place, ADR 0026), told to the owner. #580 filed. The app does not let bidders set a maximum, so this was API-only.
- 2026-12-24 17:51: #570 hiding fix started. Coordinator at about 460 items: hand off to a fresh coordinator after #570 and WP3b.
- 2026-12-24 18:05: #581 (#570 hiding) reviewed and set to merge; WP3b build started.
- 2026-12-24: #581 merged (#570 hiding done and deployed). #570 stays open for the admin show/hide option (mockup first).
- 2026-12-24: WP3b merged (#582) and ticked in #529. Coordinator handed over.
- 2026-12-24: WP13 backend built (`sellerStatements.getMyPayoutStatement`, ADR 0048, v0.82.0), in review. The #533 item stays unticked until a statement screen exists (mockup first).
- 2026-12-24: WP13 merged (#584).
- 2026-12-24: WP14 built (release workflow on push to `main`, upgrade-notes convention, v0.82.1), in review. No history backfill. The #536 item stays unticked until the first release is published.
- 2026-12-24: WP6 (#578, performance track) and WP14 (#585, v0.82.1) merged. WP7 backend built (`convex/soldPrices.ts`, ADR 0049, v0.84.0), in review. The #534 item stays unticked until a history screen exists (mockup first).
- 2026-12-24: WP7 merged (#587, v0.84.0). WP8 backend built (`convex/savedSearches.ts`, `convex/savedSearchAlerts.ts`, ADR 0050, v0.85.0), in review. The #534 item stays unticked until the screens exist (mockup first).
- 2026-12-24: WP8 merged (#588, v0.85.0), deployed and released. The #570 show/hide mockup was shown to the owner; approval pending. WP15 design question put to the owner.
- 2026-12-29: owner approved the VAT invoice mockups. Defaults recommended alongside them: invoicing off until a VAT number is entered; series INV-000001 plus CN-000001; no back-issue; hold when the seller has no address; issue at buyer payment confirmation; browser print. Whether the business is VAT registered is still unanswered; the production VAT setting is unchanged.
- 2026-12-29: "no back-issue" means payments confirmed before WP21a shipped are never invoiced, while later ones held for missing details can be issued (mockup 10).
- 2026-12-29: WP21a built. Coordinator: invoice details are separate encrypted profile fields (ADR 0068). Deviation: when a deposit covers a lot inside a sale mutation, the invoices are scheduled rather than issued inside it (settlement read limit).
- 2026-12-29: WP21b built. Coordinator approved: a "Change your invoice details" link on the recipient's own document; credit note and corrected invoice as bottom sheets; the Business info tax invoice fields moved into one section; hold reasons shown on waiting rows. Screens and A4 print were checked in Chrome from fixtures; the signed-in app and a real print dialog are unchecked.
- 2026-12-29: VAT invoices shipped (#653 backend, #659 screens); #533 closed. Demo VAT details are on the live site at the owner's request: replace them and clear test invoices before real trading. The product manager thread (weekly review) now assigns worker slots and takes this track's questions. Track paused until it sends the next item.
- 2026-12-29 (product manager): screens wait behind auction-page speed and the generic repo; then staggered closing mockup, increment editor, saved searches, sold prices. #570 is done (#593). #536 parked. #648 held for the speed work; #649 closed. Browser tests in CI: later, with a separate Clerk development instance and no secret access for outside pull requests. Release worker's next small PR: print the Claude step's error text, a notes-only test, pin `claude-code-action` to a commit, #655 if small.

## Before real trading

- [ ] Move sign-in to a Clerk production instance (facts below).
- [ ] Real VAT number, legal name and address in Business info, or VAT rate 0 if not registered; accountant checks the invoice wording.
- [ ] Clear test invoices and waiting rows, and restart invoice and credit note numbering (ask the owner first).
- [ ] Real bank details for deposits and payments.
- [ ] Turn automatic settlement on (WP3c, ask the owner first).
- [ ] Deal with the demo lots, bids, sales and accounts.
- [ ] Legal text checked (the owner accepted it on 2026-12-26).

### Clerk production instance (researched 2026-12-29, nothing changed)

- **Domain:** Clerk says you need a domain you own and must add DNS records to it ([deployment](https://clerk.com/docs/guides/development/deployment/production)). Our reading: `agribid-iota.vercel.app` cannot be used, and a free DuckDNS name is unlikely to work (no CNAME records). A domain is a yearly cost.
- **Existing accounts:** a production instance starts empty. A migration creates **new** user ids and keeps the old one as `external_id` ([Clerk to Clerk](https://clerk.com/docs/guides/development/migrating/clerk-to-clerk)). The app keys its records on the sign-in id (`identity.subject`, `resolveUserId` in `convex/lib/auth.ts`), so without a code change or a data remap, people lose their bids, lots, payments, invoices and admin role. Clerk's session-token claim suggestion alone does not change `subject`. Passwords survive only with a Dashboard CSV export; social sign-in links, backup codes, sessions and profile images are not moved.
- **Development user limit:** 100 users ([environments](https://clerk.com/docs/guides/development/managing-environments)). No limit in production.
- **Cost:** the free plan covers 50,000 monthly retained users with a custom domain, keeps Clerk branding, fixes sessions at 7 days and has no MFA ([pricing](https://clerk.com/pricing)).
- **Also needed:** our own Google OAuth credentials, new keys in Vercel, the new issuer domain in Convex, and tests staying on the development instance.
- **Easiest moment:** before there are real users, when demo data can simply be cleared instead of remapped.

## Recommended rules, not yet approved by the owner

- **Disputes (WP17):** buyer or seller opens, an admin decides. Open until 3 business days after collection, at most 14 days after payment is confirmed; 2 days to reply, 5 to decide; payout held meanwhile.
- **Shill-bid flags (WP18):** flag only. Shared phone, ID, company or address with the seller; 3 or more lots of one seller without ever winning; most bids on one seller's lots; an unpaid win followed by a relist.

## Handoff

Standing for the next coordinator:

- **Workers:** Sonnet 5.6, Opus 5.6 reviews every diff. At most two workers running across all tracks while Codex is paused (owner, 2026-12-24); count them before each launch. The performance coordinator (mcp:launch:03cd309b7a0c243d669cbb0ebd8020b719620aae2808a932368b58702fe5c55e) has one slot.
- **Merging:** `merge-when-ready.sh <pr> --checks "Lint,Type check,Test,Build" --admin`. A merge deploys to the live site; a new version is also published as a GitHub release.
- **Owner gates:** settlement on in production (3c); mockups before new screens; any other production write.
- **With the owner:** (1) VAT invoice mockups (`conductor/opencode_tasks/mockups/vat-invoices/` of worktree `t3-46cdfed7-*`): approval, and is the business VAT registered (the app charges VAT on fees without a VAT number; changing the setting needs the owner's OK). (2) Dispute rules proposed: buyer or seller opens, admin decides; open until 3 business days after collection, at most 14 days after payment confirmed; 2 days to reply, 5 to decide; payout held. (3) Shill flags proposed: shared phone, ID, company or address with the seller; 3+ lots of one seller, never winning; most bids on a seller's lots; unpaid win then relist. Flag only. (4) Admin MFA: build it? Needs Clerk MFA on, admin enrolled, a token claim. (5) Running the browser tests in CI needs the Clerk secret key as a GitHub secret.
- **Owner may change (defaults picked by the coordinator):** sold-price history is signed-in only and leaves out demo sales (ADR 0049); saved-search alerts are in-app only, one per search per sale, 20 searches per user (ADR 0050).
- **Screens still to mock up:** staggered closing (WP11, see its carry-over notes above), increment table editor, sold-price history, saved searches.
- **Not yet tried:** `sale.published` end to end and a `2xx` webhook delivery to a real receiver; a failed accounting download, or a second download in one visit, in a real browser.
  The seller statement in a real print dialog, Safari or Firefox.
- **Known nits:** a malformed statement URL shows the route error card (as Sale details does); a cancelled or given-up webhook delivery can show a slightly wrong time.
- **Follow-up issues, unscheduled:** #567, #571, #580.
