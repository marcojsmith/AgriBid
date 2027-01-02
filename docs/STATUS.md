# AgriBid - Status

**This is the live source of truth for what is done, in progress, and next.** Read it at the start of every session (human or agent) and update it in the same PR as the work it describes. Full history is in [`CHANGELOG.md`](./CHANGELOG.md), lessons in [`LESSONS.md`](./LESSONS.md), decisions in [`decisions/`](./decisions/), detailed plans in `conductor/tracks/`.

Last updated: 2026-12-29

## How to keep this file useful

- **Starting work:** move the item from _Next_ to _In progress_, add the branch name and one line on scope, and link its track in `conductor/tracks/` if it has one.
- **Finishing work:** move it to _Done_ with the date and PR number. Keep only the last ~10 items here; older ones live in `CHANGELOG.md`.
- **Non-obvious lesson or real choice:** add a line to `LESSONS.md` or an ADR to `decisions/` instead of writing it here.
- **Unanswered product questions** go under _Open questions_, tagged with which item they block. Do not guess silently.
- One line per item; link to a track, issue or PR instead of copying detail.

## In progress

- Reactivating an equipment make (`fix/reactivate-equipment-make`, #671): the server now accepts `isActive` on `updateEquipmentMake`.
- Seed and dev admin rights (`bugfix/seed-admin-promotion`): seeding no longer changes real accounts by e-mail; the public dev promotion is gone, replaced by the internal `setup:makeAdmin`.
- White-label, open-source platform: design approved; WP1 is merged (#660), the Branding and Logo mockups are approved and locked, Region, Categories and Setup mockups await approval, importer removal is in progress, and the public-repository tidy-up is in review ([track](../conductor/tracks/white-label_20261229/plan.md)).

- Automatic releases (`chore/auto-release`, stacked on #654): the `Auto release` workflow compiles, checks and merges releases ([rules](../CONTRIBUTING.md#releases)). Watch its first run.

- Release numbering at merge (`chore/release-numbering-at-merge`): PRs add changelog fragments and draft ADRs; after merging, run the [release step](../CONTRIBUTING.md#releases). Open PRs with a hand-picked version, changelog entry or ADR number must convert them.
- Worker tooling (v0.92.1, `chore/worker-tooling-standing-decisions`): [standing decisions](standing-decisions.md), `bun run worktree:bootstrap` and `bun run test:real-backend`. The Cloud dev deployment is paused, so resume it or use a local throwaway backend.
- Platform improvements: paused after VAT invoices (#653, #659; #533 closed). Demo VAT details are live and test invoices must be cleared before real trading ([track](../conductor/tracks/platform-improvements_20261223/plan.md)).

- Demo retiming pagination (`feat/sale-wide-lot-pagination`, v0.91.39): bounded opaque cursors cover duplicate and unnumbered lots; legacy retime batches stop for investigation. Merge and deployment are blocked on the [queue preflight](runbooks/import-wbt.md#cursor-change-deployment-preflight); automatic deployment settings are unverified. Sale-wide coordination and recovery remain; the operational hold remains ([track](../conductor/tracks/demo-retiming-integrity/plan.md)).
- Efficiency #3 (`perf/efficiency-activation-prereq`, v0.91.38): internal compact state includes the sale opening time from the same transaction; public activation and assignment identity remain blocked ([track](../conductor/tracks/efficiency-10x_20261225/plan.md)).
- Vercel Speed Insights (v0.91.36, #650): real-visitor page speed (Core Web Vitals) is reported to the Vercel dashboard. After deploy, confirm that data arrives; pages are grouped by full path, not by route, until a `route` is passed.

- Efficiency #3 (`feature/compact-live-lot-contract`, v0.91.33): internal compact state exposes the assignment timestamp and tests actual lifecycle mutations; activation remains blocked and existing subscriptions remain unchanged ([track](../conductor/tracks/efficiency-10x_20261225/plan.md)).

- Efficiency #10 (`perf/saved-search-stale-fanout`, v0.91.29): skip search fan-out for added lots that are no longer eligible; candidate indexing and oversized text-search correctness remain ([track](../conductor/tracks/efficiency-10x_20261225/plan.md)).

- Efficiency #9 (`perf/efficiency-10x-slice`, v0.91.28): the bounded stale engagement sweep resumes across refreshes; dirty-score refresh and complete reconciliation remain ([track](../conductor/tracks/efficiency-10x_20261225/plan.md)).

- Demo retiming integrity (`fix/retiming-integrity-slice`, v0.91.27): retain voided demo bids and allow bounded redecorating when only numbered voided demo bids remain and watcher and proxy checks pass, correct stamped assigned real leaders after demo deletion, and hold unstamped non-voided real histories and full watcher scans; sale-wide coordination, legacy jobs and cursor completeness remain ([track](../conductor/tracks/demo-retiming-integrity/plan.md)). The operational hold remains; production settings are unverified.

- Demo retiming integrity (`fix/demo-retiming-integrity`, v0.91.26): protect bidder labels and hold oversized lots during demo cleanup; sale-wide timing and mixed-bid price defects remain ([track](../conductor/tracks/demo-retiming-integrity/plan.md)). Do not infer production setting state from this work.

- Import bid history guard (v0.91.25, `fix/wbt-import-bid-guard`): protect histories in lot upsert only; scheduled retiming remains unsafe for real bidding (see import runbook).

- Efficiency #2 (`perf/browse-projection-lifecycle-1`, v0.91.24): demo retiming batches reconcile the dormant projection; sale-wide import and settlement remain ([track](../conductor/tracks/efficiency-10x_20261225/plan.md)).

- Efficiency #2 (`perf/efficiency-lifecycle-writers`, v0.91.23): imported lot batches reconcile the dormant projection; sale-wide import and settlement remain ([track](../conductor/tracks/efficiency-10x_20261225/plan.md)).

- Efficiency #2 (`perf/browse-projection-sale-lifecycle`, v0.91.22): normal sale publication reconciles the dormant projection after numbering; import, settlement and other writers remain ([track](../conductor/tracks/efficiency-10x_20261225/plan.md)).

- Efficiency #2 (`feat/browse-projection-sale-lifecycle`, v0.91.21): published sale date and gap edits reconcile the dormant projection; import and scheduled settlement remain ([track](../conductor/tracks/efficiency-10x_20261225/plan.md)).

- Efficiency #2 (`perf/browse-projection-lifecycle-sync`, v0.91.20): admin early closure reconciles the dormant projection; sale changes and scheduled settlement remain ([track](../conductor/tracks/efficiency-10x_20261225/plan.md)).

- Efficiency #2 (`perf/browse-projection-lifecycle`, v0.91.19): bid voids synchronize the dormant projection; settlement and other writers remain ([track](../conductor/tracks/efficiency-10x_20261225/plan.md)).

- Efficiency #2 (`feat/browse-projection-lifecycle`, v0.91.18): seller withdrawal reconciles the dormant projection; settlement and other writers remain ([track](../conductor/tracks/efficiency-10x_20261225/plan.md)).

- Efficiency #2 (`perf/browse-projection-sync`, v0.91.17): consideration decisions and expiry reconcile the dormant projection; settlement and other writers remain ([track](../conductor/tracks/efficiency-10x_20261225/plan.md)).

- Load test of the closing minutes (`test/closing-minutes-load`, v0.91.16, #530): `bun run test:load`; p95 under 200 ms held to 25 bidders and 50 watchers, missed from 50 bidders ([figures](../e2e/README.md#load-test-of-the-closing-minutes)). Not in CI.
- Browser tests of the failure paths (`test/e2e-failure-paths`, v0.91.13, #530): unverified, suspended, bid after close and reserve not met ([README](../e2e/README.md)); CI remains.
- Efficiency #2 (`perf/lifecycle-projection-sync`, v0.91.15): flag hide, dismissal restore and seller draft deletion reconcile the dormant projection; other lifecycle paths remain ([track](../conductor/tracks/efficiency-10x_20261225/plan.md)).

- Efficiency #2 (`feat/projection-lifecycle-sync`, v0.91.14): assignment and manual unassignment synchronize the dormant projection; bounded duplicate repair and remaining writers are tracked ([track](../conductor/tracks/efficiency-10x_20261225/plan.md)).
- Browser test of a whole sale (`test/e2e-browser-harness`, v0.91.12, #530 first two items): `bun run test:e2e` on a throwaway local backend ([README](../e2e/README.md), ADR 0061); failure paths follow below.
- Efficiency #2 (`fix/browse-projection-admin-status`, v0.91.9): admin single and bulk status edits synchronize the dormant projection; settlement and other writers remain ([track](../conductor/tracks/efficiency-10x_20261225/plan.md)).
- Efficiency #2 (`feat/sync-browse-projection`, v0.91.8): bid extensions synchronize the dormant projection; other lifecycle writers, safe backfill and the public read switch remain ([track](../conductor/tracks/efficiency-10x_20261225/plan.md)).
- Efficiency #5 (`perf/reduce-bid-lookups`, v0.91.6): reuse transaction-local bid state; review pending ([track](../conductor/tracks/efficiency-10x_20261225/plan.md)).
- Coverage enforced in CI (v0.91.5, `chore/issue-600-coverage-hook`, closes #600): the `Test` job runs with coverage and the pre-commit hook no longer runs the full suite (ADR 0058).
- Faster test, lint and CI runs (v0.91.4, `chore/issue-600-timings`, #600): DOM tests on `vmThreads` (ADR 0057), threaded lint, CI Build runs alongside the other checks.
- Efficiency review #6 (`perf/heart-tap-feedback`, v0.91.3): pending heart feedback and identity-bound toggles implemented; checks passed, review pending; see the [track](../conductor/tracks/efficiency-10x_20261225/plan.md).
- Efficiency review #8 (`perf/scale-watch-state-lookups`, v0.91.2): scoped lookups and legacy query repair are in review; review fixes retain card groups through reordering and closing; see the [track](../conductor/tracks/efficiency-10x_20261225/plan.md).
- [Efficiency review](../conductor/tracks/efficiency-10x_20261225/plan.md): #1 lead media in progress on `perf/lead-photo-critical-path`; further packages follow the track.
- Browse paging from an index (v0.83.0, `feature/perf-p9b-paging`, performance P9 second of two, part of #534): no 1,000-lot limit when browsing, smaller browse rows (ADR 0047). Merged (#578).
- Buyer catalogue clarity (v0.74.1, `bugfix/catalogue-clarity`, #568): use auction wording for imported showroom stock, explain the reserve near the bid, and keep empty live sales out of the gallery while preserving their direct pages. Merged (#568).
- No guest "Register to bid" flash for signed-in users (v0.73.24, `feature/perf-g-guest-cta`, performance G): lot and sale pages hold guest prompts until sign-in resolves (ADR 0039). Merged and deployed (#565).
- Home offers guests "Register to bid" without waiting for sign-in (v0.83.1, `fix/perf-g2-home-banner`, performance G2): a likely signed-in visitor is held, for at most 10 s. Merged (#586).
- Buyer deposit activation guard (v0.73.18, `bugfix/deposit-activation-guard`): require usable EFT details before enabling deposits, offer payment help when details are unavailable, and keep a report route for outstanding references after deposits are switched off. Merged (#559).
- Buyer payment handoff (v0.73.9, `bugfix/buyer-payment-handoff`): payment notices open the linked lot in Won, with clear confirmation and collection states. Merged (#549).
- Track [`platform-improvements`](../conductor/tracks/platform-improvements_20261223/plan.md): reliability, fraud controls, auction formats, money trail, discovery and community (#529 to #534, #536). #535 (fork and run, plan in #506) waits for owner approval.
- Track [`issue-backlog`](../conductor/tracks/issue-backlog/plan.md): WP1 to WP8 and WP19 are merged (#489, #490, #492 to #497, #499). WP21 is merged (#500). WP20 (#502, remove the unused listing fee setting) is merged. WP9 (admin Today gaps, #503) is merged. WP10 (structured-data logo, part of #265, #504) is merged. WP11 (account suspension, #259 item 13, #505) is merged. WP12 (background job health and overdue settlement warning, #259 item 14, #508) is merged. WP13 (rate limits on public writes, #259 item 6, #509) is merged. WP14 (content checks on lot photo, video and banner uploads, #259 item 20, #512) is merged. WP15 (automated accessibility checks and fixes, #259 item 18, #513) is merged. WP16 (clear production lint exceptions, #171, branch `chore/wp16-lint-exceptions`, #516) is merged. WP17 (split oversized modules, #302, one PR per module; first: `convex/auctions/internal.ts`, #518, is merged; second: `convex/seed.ts`, #519, is merged; third: `convex/admin/settings.ts`, #521, is merged; fifth: `src/pages/admin/AdminLots.tsx`, #522, is merged; fourth: `src/pages/AuctionDetail.tsx`, #525, is merged). WP18 (mobile audit, v0.71.1, #523) is merged; signed-in and admin screens still need a visual mobile check.
- Track [`improve-screen-mockups`](../conductor/tracks/improve-screen-mockups/plan.md): the build packages are merged; follow-ups are listed in the plan.
- Track [`performance`](../conductor/tracks/performance_20261223/plan.md): speed improvements, one PR per package; P1 (year-long asset caching, self-hosted fonts, v0.73.3) is merged and deployed (#542); P10 (video on Play, sale search waits for a pause, v0.73.4) is merged and deployed (#543); P8a (small photo versions made at upload, not shown yet, v0.73.5) is merged and deployed (#545); P11 ("Try again" reuses the uploaded file, v0.73.7) is merged (#547); P8b1 (backfill and importer copies, v0.73.10) is merged and deployed (#550), and its [backfill](runbooks/backfill-photo-sizes.md) ran on production (2,152 of 2,152 photos); P8b2 (pages show the copies, v0.73.11, `feat/perf-p8b2-photo-sizes`) is merged (#551); P3 (the lot page stops reading the whole sale, v0.73.12) is merged (#552); P4 (Home asks for its lots with its sales, v0.73.13) is merged and deployed (#554); N4 (sale and lot pages show their title and photos without waiting for settings, and stop jumping, v0.73.14) is merged (#555); P7's first PR (the lot page is sent only the bids it lists, v0.73.15) is merged (#556), with stored bidder numbers to follow; A (the closing bid sheet keeps the accepted amount, v0.73.16) is merged (#557); #553 (every lot of a sale can be reached from the sale page, v0.73.17) is merged (#558) and verified on production; Clerk start-up (B, v0.73.19) is merged and deployed (#560); layout shift (C, v0.73.20) is merged and deployed (#561); P7's second PR (stored bidder numbers, v0.73.23) is merged (#562); G (no guest prompts for signed-in users while sign-in loads, v0.73.24) is merged and deployed (#565); G2 (the same rule on the Home banner, v0.83.1) is merged (#586); P2 (backend tests in Node, v0.84.1, #589) and P6 (admin totals from counters, v0.85.1, #591) close the tracker, with follow-ups in the plan. Runs before the platform-improvements packages; M1 (mobile audit scripts and results, v0.73.8) is merged (#548).
- Held: Dependabot #392 (TypeScript 7) until typescript-eslint supports it.

## Owed ops (unverified)

Production was checked read-only on 2026-12-23, and what was done or not needed was removed (the #421 item is handled separately). Plain `bunx convex deploy` steps are left out: the production Vercel build runs it (`vercel.json`), and the build for #493 succeeded on 2026-12-22. Run `bunx convex run` commands with `'{}'` unless shown; each source PR or runbook has the detail.

- WP21 (VAT invoices): invoicing stays off until an admin enters the VAT number, registered legal name and address in Business info; then run "Issue waiting invoices" in Finance → Invoices for confirmations made meanwhile (due 21 days after each). The live site has demo values, to clear before real use. Whether the business is VAT registered is still unanswered.
- WP15 (read API and webhooks, 0.88.0): after it deploys, make one key (System > API access) and call `/v1/sales`, and add one real endpoint; a delivery answered with `2xx` has only been tested with a stand-in receiver.
- WP14 (0.68.0): try one photo and one video upload in the Sell wizard while signed in (the upload check on the backend was tested on 2026-12-22).
- #385: automatic settlement (`settle_expired_auctions` on `/admin/performance`) is **off**. Resolve and verify the retiming risk before switching it on; settlement is deployment-wide, so all sales need manual closure while it is off. The orphan sweep was switched on 2026-12-22 (owner).
- #421: subject to the [retiming safety hold](runbooks/import-wbt.md#safety-hold), retire the old US demo data in order ([runbook](runbooks/import-wbt.md)): `bun scripts/import-wbt.ts <wbt-data.json>` with `CONVEX_URL` and `CONVEX_ADMIN_KEY` set, then `seed:weeklyReset` once, then `bun scripts/import-wbt.ts x --retire-old-demo`, review, and `--apply`. The runbook records a catalogue check (2026-12-12) but does not say on which deployment.
- #430: the VAPID keys are set and the pair matches. Push reminders are off, and a real send is untested.
- #432: "Watched-lot alerts" are off (owner switches them on in Admin settings).
- #433: enter the real deposit bank details in Admin before the deposit is switched on (with the owner).
- #436: `DOCUMENT_ENCRYPTION_KEY` is set and there are no documents yet, so an upload and the check that a raw `/api/storage/<id>` fetch returns ciphertext are untested.

## Next (prioritised)

1. Owner decisions still open in the [backlog plan](../conductor/tracks/issue-backlog/plan.md) (disputes and VAT invoices, shill-bid detection, legal text, admin MFA and others).

Follow-ups not in the plan's work packages:

- From [`buyer-simplicity`](../conductor/tracks/buyer-simplicity/plan.md) (all packages and the follow-up fixes #549, #559 and #568 are merged; see the plan for what is left): owner answers on overnight outbid alerts, in-app outbid notices while watched-lot alerts are off, and reports on live lots; many imported lots are titled only "Tractor" with no make, model or year.
- Not tested with real accounts: Clerk sign-up, a real push, "Allow more time", and the registration deposit switched on.
- Light theme: `text-warning` on a `bg-warning/10` or `/15` tint is 4.05 to 4.5:1 (lot review flags, several badges), and `text-muted-foreground/50` or `/60` small text is 2.6 to 3.2:1; input and divider borders are about 1.5:1. Palette decision for the owner (found in WP15).
- Two moderate `minimatch` 10.x advisories remain through TypeScript ESLint (noted in #483): [glob amplification](https://github.com/advisories/GHSA-g3hv-75wg-m249), [literal escaping](https://github.com/advisories/GHSA-c859-jr93-m5j4).
- A dedicated support email in Business Info for locked-out users (#454).
- A Help FAQ editor (H2, #454).
- Audit log names for other admins need a backend change (#474).
- Splitting Moderation into Lot reports, Seller reports and Verify buyers (#474).
- Live search in `AdminLots` is not deferred and some listeners are always on (left from #303, closed).
- Per-queue deep links from Admin Today such as `?view=review` are not built (#474).
- The browser test (`e2e/`) runs by hand only; #530 still needs its CI run.
- The closing-minutes load test misses 200 ms from 50 bidders on the test PC (#530): profile what a bid makes each open lot page re-read.

## Owner decisions (2026-12-22)

- Payments stay EFT with manual confirmation; no payment provider or escrow.
- Email (#251) comes later; the issue stays open, narrowed to email.
- The AI chatbot (#129) is deferred.
- There is no listing fee (#413).
- A buyer's pay-by date skips public holidays (WP19), for new payments only.
- Uploads not attached to anything expire after 7 days (WP21). The sweep cron was then switched on.
- Legal pages are not published: the stored rows are still the starter template and the real text has been asked for.
- Payments and deposits are confirmed within 1 business day, and documents checked within 2 (2026-12-23). Buyers are told so.

## Done (last 10)

- 2026-12-29 · Page speed from real visits is reported to Vercel (v0.91.36, #650) and grouped by page type (v0.91.37).
- 2026-12-26 · A relisted lot starts at its starting price with no bids from its earlier sale (v0.91.11, `fix/relisted-lot-reset`, ADR 0060).
- 2026-12-26 · Leader checks read only a relisted lot's current sale, and the earliest equal proxy maximum always wins (v0.91.10, #601, closes #580).
- 2026-12-26 · Dark mode: the Device / Light / Dark switch (v0.89.0, #602) and every screen checked and fixed in dark (v0.91.1, #606), [track](../conductor/tracks/dark-mode/plan.md).
- 2026-12-24 · A link to another page opens at the top (v0.85.2, `bugfix/scroll-to-top-on-navigation`).
- 2026-12-24 · Admin fee and error totals come from counters (v0.85.1, #591, performance P6, ADR 0051); its [backfill](runbooks/backfill-admin-totals.md) is owed.
- 2026-12-24 · Backend tests run in Node instead of jsdom (v0.84.1, #589, performance P2).
- 2026-12-24 · Saved searches with alerts, backend only (v0.85.0, #588); the screens need mockups first.
- 2026-12-24 · Sold-price history by make and model, backend only, signed-in only by default (v0.84.0, #587); the screen needs a mockup first.
- 2026-12-24 · Each new version is tagged and released on GitHub (v0.82.1, #585).
- Older items: see [`CHANGELOG.md`](./CHANGELOG.md).

## Operations

Package manager is bun. Run before opening a PR: `bun run lint`, `bun run test --run path/to/a/test` for what you changed, `bun run type-check`, `bun run build`. CI runs the full suite with coverage. Full command list: `AGENTS.md` (Quick reference).

- Dev server: `bun run dev` (HTTPS, cert in git-ignored `certs/`; regeneration in `AGENTS.md`)
- Convex backend: `bunx convex dev`
- Seed data (local, subject to the [safety hold](runbooks/import-wbt.md#safety-hold)): `seed:runSeed` needs `NODE_ENV=development` and `ALLOW_DEV_SEED=true` on the local deployment, and the mock seller profile (run `seed:weeklyReset` once first only if the [safety hold](runbooks/import-wbt.md#safety-hold) permits). `bunx convex run seed:runSeed '{}'`. Full steps: [README](../README.md#seeding-data).
- Showcase reset (subject to the [safety hold](runbooks/import-wbt.md#safety-hold)): `bunx convex run seed:weeklyReset '{}'`. Import and production steps: [`runbooks/import-wbt.md`](./runbooks/import-wbt.md).
- Deploy: Vercel; build command `bunx convex deploy --cmd 'bun run build'`. Production Convex is **self-hosted** (Docker on the owner's own server; addresses are in the untracked machine notes, see `AGENTS.md`); runbook and rollback in [`architecture/overview.md`](./architecture/overview.md#deployment), decision in ADR 0016. Prod URL: `https://agribid-iota.vercel.app`.
- Showcase bootstrap needs `seed:weeklyReset` once when there are no Clerk sign-ins, subject to the [safety hold](runbooks/import-wbt.md#safety-hold).
- 2026-12-23: 134 showcase lots with no bids were reset to their opening price, and the sold, sales volume and active counters were corrected, directly in the database after a full backup (no audit log entry). All 235 remaining bids are from demo bidders (`mock-*`) on 209 lots; clear them before real bidding and before automatic settlement is switched on.

## Open questions

- Why was Clerk chosen over Better Auth? Not recorded anywhere (see ADR 0001).
- `phoneVerified`, `bankingVerified` and `taxNumberVerified` have no write path yet (OTP, payments or a manual admin process are undecided).
- The one-off type sizes listed in section 2 of [`design-system.md`](architecture/ui-design/design-system.md) are still open (#455).
- Product and policy questions are under "Owner decisions" in the [backlog plan](../conductor/tracks/issue-backlog/plan.md#owner-decisions-do-not-guess).
