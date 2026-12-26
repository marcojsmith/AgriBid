# Browser tests and load test

One command runs them through the real screens, unattended, each from an empty database (#530):

```bash
bun run test:e2e
```

- **sale** (`full-path.mjs`): register → admin approves → seller lists → admin publishes → buyer bids → outbid → wins → pays → admin confirms → buyer collects.
- **failures** (`failure-paths.mjs`): what must not happen. Each path checks what the person sees, then calls the backend as that person, past the screens, and reads back what it recorded.

| Path                                   | What the person sees                                  | What the backend does                                                       |
| -------------------------------------- | ----------------------------------------------------- | --------------------------------------------------------------------------- |
| Not registered; documents under review | The reason, and no bid field                          | Refuses the bid; nothing recorded. Once approved, the same bid is taken     |
| Suspended account                      | "Your account is suspended", on the page already open | Refuses the bid; audit entry. Once restored, the same bid is taken          |
| Bid after close, lot settled           | No bid field                                          | Refuses the bid                                                             |
| Bid after close, lot not yet settled   | "Bidding closed. Result coming."                      | Refuses the bid by the clock alone                                          |
| Reserve not met                        | "Your bid is with the seller"; the seller declines    | `under_consideration`, then `unsold`; no payment; the reserve stays private |

It is **not** part of the required CI checks or the pre-commit hook.

## Needs

- Docker Desktop running.
- `VITE_CLERK_PUBLISHABLE_KEY` (`pk_test_`) and `CLERK_SECRET_KEY` (`sk_test_`) of the Clerk **development** instance, in `.env.local` or the environment.
- The test users `perf-{admin,seller,buyer,new}+clerk_test@example.com` on that instance.
- Playwright's Chromium, once: `node node_modules/playwright-core/cli.js install chromium` (or set `E2E_CHANNEL=chrome` to use an installed Chrome).
- Free ports 3250, 3251, 4180 and 4181.

## What it does

1. Deletes and starts its own Convex container (compose project `agribid-e2e`, `compose.yaml`).
2. Sets the backend variables (encryption keys are made fresh each run) and deploys the functions.
3. Builds the app against that backend and serves it on `http://localhost:4180`.
4. Imports one admin profile, then signs the four test users in with one-time Clerk tickets. The harness never creates, changes or deletes a Clerk user.
5. Runs the steps in headless Chromium. Steps 1, 2 and 4 are repeated for each of the two runs; the app is built once.
6. Removes the container, its data and the build.

The only things not done through the screens are first-time site setup: the first admin, the deposit switched off (as in production), one equipment category and the EFT bank details.

Options (`node e2e/run.mjs …`): `--headed` shows the browser; `--keep` leaves the backend running afterwards (the next run deletes it); `--only=sale` or `--only=failures` runs one of the two. The last failure path waits about two minutes for a sale to close.

A failed step leaves a screenshot and an accessibility tree of every open page in `e2e/artifacts/` (git-ignored).

## Safety

`guard.mjs` refuses to run unless the backend addresses are plain HTTP on this machine (never ports 3230 or 3231, never a `duckdns.org` host), both Clerk keys are test keys, and the built app names only the test backend. `docker compose` is always called with `--project-name agribid-e2e`, without the shell's `COMPOSE_*`, `DOCKER_HOST` or `DOCKER_CONTEXT`, so it cannot delete another project's data. The addresses are fixed in the code; no environment variable can point the run elsewhere. The load test below is the same but for its project, `agribid-load`, and it reads no Clerk keys and builds no app.

## Not covered

- Clerk's own sign-up and sign-in forms (registration here means registering to bid, after sign-in).
- The registration deposit, proxy bids, soft-close extensions and automatic settlement (it stays off, as on the live site; the admin closes the sale).
- A suspended seller sending a lot, a seller accepting a top bid below the reserve, and a rejected document.
- Email and push; load (below).
- Phone layouts: the run uses a 1280×900 window.

## Load test of the closing minutes

Many bidders and watchers on one lot that is about to close (#530). Target: p95 bid submission latency under 200 ms.

```bash
bun run test:load
```

It needs Docker Desktop and free ports 3250, 3251 and 4181. It needs no Clerk keys, no browser and no app build. It takes about fifteen minutes and is not part of CI or the hooks.

1. Starts its own empty backend (compose project `agribid-load`) and deploys the functions.
2. Imports the people as profiles. They act under that backend's admin key (Convex "acting as a user"), so no Clerk user exists and the app and its auth are unchanged. Nobody without the admin key can do this.
3. For each level (10, 25, 50, 100 and 200 bidders, with two watchers per bidder): imports a lot in a sale that closes in under two minutes, so bids extend it, and opens one socket per person, subscribed to what the signed-in lot page, header and layout read.
4. Each bidder waits 5 to 15 seconds, then bids one step over the price on their screen, unless they lead. After 15 seconds of warm-up, 120 seconds are measured. Every socket then stays open for 20 more seconds after the last bid is answered, so late price updates are still counted.
5. Removes the backend and its data. The figures are printed and saved to `e2e/artifacts/load.json`.

**Latency** is from sending `placeBid` to the client having the answer, which Convex gives once that client's own queries show the result. A level meets the target only if the p95 of all submissions and of the accepted ones are both under 200 ms, with no errors, no socket reconnected or left disconnected, and nothing refused except as outbid ("Bid amount must be at least", because the price moved first). With under 20 accepted bids the accepted p95 is simply the slowest one, and the run says so; lengthen `--seconds` for more samples.

Options: `--bidders=10,50`, `--watchers=2` (per bidder), `--seconds=120`, `--warmup=15`, `--think=5-15` (seconds), `--keep` (leave the backend up, holding ports 3250 and 3251, until the next load run or `docker compose -p agribid-load -f e2e/compose.yaml down -v`), `--busy-ok` (without it, each level waits for 10 seconds with the PC's CPU at 25% or less, and the run gives up after 30 minutes). Each level also prints an estimate of the CPU other programs used during it; discard a run where that is high.

### Measured 2026-12-26

One run on a Ryzen 7 5700X (16 threads, 31.9 GiB). Latencies in ms. CPU is the whole PC's during the measured two minutes; "other programs" is a rough estimate of the part that was neither the backend nor the load generator.

| Bidders + watchers | Submitted / accepted | p95 all | p95 accepted | Watcher sees the price, p95 | PC CPU (other programs) | Reconnects | Target |
| ------------------ | -------------------- | ------- | ------------ | --------------------------- | ----------------------- | ---------- | ------ |
| 10 + 20            | 118 / 113            | 131     | 121          | 226                         | 28% (17%)               | 0          | met    |
| 25 + 50            | 301 / 172            | 112     | 118          | 623                         | 46% (15%)               | 0          | met    |
| 50 + 100           | 590 / 80             | 1228    | 1594         | 3376                        | 98% (20%)               | 28         | missed |
| 100 + 200          | 1196 / 75            | 794     | 1517         | 2824                        | 93% (15%)               | 0          | missed |
| 200 + 400          | 2369 / 40            | 60      | 3160         | 5608                        | 91% (10%)               | 0          | missed |

**The target held up to 25 bidders (with 50 watchers) and missed at 50.** No bid ended in an error. From 50 bidders the PC was nearly fully busy, most of it the backend, screens fell seconds behind, and most bids were refused as outbid because they answered an old price. Those refusals are quick, so the p95 of all submissions looks good at 200 while accepted bids take over 3 s. The cause has not been profiled.

The PC was not otherwise empty: other programs used some CPU throughout, which counts against the backend. A run made while Windows Update and a virus scan were busy was far slower (accepted p95 450 ms at 10 bidders, and 1578 reconnects at 200) and was discarded.

### What the figures are not

- They are one PC, with the backend in a Docker container and the load generator beside it, sharing the CPU. Past the point where the PC is busy, the generator's own delay is in the figures; its event loop delay is printed.
- No network: no internet round trip, TLS, reverse proxy or slow phone. A real bidder waits longer.
- No browser: nothing renders, and photos and files are not fetched.
- Sign-in tokens are not checked (acting identities replace Clerk's), and presence heartbeats and view counts are not sent.
- One lot, one sale, a nearly empty database, no proxy bids, no push, and everyone signed in. Guests would share cached queries and cost less.
- The production server is other hardware under other load; do not read these figures as its capacity.
