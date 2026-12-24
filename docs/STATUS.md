# AgriBid - Status

**This is the live source of truth for what is done, in progress, and next.** Read it at the start of every session (human or agent) and update it in the same PR as the work it describes. Full history is in [`CHANGELOG.md`](./CHANGELOG.md), lessons in [`LESSONS.md`](./LESSONS.md), decisions in [`decisions/`](./decisions/), detailed plans in `conductor/tracks/`.

Last updated: 2026-12-24

## How to keep this file useful

- **Starting work:** move the item from _Next_ to _In progress_, add the branch name and one line on scope, and link its track in `conductor/tracks/` if it has one.
- **Finishing work:** move it to _Done_ with the date and PR number. Keep only the last ~10 items here; older ones live in `CHANGELOG.md`.
- **Non-obvious lesson or real choice:** add a line to `LESSONS.md` or an ADR to `decisions/` instead of writing it here.
- **Unanswered product questions** go under _Open questions_, tagged with which item they block. Do not guess silently.
- One line per item; link to a track, issue or PR instead of copying detail.

## In progress

- Failed lots admin screen (v0.80.0, `feature/failed-lots-screen`, part of #529): list and retry on Admin > Performance, link from Today; in review.
- Hidden sold lots on the public seller page (v0.79.2, `bugfix/hidden-sold-lots-seller-page`, part of #570): left out of the page, counts, seller links and sitemap; the admin option follows later; in review.
- Proxy maximum can lose to a lower bid (v0.79.1, `bugfix/proxy-max-short-of-step`, #574): the maximum is bid in full and ties go to the earlier bidder (ADR 0042 amendment); in review.
- Accounting CSV exports and reconciliation check (v0.79.0, `feature/accounting-exports`, part of #533): backend only (ADR 0046), the screen needs mockups first; in review.
- Search beyond the title (v0.78.0, `feature/perf-p9a-search-text`, performance P9 first of two, part of #534): make, model, year, category and description match, after the title matches (ADR 0045); in review. After merge, run the [backfill](runbooks/backfill-search-text.md). Paging and filtering (second PR) follows.
- Staggered lot closing (v0.77.0, `feature/staggered-closing`, part of #532): backend only (ADR 0044), off by default; the sale builder needs mockups first; in review.
- Per-sale bid increment tables (v0.76.0, `feature/increment-tables`, part of #532): backend only (ADR 0042), the editor needs mockups first; in review.
- Generated sitemap (v0.75.0, `feature/generated-sitemap`, part of #534): `/sitemap.xml` lists public sales, lots and seller pages (ADR 0041); in review.
- Buyer catalogue clarity (v0.74.1, `bugfix/catalogue-clarity`, #568): use auction wording for imported showroom stock, explain the reserve near the bid, and keep empty live sales out of the gallery while preserving their direct pages.
- Failed settlement records and retry (v0.74.0, `feature/settlement-failures-backend`, part of #529): backend only; the screen is the v0.80.0 item above.
- No guest "Register to bid" flash for signed-in users (v0.73.24, `feature/perf-g-guest-cta`, performance G): lot and sale pages hold guest prompts until sign-in resolves (ADR 0039). Merged and deployed (#565).
- Community files (`docs/community-files`, part of #536): contributing guide, security policy and code of conduct; in review.
- Error report lookup (v0.73.22, `bugfix/error-report-index-range`, part of #529): the duplicate check uses its index range; in review.
- Buyer deposit activation guard (v0.73.18, `bugfix/deposit-activation-guard`): require usable EFT details before enabling deposits, offer payment help when details are unavailable, and keep a report route for outstanding references after deposits are switched off.
- Buyer payment handoff (v0.73.9, `bugfix/buyer-payment-handoff`): payment notices open the linked lot in Won, with clear confirmation and collection states. Merged (#549).
- Track [`platform-improvements`](../conductor/tracks/platform-improvements_20261223/plan.md): reliability, fraud controls, auction formats, money trail, discovery and community (#529 to #534, #536). #535 (fork and run, plan in #506) waits for owner approval.
- Track [`issue-backlog`](../conductor/tracks/issue-backlog/plan.md): WP1 to WP8 and WP19 are merged (#489, #490, #492 to #497, #499). WP21 is merged (#500). WP20 (#502, remove the unused listing fee setting) is merged. WP9 (admin Today gaps, #503) is merged. WP10 (structured-data logo, part of #265, #504) is merged. WP11 (account suspension, #259 item 13, #505) is merged. WP12 (background job health and overdue settlement warning, #259 item 14, #508) is merged. WP13 (rate limits on public writes, #259 item 6, #509) is merged. WP14 (content checks on lot photo, video and banner uploads, #259 item 20, #512) is merged. WP15 (automated accessibility checks and fixes, #259 item 18, #513) is merged. WP16 (clear production lint exceptions, #171, branch `chore/wp16-lint-exceptions`, #516) is merged. WP17 (split oversized modules, #302, one PR per module; first: `convex/auctions/internal.ts`, #518, is merged; second: `convex/seed.ts`, #519, is merged; third: `convex/admin/settings.ts`, #521, is merged; fifth: `src/pages/admin/AdminLots.tsx`, #522, is merged; fourth: `src/pages/AuctionDetail.tsx`, #525, is merged). WP18 (mobile audit, v0.71.1, #523) is merged; signed-in and admin screens still need a visual mobile check.
- Track [`improve-screen-mockups`](../conductor/tracks/improve-screen-mockups/plan.md): the build packages are merged; follow-ups are listed in the plan.
- Track [`performance`](../conductor/tracks/performance_20261223/plan.md): speed improvements, one PR per package; P1 (year-long asset caching, self-hosted fonts, v0.73.3) is merged and deployed (#542); P10 (video on Play, sale search waits for a pause, v0.73.4) is merged and deployed (#543); P8a (small photo versions made at upload, not shown yet, v0.73.5) is merged and deployed (#545); P11 ("Try again" reuses the uploaded file, v0.73.7) is merged (#547); P8b1 (backfill and importer copies, v0.73.10) is merged and deployed (#550), and its [backfill](runbooks/backfill-photo-sizes.md) ran on production (2,152 of 2,152 photos); P8b2 (pages show the copies, v0.73.11, `feat/perf-p8b2-photo-sizes`) is merged (#551); P3 (the lot page stops reading the whole sale, v0.73.12) is merged (#552); P4 (Home asks for its lots with its sales, v0.73.13) is merged and deployed (#554); N4 (sale and lot pages show their title and photos without waiting for settings, and stop jumping, v0.73.14) is merged (#555); P7's first PR (the lot page is sent only the bids it lists, v0.73.15) is merged (#556), with stored bidder numbers to follow; A (the closing bid sheet keeps the accepted amount, v0.73.16) is merged (#557); #553 (every lot of a sale can be reached from the sale page, v0.73.17) is merged (#558) and verified on production; Clerk start-up (B, v0.73.19) is merged and deployed (#560); layout shift (C, v0.73.20) is merged and deployed (#561); P7's second PR (stored bidder numbers, v0.73.23) is merged (#562); G (no guest prompts for signed-in users while sign-in loads, v0.73.24) is in review. Runs before the platform-improvements packages; M1 (mobile audit scripts and results, v0.73.8) is merged (#548).
- Held: Dependabot #392 (TypeScript 7) until typescript-eslint supports it.

## Owed ops (unverified)

Production was checked read-only on 2026-12-23, and what was done or not needed was removed (the #421 item is handled separately). Plain `bunx convex deploy` steps are left out: the production Vercel build runs it (`vercel.json`), and the build for #493 succeeded on 2026-12-22. Run `bunx convex run` commands with `'{}'` unless shown; each source PR or runbook has the detail.

- WP14 (0.68.0): try one photo and one video upload in the Sell wizard while signed in (the upload check on the backend was tested on 2026-12-22).
- #385: automatic settlement (`settle_expired_auctions` on `/admin/performance`) is **off**. Switch it on before 28 March 2027, when all eight sales close. The orphan sweep was switched on 2026-12-22 (owner).
- #421: retire the old US demo data in order ([runbook](runbooks/import-wbt.md)): `bun scripts/import-wbt.ts <wbt-data.json>` with `CONVEX_URL` and `CONVEX_ADMIN_KEY` set, then `seed:weeklyReset` once, then `bun scripts/import-wbt.ts x --retire-old-demo`, review, and `--apply`. The runbook records a catalogue check (2026-12-12) but does not say on which deployment.
- #430: the VAPID keys are set and the pair matches. Push reminders are off, and a real send is untested.
- #432: "Watched-lot alerts" are off (owner switches them on in Admin settings).
- #433: enter the real deposit bank details in Admin before the deposit is switched on (with the owner).
- #436: `DOCUMENT_ENCRYPTION_KEY` is set and there are no documents yet, so an upload and the check that a raw `/api/storage/<id>` fetch returns ciphertext are untested.

## Next (prioritised)

1. Owner decisions still open in the [backlog plan](../conductor/tracks/issue-backlog/plan.md) (disputes and VAT invoices, shill-bid detection, legal text, admin MFA and others).

Follow-ups not in the plan's work packages:

- From [`buyer-simplicity`](../conductor/tracks/buyer-simplicity/plan.md) (all packages live): owner answers on overnight outbid alerts, in-app outbid notices while watched-lot alerts are off, and reports on live lots; many imported lots are titled only "Tractor" with no make, model or year.
- Not tested with real accounts: sign-up to approval, a real push, a won lot's payment screens, "Allow more time", and the registration deposit switched on.
- Light theme: `text-warning` on a `bg-warning/10` or `/15` tint is 4.05 to 4.5:1 (lot review flags, several badges), and `text-muted-foreground/50` or `/60` small text is 2.6 to 3.2:1; input and divider borders are about 1.5:1. Palette decision for the owner (found in WP15).
- Two moderate `minimatch` 10.x advisories remain through TypeScript ESLint (noted in #483): [glob amplification](https://github.com/advisories/GHSA-g3hv-75wg-m249), [literal escaping](https://github.com/advisories/GHSA-c859-jr93-m5j4).
- A dedicated support email in Business Info for locked-out users (#454).
- A Help FAQ editor (H2, #454).
- Audit log names for other admins need a backend change (#474).
- Splitting Moderation into Lot reports, Seller reports and Verify buyers (#474).
- Live search in `AdminLots` is not deferred and some listeners are always on (left from #303, closed).
- Per-queue deep links from Admin Today such as `?view=review` are not built (#474).
- No browser E2E tests yet; they need a Clerk test user and a live Convex deployment (#299, closed).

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

- 2026-12-24 · Hotfix: the notification inbox query no longer throws for anyone with a notification, which broke every signed-in page (v0.73.6).
- 2026-12-23 · Agent instructions audited: `AGENTS.md` and `.claude/rules/` match the repo again, the delegation rule says when to delegate, and the generic Convex chat-app example is gone.
- 2026-12-23 · The two older delete paths check references before deleting a file, and two flaky tests are steadier (v0.73.2, #498, #514).
- 2026-12-23 · A lot that fails to settle no longer stops the others, and setting-based seller commission is in the fee ledger (v0.73.1, #491, #501).
- 2026-12-23 · Buying made simple for first-time buyers: track `buyer-simplicity`, WP1 to WP6 (v0.65.1 to v0.73.0, #507, #510, #511, #515, #517, #520, #524, #527).
- 2026-12-22 · Unattached uploads expire after 7 days (v0.62.17, #500).
- 2026-12-22 · Pay-by dates skip public holidays (v0.62.16, #499).
- 2026-12-22 · Orphan upload sweep made safe (v0.62.15, #497, #395).
- 2026-12-22 · Proclaimed one-off holidays (v0.62.14, #496, #458).
- 2026-12-22 · Sell and admin lot gaps (v0.62.13, #495, #414).
- 2026-12-22 · Dependency bundle and removal of the unused `@convex-dev/aggregate` (v0.62.12, #493, closes #308).
- Older items: see [`CHANGELOG.md`](./CHANGELOG.md).

## Operations

Package manager is bun. Run before opening a PR: `bun run lint`, `bun run test --run`, `bun run type-check`, `bun run build`. Full command list: `AGENTS.md` (Quick reference).

- Dev server: `bun run dev` (HTTPS, cert in git-ignored `certs/`; regeneration in `AGENTS.md`)
- Convex backend: `bunx convex dev`
- Seed data (local): `seed:runSeed` needs `NODE_ENV=development` and `ALLOW_DEV_SEED=true` on the local deployment, and the mock seller profile (run `seed:weeklyReset` once first). `bunx convex run seed:runSeed '{}'`. Full steps: [README](../README.md#seeding-data).
- Showcase reset: `bunx convex run seed:weeklyReset '{}'`. Import and production steps: [`runbooks/import-wbt.md`](./runbooks/import-wbt.md).
- Deploy: Vercel; build command `bunx convex deploy --cmd 'bun run build'`. Production Convex is **self-hosted** (`agribid-local` Docker on the owner's PC, public at `https://agribid-convex.duckdns.org`); runbook and rollback in [`architecture/overview.md`](./architecture/overview.md#deployment), decision in ADR 0016. Prod URL: `https://agribid-iota.vercel.app`.
- Showcase bootstrap needs `seed:weeklyReset` run once when there are no Clerk sign-ins.
- 2026-12-23: 134 showcase lots with no bids were reset to their opening price, and the sold, sales volume and active counters were corrected, directly in the database after a full backup (no audit log entry). All 235 remaining bids are from demo bidders (`mock-*`) on 209 lots; clear them before real bidding and before automatic settlement is switched on.

## Open questions

- Why was Clerk chosen over Better Auth? Not recorded anywhere (see ADR 0001).
- `phoneVerified`, `bankingVerified` and `taxNumberVerified` have no write path yet (OTP, payments or a manual admin process are undecided).
- Should `AGENTS.md` keep the Tailscale/Clerk-origin notes, or should they move to an operations doc?
- The one-off type sizes listed in section 2 of [`design-system.md`](architecture/ui-design/design-system.md) are still open (#455).
- Product and policy questions are under "Owner decisions" in the [backlog plan](../conductor/tracks/issue-backlog/plan.md#owner-decisions-do-not-guess).
