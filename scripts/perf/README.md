# Mobile performance audit

Lab measurements of every screen and the main taps. Results: [`mobile-audit-2026-12-24.md`](../../conductor/tracks/performance_20261223/mobile-audit-2026-12-24.md).

**Never run this against production.** The backend is the `agribid-perf` container. The admin key, `convex.env`, data backup, build, saved sign-ins and results stay in `~/docker/agribid-perf` (`PERF_HOME` overrides it), never in this repository.

`guard.mjs` stops `fixtures.mjs` unless `convex.env` names `http://127.0.0.1:3240`, and stops the scripts that serve the app unless it was built with both `http://127.0.0.1:3242` and `http://127.0.0.1:3241` and names no production backend (ports 3230 and 3231, or a `duckdns.org` host). `auth.mjs` also needs a Clerk test key.

## Before you start

Run everything from the repository root. The app is served over HTTPS and HTTP/2, as in production, with a self-signed certificate made once with `openssl` (on your `PATH`; Git for Windows has it) in `~/docker/agribid-perf`. Saved sign-ins belong to one origin: run `auth.mjs` again if yours were saved when the app was served over HTTP. You need Google Chrome, and `CLERK_SECRET_KEY` (test key) in `.env.local`.

```bash
# start the test backend (ports 3240 and 3241)
docker compose -f ~/docker/agribid-perf/compose.yaml up -d
# deploy the functions to it
bunx convex deploy --env-file ~/docker/agribid-perf/convex.env
# build the app; 3242 is the delaying proxy the scripts start in front of 3240
VITE_CONVEX_URL=http://127.0.0.1:3242 VITE_CONVEX_SITE_URL=http://127.0.0.1:3241 \
  bunx vite build --outDir ~/docker/agribid-perf/dist --emptyOutDir
```

## Order

```bash
node scripts/perf/fixtures.mjs ~/docker/agribid-perf/backup   # test data; replaces tables
node scripts/perf/auth.mjs                                    # sign the test users in
node scripts/perf/deposit.mjs off
node scripts/perf/audit.mjs --runs 3 --out full
node scripts/perf/deposit.mjs on
node scripts/perf/audit.mjs --runs 3 --deposit --out full-deposit   # the two deposit screens
node scripts/perf/deposit.mjs off
node scripts/perf/actions.mjs                                 # places real bids on the test backend
node scripts/perf/breakdown.mjs "Home" "Sales list"           # bytes and time for named screens
node scripts/perf/firstload.mjs                               # first-load files and bytes per route
node scripts/perf/report.mjs out.md out.html
node scripts/perf/timeline.mjs /dashboard/bids buyer          # requests and queries in order
```

- `fixtures.mjs` takes an unzipped backup with `lots`, `bids`, `watchlist` and `profiles`. It expects the two sales whose ids are at the top of the script.
- `report.mjs` needs a result for every screen, so run both audits first. It also reads the optional sets `rerun-reg`, `rerun-today` and `rerun-lots`, which replace earlier results.
- `report.mjs` writes only the screen tables. The actions table, "Where a first visit goes" and "Limits" in the committed results were added by hand.
- `actions.mjs` uses a new lot for each bid. Pass `--lot <next unused lot>` (it prints the number) or run `fixtures.mjs` again.
