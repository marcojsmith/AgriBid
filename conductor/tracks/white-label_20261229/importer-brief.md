# Importer removal brief: keep a generic demo re-dating tool

Worker: Claude Sonnet 5.6. Final review: Claude Opus (sale timing and demo-money exclusions). Owner approved 2026-12-29: remove WeBuyTractors, keep re-dating of demo sales.

## Goal

The WeBuyTractors importer is gone. What re-dates demo sales survives as a small generic demo tool with no WeBuyTractors names, **including the safety guards of #639**. It only ever touches sales marked as demo data (`auctions.demoRole` set), never real ones.

## Do, in this order

1. **Move first** into a neutral module (for example `convex/lib/demoData.ts`): `isDemoBidder`, the demo bidder ids and prefix (used by `lib/{invoices,lotPayments,accounting}.ts`, `auctions/settlement/outcomeNotices.ts`, `soldPrices.ts`), `isRetiredDemoLot` and the stored seed-id prefix (used by `lotSearch.ts`, `photoBackfill.ts`, `soldPrices.ts`), and `generateUploadUrl` (used by `scripts/lib/convexAdmin.ts`; move to `photoBackfill`). Behaviour unchanged, tests moved with it.
2. **Demo tool** (for example `convex/demo.ts`), from `convex/wbtDemo.ts` and the parts of `convex/lib/wbtImport.ts` it needs (`saleWindow`, `shiftTimestamp`, `planDemoBids`, `pickShowcaseLots`, `countLotImages`). Same guards, batching and cursors as today. It selects only sales with `demoRole` and refuses any other; a test shows a sale without `demoRole` (with or without real bids) is never changed. `seed:weeklyReset`, `seed:runSeed` and the `weekly_mock_data_reset` job call it; the job stays off by default.
3. **Remove** `convex/wbtImport.ts`, `convex/wbtDemo.ts`, `convex/lib/wbtImport.ts`, `scripts/import-wbt.ts`, `docs/runbooks/import-wbt.md`, their tests and the `tsconfig.node.json` entry. Move the still-true safety warnings and the deploy preflight into a short demo-data runbook, and fix every link to the old one (`git grep -i "import-wbt\|wbt"`). Regenerate `convex/_generated`.
4. **Keep:** `convex/lib/catalogueSaleCopy.ts`; schema fields `seedId`, `demoRole`, `demoOrder` and their indexes; every stored value on the live site, including `wbt:` seed ids (that literal may stay, with a comment, because live rows carry it). History in the changelog, ADRs and old tracks stays.
5. Update `README.md`, `docs/STATUS.md`, `docs/LESSONS.md`, the white-label track, and add ADR draft if a real choice was made. Add a changelog fragment (`bump: patch`) with an upgrade note on the preflight and on queued `wbtDemo` jobs.

## Live facts (read-only check, 29 December)

- Weekly reload off (nothing stored, default off), nothing queued, last run 24 November. `ALLOW_DEV_ADMIN_PROMOTION` unset; no `admin@agribid.com` profile.
- Two kinds of demo seller exist: the sample sellers (the mock seller's id is `mock-seller`) and the importer's `wbt-seller`, which owns the imported demo lots. The tool must work for both and never change a lot's seller; test both. Removing the importer must not orphan those lots: the `wbt-seller` profile and its slug stay, and the literal may stay in the neutral module.
- The public name "We Buy Tractors" lives in stored data (that profile, imported sale text) and in `catalogueSaleCopy`. Do not rename anything stored. Neutralise it in code-only fixtures such as `src/pages/DesignSystemPayouts.tsx`.

## Open tabs

**Keep open tabs working (#665).** A tab opened before a deploy keeps calling the old backend. When you remove or change a public Convex function the web app calls, including its arguments or result shape, keep the old one working for one release and remove it in a later PR. Internal functions, and public ones no screen calls, can go straight away. The importer functions are internal; confirm that for everything you remove or change, and report any public one.

## Boundaries

No deployment, no live reads or writes. Do not change retiming behaviour beyond what is listed: report any hazard you notice instead of fixing it. Do not change invoice, payment or accounting rules.

Queued jobs: removing `wbtDemo` would fail any job still queued under that name. The coordinator runs the read-only preflight just before the deploy; say in your report exactly what must be checked.

## Done

`bun run test --run` on the changed test files, lint, type-check, build and `release:check` pass under the machine lock; report `bun run test:real-backend` as run or not. No file, function or user-visible text says WeBuyTractors or `wbt` except the kept literals (list them). PR against main; do not merge or spawn a reviewer. End with `DONE IMPORTER: PR <url>, head <SHA>, checks, kept literals, preflight checklist, open questions` to the coordinator.

**Releases are automatic:** merging may deploy. The coordinator merges only after the preflight.
