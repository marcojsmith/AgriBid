# Runbook: demo data

Demo sales are the sales marked with `auctions.demoRole` (`live`, `upcoming` or `closed`). The demo tool (`convex/demo.ts`) keeps them looking current and never changes a sale without that mark. Demo bidders and watchers have ids starting with `mock-`. Demo catalogue rows carry a `seedId` starting with `wbt:`; keep that literal, because stored rows on live deployments use it.

Nothing in the app creates demo sales today: a deployment either already has them or has none.

## Safety hold

Re-dating is **not safe for sales with real bidding**.

- Before real bidding, confirm the **Weekly mock data reset** switch on `/admin/performance` (stored key `cron_enabled_weekly_mock_data_reset`, job key `weekly_mock_data_reset`) is off and keep it off (default off). The bulk `setAllCronJobsEnabled` action can enable both the weekly reset and settlement.
- Do not run `seed:weeklyReset` or `seed:runSeed` on demo sales with real bidding. Both schedule re-dating, which moves the sale before all its lots are processed.
- The tool holds back lots whose bid, watcher or bidder-number scans reach their bounds, and lots with non-voided real bids that have no sale assignment stamp. That is not sale-wide protection: a held lot keeps its demo bids, watches, leader, status and extension on a sale that has moved. Re-dating can also move a sale's start past older real bids, keep an extension that now closes too early, or delete a demo winning bid from a sold lot in an open sale. Dense batches may exceed transaction limits.
- Keep automatic settlement off deployment-wide until re-dating is fixed and verified; all sales need manual closure while it is off.

While **any** sale is partially processed, regardless of real bids, stop `seed:weeklyReset`, `seed:runSeed` and the scheduled weekly reset: each can start a new `cursor: null` chain.

## What a re-date does

`seed:weeklyReset` and `seed:runSeed` call `scheduleRetime`, which handles up to 50 demo sales that have a `seedId`, in batches of 100 lots:

| `demoRole` | Timeline (relative to now)                             |
| ---------- | ------------------------------------------------------ |
| `live`     | opened 2 days ago, closes in 8 days                    |
| `upcoming` | opens in 1 day, closes in 9                            |
| `closed`   | `demoOrder` 1 ended 3 days ago, then one every 28 days |

- Live and upcoming lots: `mock-*` bids and watches are removed and a lot without real bids goes back to its opening state.
- Closed lots: settle times, consideration deadlines and demo bid times move with the sale; outcomes stay.
- About 12 live lots then get demo bids and watchers: tractors first, then the dearest, with at least 4 photos and no "non runner", "spares" or "scrap" wording. The first gets 8 bids and 6 watchers, the others 2 to 4 bids.

## Deployment preflight

Run this before deploying a change to the demo tool. Releases can deploy automatically from `main`, so run it before merging. It is read-only, and on production it needs the owner's OK each time.

1. Confirm the weekly reset switch is off, and that nobody runs `seed:weeklyReset` or `seed:runSeed` until the deployment is checked.
2. In `_scheduled_functions`, list every job whose name contains `retimeBatch` or `seedLiveDemo`, under the current module (`demo`) and the removed one (`wbtDemo`), with or without `.js`, with its arguments, state and timestamps. Data tools may truncate or paginate: verify the list is complete.
3. No such job may be `pending` or `inProgress`. A job queued under a removed function name fails when it runs, leaving its sale partly processed. Wait for it to finish, or hold the deployment.
4. For any `failed` job, or a `retimeBatch` job with no `cursor` argument, investigate the sale before going on.
5. Repeat the list after deploying.

## When a batch fails or stops

- For a failed `demo:retimeBatch`, promptly export the job's full arguments (`cursor`, `delta`, sale id, role, target times), failure and timestamp. Completed jobs are kept for about seven days by default; self-hosted retention is unverified.
- Never restart with `cursor: null`: after the sale has moved, a new chain recomputes the delta and may leave unprocessed closed lots under-shifted. Replaying an already committed continuation shifts its lots twice. No safe recovery procedure is established.
- A call without a cursor returns successfully without writing, and logs `Stopped legacy demo retiming batch; inspect sale before recovery`. Job success therefore does not prove a sale was fully processed.
- Before rolling back a release, stop scheduling and account for every pending and running job, under both module names.

Deleting a sale does not delete its lots; use the admin tools, or `seed:clearAuctions` on a non-production deployment.
