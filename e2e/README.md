# Browser test of a whole sale

One command runs the path of a sale through the real screens, unattended and from an empty database (#530):

```bash
bun run test:e2e
```

register → admin approves → seller lists → admin publishes → buyer bids → outbid → wins → pays → admin confirms → buyer collects.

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
5. Runs the steps in `full-path.mjs` in headless Chromium.
6. Removes the container, its data and the build.

The only things not done through the screens are first-time site setup: the first admin, the deposit switched off (as in production), one equipment category and the EFT bank details.

Options (`node e2e/run.mjs …`): `--headed` shows the browser; `--keep` leaves the backend running afterwards (the next run deletes it).

A failed step leaves a screenshot and an accessibility tree of every open page in `e2e/artifacts/` (git-ignored).

## Safety

`guard.mjs` refuses to run unless the backend addresses are plain HTTP on this machine (never ports 3230 or 3231, never a `duckdns.org` host), both Clerk keys are test keys, and the built app names only the test backend. `docker compose` is always called with `--project-name agribid-e2e`, without the shell's `COMPOSE_*`, `DOCKER_HOST` or `DOCKER_CONTEXT`, so it cannot delete another project's data. The addresses are fixed in the code; no environment variable can point the run elsewhere.

## Not covered

- Clerk's own sign-up and sign-in forms (registration here means registering to bid, after sign-in).
- The registration deposit, a reserve price, proxy bids, the closing timer and automatic settlement (the admin closes the sale).
- Email and push; the failure paths and load test of #530.
- Phone layouts: the run uses a 1280×900 window.
