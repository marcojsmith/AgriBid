---
bump: patch
---

- **WeBuyTractors importer removed (part of #535).** The import script, its functions and its runbook are gone. A small [demo data tool](runbooks/demo-data.md) still re-dates sales marked as demo data (`auctions.demoRole`) and never changes any other sale.
  - **Upgrade notes.**
    - Before deploying, run the [demo preflight](runbooks/demo-data.md#deployment-preflight): no `wbtDemo` job may be pending or running.
    - `scripts/backfill-photo-sizes.ts` from an older checkout no longer works with the new backend; run it from the current one.
