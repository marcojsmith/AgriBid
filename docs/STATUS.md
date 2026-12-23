# AgriBid - Status

**This is the live source of truth for what is done, in progress, and next.** Read it at the start of every session (human or agent) and update it in the same PR as the work it describes. Full history is in [`CHANGELOG.md`](./CHANGELOG.md), lessons in [`LESSONS.md`](./LESSONS.md), decisions in [`decisions/`](./decisions/), detailed plans in `conductor/tracks/`.

Last updated: 2026-12-23

## How to keep this file useful

- **Starting work:** move the item from _Next_ to _In progress_, add the branch name and one line on scope, and link its track in `conductor/tracks/` if it has one.
- **Finishing work:** move it to _Done_ with the date and PR number. Keep only the last ~10 items here; older ones live in `CHANGELOG.md`.
- **Non-obvious lesson or real choice:** add a line to `LESSONS.md` or an ADR to `decisions/` instead of writing it here.
- **Unanswered product questions** go under _Open questions_, tagged with which item they block. Do not guess silently.
- One line per item; link to a track, issue or PR instead of copying detail.

## In progress

- Track [`platform-improvements`](../conductor/tracks/platform-improvements_20261223/plan.md): reliability, fraud controls, auction formats, money trail, discovery and community (#529 to #534, #536). #535 (fork and run, plan in #506) waits for owner approval.
- Track [`issue-backlog`](../conductor/tracks/issue-backlog/plan.md): WP1 to WP8 and WP19 are merged (#489, #490, #492 to #497, #499). WP21 is merged (#500). WP20 (#502, remove the unused listing fee setting) is merged. WP9 (admin Today gaps, #503) is merged. WP10 (structured-data logo, part of #265, #504) is merged. WP11 (account suspension, #259 item 13, #505) is merged. WP12 (background job health and overdue settlement warning, #259 item 14, #508) is merged. WP13 (rate limits on public writes, #259 item 6, #509) is merged. WP14 (content checks on lot photo, video and banner uploads, #259 item 20, #512) is merged. WP15 (automated accessibility checks and fixes, #259 item 18, #513) is merged. WP16 (clear production lint exceptions, #171, branch `chore/wp16-lint-exceptions`, #516) is merged. WP17 (split oversized modules, #302, one PR per module; first: `convex/auctions/internal.ts`, #518, is merged; second: `convex/seed.ts`, #519, is merged; third: `convex/admin/settings.ts`, #521, is merged; fifth: `src/pages/admin/AdminLots.tsx`, #522, is merged; fourth: `src/pages/AuctionDetail.tsx`, #525, is merged). WP18 (mobile audit, v0.71.1, #523) is merged; signed-in and admin screens still need a visual mobile check.
- Track [`improve-screen-mockups`](../conductor/tracks/improve-screen-mockups/plan.md): the build packages are merged; follow-ups are listed in the plan.
- Track [`performance`](../conductor/tracks/performance_20261223/plan.md): ten speed improvements in nine packages; not started. Runs after #537 and #498/#514, before the platform-improvements packages.
- Held: Dependabot #392 (TypeScript 7) until typescript-eslint supports it.

## Owed ops (unverified)

No record shows these ran. Nothing was run or checked against production while compiling the list. Plain `bunx convex deploy` steps are left out: the production Vercel build runs it (`vercel.json`), and the build for #493 succeeded on 2026-12-22. Run `bunx convex run` commands with `'{}'` unless shown; each source PR or runbook has the detail.

- WP14 (0.68.0): after it deploys, upload one photo and one video in the Sell wizard, to confirm the Node action can read storage on the self-hosted backend.
- WP9 (0.63.0): after it deploys, export the data, then run `migrations:backfillRegistrationCleared` once (it pages itself; idempotent). Registrations on Today show from the first month that starts after it finished.
- #373, issue #305 (0.17.24): `admin_utils:recomputeLotFeeCounters` once.
- #385: enable the wanted cron jobs on `/admin/performance` (most are off by default). Lots settle only with `settle_expired_auctions` on (#423). The orphan sweep was switched on 2026-12-22 (owner).
- #412: `migrations:convertPercentageFeesToFractions`, then `migrations:backfillBidCounts` until `isDone` (optional: `engagement:refreshEngagementScores`); set the finance contact in System Settings.
- #417: set `BIDDER_LABEL_SALT` on the backend.
- #421: retire the old US demo data in order ([runbook](runbooks/import-wbt.md)): `bun scripts/import-wbt.ts <wbt-data.json>` with `CONVEX_URL` and `CONVEX_ADMIN_KEY` set, then `seed:weeklyReset` once, then `bun scripts/import-wbt.ts x --retire-old-demo`, review, and `--apply`. The runbook records a catalogue check (2026-12-12) but does not say on which deployment.
- #424: `migrations:backfillAuctionLotCounts`.
- #430: set `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` and `VAPID_SUBJECT` on the backend, enable Push reminders, and check the Node action runs on the self-hosted backend. 2026-12-22: the live server returns a push public key; the private key and a real send are still unverified.
- #432: owner switches "Watched-lot alerts" on in Admin settings.
- #433, #437, #438: check the registration deposit setting is off (the code default is on, and it was to be switched off before #433 merged); enter the real deposit bank details in Admin; then switch the deposit on with the owner.
- #436, in order: set `DOCUMENT_ENCRYPTION_KEY`; run `migrations:encryptLegacyKycDocuments`; check `VITE_CONVEX_SITE_URL` on Vercel; check a raw `/api/storage/<id>` fetch of a document returns ciphertext.
- #442, in order: `wbtImport:ensureSeller`, then `migrations:backfillSellerSlugs`.
- #452: `wbtImport:markShowcaseSellerDealer` (repeat with the returned `cursor` until `done`).
- #454: `faq:migrateHelpFaqs`.
- #456: `sellerPayouts:backfillLegacyPayouts` (repeat with `cursor` until `done`). ADR 0023 records no confirmed payments at #461, so it may find nothing.

## Next (prioritised)

1. Owner decisions still open in the [backlog plan](../conductor/tracks/issue-backlog/plan.md) (disputes and VAT invoices, shill-bid detection, legal text, admin MFA and others).

Follow-ups not in the plan's work packages:

- From [`buyer-simplicity`](../conductor/tracks/buyer-simplicity/plan.md) (all packages live): owner answers on overnight outbid alerts, in-app outbid notices while watched-lot alerts are off, and reports on live lots; many imported lots are titled only "Tractor" with no make, model or year.
- Not tested with real accounts: sign-up to approval, a real push, a won lot's payment screens, "Allow more time", and the registration deposit switched on.
- Light theme: `text-warning` on a `bg-warning/10` or `/15` tint is 4.05 to 4.5:1 (lot review flags, several badges), and `text-muted-foreground/50` or `/60` small text is 2.6 to 3.2:1; input and divider borders are about 1.5:1. Palette decision for the owner (found in WP15).
- Settlement writes no ledger row for setting-based seller commission, though the payout deducts it (#501; needs a decision).
- Two moderate `minimatch` 10.x advisories remain through TypeScript ESLint (noted in #483): [glob amplification](https://github.com/advisories/GHSA-g3hv-75wg-m249), [literal escaping](https://github.com/advisories/GHSA-c859-jr93-m5j4).
- A dedicated support email in Business Info for locked-out users (#454).
- A Help FAQ editor (H2, #454).
- Audit log names for other admins need a backend change (#474).
- Splitting Moderation into Lot reports, Seller reports and Verify buyers (#474).
- Live search in `AdminLots` is not deferred and some listeners are always on (left from #303, closed).
- Per-queue deep links from Admin Today such as `?view=review` are not built (#474).
- `AGENTS.md` says not to run `bun run test` but the README uses it. Both run once (`vitest run`), so tidy the wording.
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

- 2026-12-23 · Buying made simple for first-time buyers: track `buyer-simplicity`, WP1 to WP6 (v0.65.1 to v0.73.0, #507, #510, #511, #515, #517, #520, #524, #527).
- 2026-12-22 · Unattached uploads expire after 7 days (v0.62.17, #500).
- 2026-12-22 · Pay-by dates skip public holidays (v0.62.16, #499).
- 2026-12-22 · Orphan upload sweep made safe (v0.62.15, #497, #395).
- 2026-12-22 · Proclaimed one-off holidays (v0.62.14, #496, #458).
- 2026-12-22 · Sell and admin lot gaps (v0.62.13, #495, #414).
- 2026-12-22 · Dependency bundle and removal of the unused `@convex-dev/aggregate` (v0.62.12, #493, closes #308).
- 2026-12-22 · Remaining public data exposure removed (v0.62.11, #492, #420).
- 2026-12-22 · Settlement reads only due lots and its continuation obeys the cron switch (v0.62.10, #490, #425).
- 2026-12-22 · Rich link previews restored (v0.62.9, #489, ADR 0028).
- Older items: see [`CHANGELOG.md`](./CHANGELOG.md).

## Operations

Package manager is bun. Run before opening a PR: `bun run lint`, `bun run test --run`, `bun run type-check`, `bun run build`. Full command list: `AGENTS.md` (Quick reference).

- Dev server: `bun run dev` (HTTPS, cert in git-ignored `certs/`; regeneration in `AGENTS.md`)
- Convex backend: `bunx convex dev`
- Seed data (local): `seed:runSeed` needs `NODE_ENV=development` and `ALLOW_DEV_SEED=true` on the local deployment, and the mock seller profile (run `seed:weeklyReset` once first). `bunx convex run seed:runSeed '{}'`. Full steps: [README](../README.md#seeding-data).
- Showcase reset: `bunx convex run seed:weeklyReset '{}'`. Import and production steps: [`runbooks/import-wbt.md`](./runbooks/import-wbt.md).
- Deploy: Vercel; build command `bunx convex deploy --cmd 'bun run build'`. Production Convex is **self-hosted** (`agribid-local` Docker on the owner's PC, public at `https://agribid-convex.duckdns.org`); runbook and rollback in [`architecture/overview.md`](./architecture/overview.md#deployment), decision in ADR 0016. Prod URL: `https://agribid-iota.vercel.app`.
- Showcase bootstrap needs `seed:weeklyReset` run once when there are no Clerk sign-ins.

## Open questions

- Why was Clerk chosen over Better Auth? Not recorded anywhere (see ADR 0001).
- `phoneVerified`, `bankingVerified` and `taxNumberVerified` have no write path yet (OTP, payments or a manual admin process are undecided).
- Should `AGENTS.md` keep the Tailscale/Clerk-origin notes, or should they move to an operations doc?
- The one-off type sizes listed in section 2 of [`design-system.md`](architecture/ui-design/design-system.md) are still open (#455).
- Product and policy questions are under "Owner decisions" in the [backlog plan](../conductor/tracks/issue-backlog/plan.md#owner-decisions-do-not-guess).
