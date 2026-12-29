# Runbook: import the webuytractors.shop catalogue

The demo shows real data from webuytractors.shop (owned by the AgriBid owner): the open Year End sale, the 5 most recent closed sales and the fixed-price listings. `scripts/import-wbt.ts` loads it into a Convex deployment; `seed:weeklyReset` then keeps it fresh.

## Safety hold

Before real bidding, confirm the **Weekly mock data reset** switch on `/admin/performance` (stored key `cron_enabled_weekly_mock_data_reset`, job key `weekly_mock_data_reset`) is off and keep it off: the `weeklyMockDataReset` cron runs weekly when enabled (default off). Do not run the importer, `seed:weeklyReset` or `seed:runSeed` on imported sales with real bidding. Both seed functions and import finalization schedule retiming; it changes sale timing before all lots are processed. The lot-upsert guard does not protect this scheduled work. The importer also changes sale times in `upsertSale` before finalization. Retiming holds lots whose bid, watcher or bidder-number scans reach their bounds and uses fallback labels for partly numbered histories, but that is not sale-wide protection. Imported lots are normally unstamped; lots with non-voided real bids are held after the sale moves, retaining demo bids, watches, leader, status and extension. Retiming can move the sale start past legacy real bids, preserve an extension that closes too early, or delete a demo winning bid from a sold lot in an open-role sale. Dense batches may exceed transaction headroom. After this version deploys, legacy retime batches stop without further writes and log the original arguments; sales moved by an earlier batch still need investigation and no safe recovery procedure is established. Already queued decoration jobs and older deployments can still change data. Keep automatic settlement off deployment-wide until retiming is fixed and verified; all sales require manual closure while it is off. The bulk `setAllCronJobsEnabled` action can enable both weekly reset and settlement. This hold is documentation only; deployment settings have not been verified here.

While **any** sale is partially processed, regardless of real bids, stop the importer, `seed:weeklyReset`, `seed:runSeed` and the scheduled weekly reset. Each can schedule a fresh `cursor: null` chain; do not resume them until the affected sales have been investigated and a safe recovery procedure established.

## Cursor-change deployment preflight

Before merging this change to main or deploying it, complete this preflight: production may deploy automatically from main, and project deployment settings are unverified. Stop new scheduling from the importer, both seed functions and the scheduled weekly reset. Export pending and running retime and decoration jobs with full arguments, states and timestamps. Check both `wbtDemo:retimeBatch` / `wbtDemo:seedLiveDemo` and `wbtDemo.js:retimeBatch` / `wbtDemo.js:seedLiveDemo`; inspect `_scheduled_functions` across `pending`, `inProgress`, `success`, `failed` and `canceled` states. Data tools may truncate or paginate results: account for their output limits and verify the export is complete.

Identify legacy `retimeBatch` rows by `afterLotNumber` and no `cursor`, regardless of state; a present `delta` identifies a continuation. If legacy jobs are pending or running, hold deployment and escalate for investigation. Record the deployment time and inspect and export again after deployment, since jobs can run during the transition. A successful row may represent an older completed batch or a newly stopped legacy job; correlate timestamps and evidence, not status alone. Preserve evidence securely and investigate any partially moved sale. This preflight does not lift the hold.

## What it creates

| Source                       | Becomes                  | Timeline (relative to now)                                         |
| ---------------------------- | ------------------------ | ------------------------------------------------------------------ |
| The open auction (85 lots)   | a published sale         | opened 2 days ago, closes in 8 days (live)                         |
| The 22 fixed-price listings  | "Showroom stock auction" | opens in 1 day, closes in 9 (upcoming); opening bid = asking price |
| The 5 newest closed auctions | closed sales             | newest ended 3 days ago, then every 28 days                        |

- Sale names lose their day ranges and ordinal dates ("20-25 November Year End 2026 ..." becomes "Year End 2026 Auction", "25-29 September 2026 ..." becomes "September 2026 Auction") because the demo re-times sales; the original name is kept in the description. Placeholder makes ("Other", "Unknown") are stored blank and never become make chips.
- The public title and description use auction wording for the showroom import. Reads translate the exact strings from older imports for `wbt:auction:listings`, so the public copy updates without running the importer. Public reads preserve edited copy. Re-running the importer writes the title and description from the import again.
- Lots with a terms/viewing/notice title, no real title or no usable photo are skipped. The source's "missing image" placeholder is ignored.
- Photos are downloaded, resized to at most 1600 px JPEG with `sharp` and uploaded to Convex file storage through `wbtImport:generateUploadUrl`. Lots hold the storage ids, lead photo first (at most 10).
- Each new photo also gets 160, 320 and 640 px WebP copies, attached after its lot is written ([photo size backfill](./backfill-photo-sizes.md)). `sizesFailed` counts photos imported without them; the backfill adds them.
- Sold lots keep the real winning price (excluding VAT and premium) and get ONE valid bid row from a synthetic demo bidder, so the bid history, winner and fee ledger are consistent. The bid counter is set to the source's real bid count. Unsold lots keep the best unmet bid as their price and have no bid rows. No other bids are invented for closed sales.
- Live lots open at the source opening bid. `weeklyReset` adds short bid histories and watchers (`mock-*` users) to about 12 live lots so the featured lot, bid counts and watching counts are populated. The featured lot (the first pick) gets 8 demo bids (`FEATURED_DEMO_BID_COUNT`) ending at the opening bid plus eight increments, and 6 demo watchers; the other decorated lots keep their 2 to 4 bids. Only good machines are decorated: tractors first, then the dearest lots, with at least 4 photos and no "non runner", "spares" or "scrap" in the title or description, so the most-engaged (featured) lot is a good showcase.
- Unknown year and hours are stored as `0` (hidden in the UI, ignored by year and hours filters); an unknown make is stored as an empty string (the lot title is shown). Province is set only when it is unambiguous from the town.
- Every lot snapshots the 12% auction premium with `premiumSource: "auction"` and the 5% seller commission. The seeded fee rows stay inactive.
- The seller is a synthetic profile "We Buy Tractors" (`wbt-seller`, dealer, VAT registered; owner decision 2026-11-30: "We Buy Tractors is a dealer"). No phone, e-mail or address is stored; company details are never seeded. Imported lots snapshot the dealer type. A deployment imported before 0.48.4 needs `bunx convex run wbtImport:markShowcaseSellerDealer '{}'` once (re-run with the returned `cursor` until `done`; idempotent).
- Sales are keyed on `auctions.seedId` (`wbt:auction:<source id>`), lots on `lots.seedId` (`wbt:lot:<source item id>`, or the product page for listings). A re-run updates in place and only uploads photos for lots that do not have them all; this does not make retiming safe to repeat.

## Environment

| Variable                | Meaning                                                     |
| ----------------------- | ----------------------------------------------------------- |
| `CONVEX_URL` (required) | Deployment URL, e.g. `https://agribid-convex.duckdns.org`   |
| `CONVEX_ADMIN_KEY`      | That deployment's admin key. Never print, log or commit it. |

The script calls only `internal` functions (`convex/wbtImport.ts`), which accept the admin key and nothing else. The scrape (`wbt-data.json`, 14 MB) stays outside the repo.

## Run it

Only proceed when the safety hold above permits it.

1. Complete the [cursor-change deployment preflight](#cursor-change-deployment-preflight), then deploy the functions and schema first (`auctions.seedId` is new): `bunx convex deploy` (production: the self-hosted deploy flow in `docs/architecture/overview.md`).
2. Set the variables in your shell (read the key from where you keep it; do not echo it).
3. Import: `bun scripts/import-wbt.ts C:/path/to/wbt-data.json`. It prints sales, lots created/updated and photos uploaded/failed. The last step schedules the re-time, so the live sale is live straight away.
4. Before running `bunx convex run seed:weeklyReset`, verify that every retime and decoration job from step 3 finished and that no sale is partially processed. Stop and investigate if completion cannot be established; do not start another chain. Only then, and only if the hold permits it, run the reset once so the reference seed and counters are current.

### Local anonymous deployment (what reviews use)

Only proceed when the safety hold above permits it.

`CONVEX_AGENT_MODE=anonymous bunx convex dev`, set `ALLOW_PII_DEV_FALLBACK=true` and `CLERK_JWT_ISSUER_DOMAIN` with `bunx convex env set` (see `LESSONS.md`), then take the key from the git-ignored `.convex/local/default/config.json` without printing it:

```bash
export CONVEX_URL=http://127.0.0.1:3214
export CONVEX_ADMIN_KEY=$(node -p "require('./.convex/local/default/config.json').adminKey")
bun scripts/import-wbt.ts /path/to/wbt-data.json
```

## Retire the old US demo data (one-off, production)

The old seed's lots (their `seedId` is set and does not start with `wbt:`) and its seven sales (exact old title, no `seedId`) are not touched by `weeklyReset`. Review and delete them explicitly:

```bash
bun scripts/import-wbt.ts x --retire-old-demo           # dry run: lists every row it would delete
bun scripts/import-wbt.ts x --retire-old-demo --apply   # deletes exactly that list
```

Lots with no `seedId` (created by real users) and every other sale are never deleted. Related bids, proxy bids, fee rows, flags and watch data of the deleted lots go with them.

## What `seed:weeklyReset` does now

It re-applies the insert-if-absent reference seed, then schedules retiming of imported sales, including removal of demo bids and watches, closed-lot shifts and new demo bids. Retiming is unsafe for real bidding; see the hold above. Photos and the catalogue are never touched. With nothing imported it only runs the reference seed. Work is scheduled in batches of 100 lots per sale.

## Catalogue check and data gaps (2026-12-12)

Opus checked the imported D3b catalogue against the original goal (South African locations, photos and rand prices): 597 lots and 2 191 photo URLs meet it where a location is supplied. The one repeated source placeholder is already filtered.

Recorded as data gaps. They are not bugs, and no code fills them:

- Some lots have no town or province in the source. They stay blank, and province is never guessed.
- The live sale's reserve is unknown. It stays unset, and no reserve is invented.

This change adds no showcase state transition. Relist and live under-consideration cases stay in test fixtures.

## Rollback

New cursor-bearing jobs are incompatible with the older retiming validator. Before rolling back, stop scheduling and account for all pending and running retime and decoration jobs. Hold rollback while any cursor-bearing job remains pending or running; do not blindly replay or restart a partially processed sale. Preserve the stopped legacy job arguments and logs, especially the original delta for closed sales. The exact set already processed may be unknowable from a numeric cursor alone; no safe general recovery procedure is established.

Stopped legacy jobs return successfully, so job success does not mean the sale was fully processed. Search function logs for the exact message `Stopped legacy demo retiming batch; inspect sale before recovery` and export the accompanying arguments, phase and timestamp promptly. Logs are secondary evidence: upstream defaults retain only the last 1,000 executions, which may disappear within hours or on restart; self-hosted retention is unverified. A prior batch may have moved the sale and updated only some lots.

For a failed new-style `wbtDemo:retimeBatch`, promptly export the scheduled job's full arguments, including `cursor`, `delta`, sale id, role and target times, together with its failure and timestamp. Upstream completed-job retention defaults to approximately seven days, including legacy success rows; retention on the self-hosted deployment is unverified, so do not rely on that window. Preserve these records securely for investigation. Never restart with `cursor: null`: after the sale has moved, a new chain recomputes the delta and may leave unprocessed closed lots under-shifted. Replaying an already committed continuation can shift its lots twice. Do not replay any continuation until a recovery procedure has been established and the partial sale has been investigated.

Imported rows are identified by the `wbt:` `seedId` prefix. Deleting a sale does not delete its lots; remove the catalogue with the admin tools, or `seed:clearAuctions` on a non-production deployment.
