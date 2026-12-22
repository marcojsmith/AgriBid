# 0028 - Route home link previews before the static index

Date: 2026-12-19 | Status: Accepted

## Context

The D7 home preview describes the live or upcoming sale. Vercel's filesystem check serves the static index at `/` before the crawler rewrite gets a chance to run.

## Decision

Use Vercel's ordered `routes` to match allowlisted preview crawlers at `/` before the filesystem check. Serve browser and search crawler requests from the static index. Keep filesystem routes ahead of lot, sale and generic fallback routing so named functions and assets stay directly reachable.

## Consequences

Crawler metadata, `/` and the SPA fallback send `Vary: User-Agent` (a direct `/index.html` request does not). Lot and sale routes capture only id-shaped segments, because `routes` pastes captures into the destination as raw text. The generic crawler route's `$1` capture is unrestricted and relies on `safePath` and on `searchParams.get` returning the first value. Unknown `/api` paths and missing `/assets` files return 404 instead of the SPA. Keep the short shared cache for crawler metadata and the existing versioned image cache. The browser redirect from the share function uses `no-store`.
