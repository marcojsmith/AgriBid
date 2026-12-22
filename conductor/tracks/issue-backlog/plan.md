# Plan: finish the handoff and clear the issue backlog

Models: coordinator Sonnet 5.6, workers Sonnet 5.6, all diff reviews Opus 5.6 (owner, 2026-12-22).
One worker at a time. Each row is one PR unless it says otherwise.

## Tracker

| WP  | Goal                                                                | Issue              | Tier                                   | Depends  | Status | PR                           |
| --- | ------------------------------------------------------------------- | ------------------ | -------------------------------------- | -------- | ------ | ---------------------------- |
| 1   | Recover and ship the rich link preview fix                          | handoff            | crucial (live routing)                 | none     | done   | #489                         |
| 2   | Settlement loop: respect the cron switch, read only due lots        | #425               | crucial (settlement)                   | none     | done   | #490                         |
| 3   | Remove the remaining public data exposure                           | #420               | crucial (other people's data)          | none     | done   | #492                         |
| 4   | Dependency bundle, drop the unused aggregate package                | #308, #484 to #488 | standard                               | 1        | done   | #493                         |
| 5   | Tracker, STATUS and redesign docs tidy-up                           | handoff            | standard                               | 1 to 4   | done   | #494                         |
| 6   | Sell and admin lot gaps: photo angles, clearing specs, video length | #414               | crucial (mutations)                    | none     | done   | #495                         |
| 7   | Proclaimed one-off public holidays                                  | #458               | crucial (settings, deadlines)          | none     | done   | #496                         |
| 8   | Orphan upload sweep made safe (stays off)                           | #395               | crucial (deletes files)                | none     | done   | #497                         |
| 9   | Admin Today gaps: publish readiness, first-time registrations       | handoff            | crucial (schema)                       | none     | done   | #503                         |
| 10  | Structured-data logo that resolves                                  | #265 (part)        | standard                               | none     | done   | #504                         |
| 11  | Account suspension                                                  | #259 item 13       | crucial (auth)                         | 3        | done   | #505                         |
| 12  | Background job health and overdue settlement warning                | #259 item 14       | crucial (schema, cron)                 | 2        | done   | #508                         |
| 13  | Rate-limit gaps on writes                                           | #259 item 6        | crucial (mutations)                    | 11       | done   | #509                         |
| 14  | Server-side checks on lot photo and video uploads                   | #259 item 20       | crucial (uploads)                      | 8        | done   | #512                         |
| 15  | Automated accessibility checks and fixes                            | #259 item 18       | standard                               | none     | done   | #513                         |
| 16  | Clear production lint exceptions                                    | #171               | standard                               | none     | done   | #516                         |
| 17  | Split oversized modules (several PRs, no behaviour change)          | #302               | crucial where money or auth code moves | 2, 7, 12 | done   | #518, #519, #521, #522, #525 |
| 18  | Mobile audit at 375 px, buyer and admin (findings, then clear bugs) | handoff            | standard                               | 1 to 15  | done   | #523                         |
| 19  | Buyer pay-by date skips public holidays                             | owner              | crucial (payment deadlines)            | 7        | done   | #499                         |
| 20  | Remove the unused listing fee setting                               | #413               | standard                               | 19       | done   | #502                         |
| 21  | Expire uploads not attached after 7 days                            | owner              | crucial (deletes files)                | 8, 19    | done   | #500                         |

## Findings behind the work packages

Checked against `origin/main` at `ef64190c` on 2026-12-22. Line numbers may move; workers re-check.

**WP1.** The fix exists but was never committed: 13 staged files in the interrupted worker's worktree, branch `fix/rich-link-preview-esm`, based on `7e2364d1`. Do not reset or remove that worktree until the work is on a pushed branch. Cause: `src/lib/currency.ts` imports `../../convex/lib/money` without `.js`, so both Vercel functions crash under Node ESM. The diff also replaces `rewrites` in `vercel.json` with ordered `routes`, so crawlers at `/` get sale metadata, and adds ADR 0028. The earlier worker reported that a preview deploy returned distinct home, sale and lot metadata and 1200 x 630 JPEGs. It needs `origin/main` merged (version 0.62.8 is already taken), the full gate, review and a fresh preview check that includes deep links in a normal browser, `/sw.js` headers and `/api/*`.

**WP2.** `settleExpiredLotsHandler` (`convex/auctions/internal.ts`, about line 1454) has two faults:

- It reschedules `internal.auctions.settleExpiredLots`, which ignores the cron switch (the issue as filed). `expireConsiderationLots` shows the right pattern: reschedule the gated wrapper in `convex/cronJobs.ts`.
- It takes the first `SETTLEMENT_BATCH_SIZE + 1` lots with status `assigned`, due or not, and sets `hasMore` from that count. With more assigned lots than one batch it re-queues itself with no delay, and never moves past a first batch that is not due. Found by reading the code, not reproduced: write a failing test first. The fix must find due lots by index and make progress on every continuation, including lots with `extendedEndTime`.

**WP3.** No frontend code calls `getSellerActivity`, `getSellerReviews`, `getSellerInfo`, `getSellerListings`, `reportProfile`, `messages.startConversation`, `getMyBids`, `getMyBidsStats` or `getMyBidsCount` according to the redesign plan. Verify each, then delete the unused ones: that removes the exposure without a product decision. Drop `createdBy` and `defaultSellerCommissionPct` from the public event responses in `convex/auctions/queries/events.ts`, keeping admin queries as they are.

**WP4.** `@convex-dev/aggregate` is not imported or registered anywhere, so remove it and close #488. Bundle #484 (setup-node 7), #485 (radix-ui 1.9.0), #486 and #487. Check menus, dialogs, sheets and selects after the Radix bump. #392 (TypeScript 7) stays on hold. #308 can then close; its stale `app/` folder is untracked in the owner's checkout so leave it and tell the owner.

**WP5.** Move merged branches out of "In progress" in `docs/STATUS.md` (it still lists dozens), keep every owed op that has no evidence of having run, mark merged rows in the `improve-screen-mockups` plan, answer the stale open questions, and refresh "Next" from this plan.

**WP6.** The Sell wizard already uploads a cold-start video. Still missing: editing photo angles in the admin lot dialog, clearing a saved optional spec (`saveDraft` ignores `undefined`, so it needs explicit nulls), and enforcing the 30-second limit. Confirm that specs reload when a lot is edited.

**WP7.** Add a bounded, admin-editable list of SAST dates and use it for review deadlines only, as the issue says. `addBusinessDays`, used for the buyer's pay-by date, skips no holidays at all today. Leave that alone; it is an owner decision below.

**WP8.** An `uploads` registry now exists (`convex/schema.ts`) but the sweep does not consult it. Protect registered uploads that are not yet attached, delete in two phases (candidate on one run, delete on a later full scan), and document the daily read volume. The cron stays off.

**WP9.** ADR 0025 records both gaps: `readinessUnchecked` on draft sales, and first-time registrations returning `{ available: false }` until a `registrationClearedAt` is written. Keep reads bounded.

**WP10.** `Layout.tsx` falls back to `/logo.png`, which does not exist in `public/`. Use an existing icon. Uploading a custom share image or logo is held (see decisions).

**WP11.** Nothing in `convex/` or `src/` implements suspension. Defaults, reversible: an admin suspends or restores an account with a reason and an audit entry; a suspended account cannot bid, arm a proxy or submit lots; its standing proxies place no further bids; existing bids, wins, payments and Help access are unchanged; admins cannot suspend themselves. Enforce on the server in the shared guards.

**WP12.** Record the last run and last failure per job, and show admins a warning when an enabled job has stalled or lots are past their close and still unsettled. Bounded reads, no email.

**WP13.** Rate limits already cover bidding, reports, reviews, support and transport. List every public mutation, find the ones without a limit (listing drafts, uploads, profile edits), and reuse the existing pattern with limits generous enough for a dealer with 60 lots.

**WP14.** Documents and ticket photos are checked by content (`convex/lib/documentSniff.ts`). Confirm whether lot photos and videos are, and extend the same check. No automated image moderation (needs a paid provider).

**WP15.** `vitest-axe` is not installed although #304 is closed. Add checks for the main buyer and admin pages and fix what they find.

**WP16.** About a dozen `eslint-disable` lines remain in production code. Refactor them away, or replace them with a scoped config override where the rule cannot apply (`consistent-type-definitions` for `convex/**`).

**WP17.** Largest first, one module per PR, mechanical moves only: `convex/auctions/internal.ts`, `convex/seed.ts`, `convex/admin/settings.ts`, `src/pages/AuctionDetail.tsx`, `src/pages/admin/AdminLots.tsx`.

Doing. The list is one PR each. First (`convex/auctions/internal.ts` into `convex/auctions/settlement/`): branch `refactor/wp17-auctions-internal`. Second (`convex/seed.ts` into `convex/seeding/`): branch `refactor/wp17-seed`. Third (`convex/admin/settings.ts` into `convex/admin/settingsParts/`): branch `refactor/wp17-admin-settings`. Fifth (`src/pages/admin/AdminLots.tsx` into `src/pages/admin/lots/`): branch `refactor/wp17-admin-lots`. Fourth (`src/pages/AuctionDetail.tsx` into `src/pages/auction-detail/`): branch `refactor/wp17-auction-detail`.

**WP18.** Read-only pass over buyer and admin routes at 375 x 812, then 768 and 1440. Fix clear bugs (overflow, small touch targets, broken focus, layout shift). Anything that changes the approved design becomes a mockup for the owner, not a change.

## WP18 findings (2026-12-22)

Checked in a browser at 375 x 812, 768 x 1024 and 1440 x 900, signed out, against live data with writes blocked: `/`, `/auctions`, `/auctions/:id`, `/auction/:id`, `/sellers/:slug`, `/faq`, `/support`, `/terms`, `/privacy`, `/paia`, `/login`, `/sign-up`, not-found and `/design-system`. No page scrolled sideways.

Not checked in a browser (they need sign-in): `/sell`, `/dashboard/*`, `/account*`, `/register/*`, `/notifications`, `/support/tickets*`, every `/admin*` page. Admin got a code-only pass; those fixes have tests but no visual check.

| Route                     | Width    | Problem                                                       | Outcome                                  |
| ------------------------- | -------- | ------------------------------------------------------------- | ---------------------------------------- |
| Home, sale, lot           | all      | Closing a bottom sheet left focus on the page body            | fixed (`BottomSheet`)                    |
| Home, sale, lot           | all      | "Fees & rules" was 20px tall                                  | fixed (tap area only)                    |
| Lot                       | all      | Seller link 23px tall; full-screen button 36px                | fixed (tap area only)                    |
| Lot                       | 1440     | Phone number broke across two lines                           | fixed                                    |
| Home, sales, sale, seller | 375      | Footer and lower sections jumped as data loaded (CLS to 0.76) | fixed (loading placeholders hold height) |
| Help                      | 375      | Same, 0.55; now 0.06                                          | fixed                                    |
| Admin users (KYC)         | touch    | ID "Reveal" button showed only on hover                       | fixed (code pass)                        |
| Admin fees                | 375      | Reorder buttons 24px wide                                     | fixed (code pass)                        |
| Admin moderation          | 375      | Four condition columns did not fit                            | fixed (code pass)                        |
| Sign-in, sign-up          | 375, 768 | Clerk's "Show password" 40x24, footer links 18px tall         | left: third-party widget styling         |
| Sales list                | 768      | Sale title links 24px tall on tablets                         | left: owner design item                  |

## Issues to close without code

- **#286:** `.github/dependabot.yml` already has both the bun and github-actions entries.
- **#413:** settlement and seller payouts already use the commission snapshot, and payouts use the payout-days setting. Verify, then narrow the issue to the listing fee, which is still display-only.
- **#251:** web push has shipped. Narrow the issue to email.
- **#259:** post the status of all 20 items, based on the code, when WP11 to WP15 are merged.

## Owner decisions (do not guess)

1. **Payments and escrow** (#259 items 1 and 2): stay with EFT and manual confirmation, or add a payment provider?
2. **Email** (#251): which provider and sender domain? It needs an account and a key.
3. **AI chatbot** (#129): still wanted? It brings a running model cost, and the written spec includes placing bids by chat.
4. **Listing fee** (#413): charge it? If so, when, and is it refunded on unsold lots?
5. **Disputes** (#259 item 4) and **VAT invoices** (item 10): who decides a dispute, the time limits, and the VAT and numbering details.
6. **Shill-bid detection** (#259 item 5): which patterns should flag a lot, and what happens next?
7. **Legal** (#259 items 7 and 16): Terms, Privacy and PAIA are unpublished and need legal review. Acceptance records and data deletion depend on them.
8. **Admin MFA** (#259 item 15): enforcing it could lock an admin out, so enrol first.
9. **Pay-by date and public holidays:** should a buyer's two business days also skip public holidays?
10. **Icon upload and editor** (#253) and **custom share image** (#265): mockups first, and does an upload replace the generated share cards?
11. **Brand theming** (#269): decided "not now" in September. Close it as not planned?
12. **Uptime monitoring** (#259 item 19): which service?
13. **Signed-in bidding and settlement** still need an owner pass in a browser. They are unverified.
14. **Preview backend:** the Convex deployment used by Vercel previews is paused, so previews have no data. Should it be resumed?

## Owner decisions taken (2026-12-22)

- Payments: stay with EFT and manual confirmation. No payment provider or escrow.
- Email (#251): later. The issue stays open, narrowed to email.
- AI chatbot (#129): left out for now. The issue stays open as deferred, no work.
- Listing fee (#413): there is none. WP20 removes the unused setting; keep the "no listing fee" copy. Do not edit `convex/lib/legalTemplates.ts` there, because `assertPublishable` compares stored pages with it. Leave stored setting rows alone.
- Pay-by date: the two business days skip public holidays, using the WP7 admin list plus the statutory ones (WP19). Applies to new payments only.
- Legal pages: publish as they are, but the stored rows are still the starter template, which the publish check rightly refuses. Not published; the real text is being asked for. Do not weaken the check or write legal text.
- Uploads not attached to anything expire after 7 days (owner, 2026-12-22). WP21 builds it inside the orphan sweep. The sweep cron was switched on the same day (run log), so WP21 applies as soon as it deploys.

## Run log

- 2026-12-22: WP1 to WP5 merged and deployed. Follow-up filed: #491. Read-only check of the live backend: the registration deposit is off, so the older "check the deposit setting" owed op does not block bidding.
- 2026-12-22: WP8 merged. Follow-up filed: #498.
- 2026-12-22: the owner authorised switching on the orphaned-upload sweep (`sweep_orphaned_uploads`). Done, after a full export with file storage. The setting row was added directly, so there is no admin audit entry. Every other cron is unchanged.
- 2026-12-22: WP9 merged. After a full export, `migrations:backfillRegistrationCleared` was run once on the live backend (12 accounts, complete).
- 2026-12-22: WP14 merged. The new upload check was tested on the live backend with a throwaway identity (a photo accepted, a fake video refused); the two unattached test files expire with the sweep.
- 2026-12-22: WP15 merged. The coordinator handed over to a fresh one for WP16 to WP18.
- 2026-12-22: WP17 fourth module (v0.72.1): `src/pages/AuctionDetail.tsx` split into `src/pages/auction-detail/`; markup, copy, queries and effect order unchanged. All five modules now have a PR.

## Follow-ups for the owner (collected from the run)

- Pay-by, upload expiry and upload checks are live but not tried signed in: upload one photo and one video in the Sell wizard.
- Should a cover photo change when another photo is tagged "Front" on a live lot? Should "Drive" get a visible clear control?
- Should a draft sale that fails its checks show "Overdue" after its opening time? Should accounts verified outside buyer registration count as new registrations?
- Should outbid alerts to suspended accounts be suppressed, and should a suspended account still accept a top bid (today it can)?
- Low-contrast theme colours found by the accessibility checks (see docs/STATUS.md follow-ups).
- Older owed operations in docs/STATUS.md have no evidence of having run.
- Sale titles on `/auctions` are 24px tap targets on tablets. Making them 44px changes the list spacing (WP18).
- Sign-in and sign-up use Clerk's small "Show password" button and footer links. Enlarge them through Clerk appearance settings (WP18)?
- The signed-in and admin screens have not had a visual mobile check (WP18).
- 2026-12-22: WP16 opened as #516 (v0.69.1): no `eslint-disable` left in production code. #171 stays open for the unreviewed `as unknown as` casts and the pre-commit hook accepting documented disables.
- 2026-12-22: WP17 first module opened as #518 (v0.69.3): `convex/auctions/internal.ts` split into `convex/auctions/settlement/`, function paths unchanged. Four modules remain, one PR each.
- 2026-12-22: WP17 second module (v0.69.4): `convex/seed.ts` split into `convex/seeding/`; function paths, validators and seeded data checked identical. Three modules remain.
- 2026-12-22: WP17 third module (v0.70.1): `convex/admin/settings.ts` split into `convex/admin/settingsParts/`; function paths, visibility, args and returns validators checked identical. Two modules remain.
- 2026-12-22: WP17 fifth module (v0.70.2): `src/pages/admin/AdminLots.tsx` split into `src/pages/admin/lots/`; markup, copy and queries unchanged. `AuctionDetail.tsx` remains.
- 2026-12-22: WP18 opened as #523 (v0.71.1): public routes audited in a browser at three widths; signed-in and admin routes not checked visually. Fixes and findings are in the WP18 table above.
- 2026-12-23: WP17 finished (#525, v0.72.1, lot page split; no visual check, the dev deployment is paused) and WP18 is merged (#523). All 21 work packages are merged. #302 stays open for its duplicated logic and other large files.
