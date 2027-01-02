# DRAFT - Demo sales by mark

Date: 2026-12-29 | Status: Accepted

## Context

The WeBuyTractors importer is being removed; re-dating of demo sales stays. It picked sales by the `wbt:` prefix on `auctions.seedId`, a name tied to one company.

## Decision

The demo tool (`convex/demo.ts`) changes only sales with `auctions.demoRole` set, whatever their `seedId`. It still finds them through the `by_seedId` index, so a demo sale needs a `seedId`. Stored `wbt:` values stay as they are.

The removed `wbtDemo` function names are not kept as aliases: they are internal, and a read-only check of the scheduled jobs runs before the deploy.

## Consequences

No new index or data migration. A real sale is safe unless someone sets `demoRole` on it; no app function does. A later demo loader must set both `demoRole` and `seedId`. A job still queued under a removed name would fail and leave its sale partly processed.
