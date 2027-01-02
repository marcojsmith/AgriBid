# Plan: white-label, open-source auction platform

Spec: [spec.md](./spec.md) · Decision: [ADR draft](../../../docs/decisions/0071-white-label.md) · Issue: #535 · Branch: `docs/white-label-track`

**Design approved (2026-12-29). New admin screens need an approved mockup (mobile first). Every production write, including saving AgriBid's brand values, and every Vercel setting needs the owner's explicit OK.** Questions and milestone reports go to the requesting coordinator thread.

## Models (owner, 2026-12-29)

Coordinator Sonnet 5.6, workers Sonnet 5.6, reviews Sonnet. Opus reviews only schema or data migrations, settings migrations, and anything touching money, VAT or bidding (plus WP1, as asked). Claude only. At most two workers across all AgriBid tracks.

## Work packages (in order, one PR each)

| #      | Package                                                                                                                                            | Review | Needs                   |
| ------ | -------------------------------------------------------------------------------------------------------------------------------------------------- | ------ | ----------------------- |
| WP1    | [x] Safety: remove the `admin@agribid.com` promotion; `setup:makeAdmin` (#660)                                                                     | Opus   |                         |
| WP2    | [~] Mockups, mobile first. **Branding and Logo approved**, locked in [`mockups/`](./mockups/README.md); Region, Categories, Setup not approved yet | none   | Owner approves them     |
| WP3    | [ ] Parity baseline                                                                                                                                | none   |                         |
| WP4    | [ ] Widening only: category switch, province, `national_id`, with compatible readers; restore rehearsal first. The rollback floor                  | Opus   |                         |
| WP5    | [ ] Brand settings and delivery (`/brand.js`, manifest, icons, robots, sitemap, previews, push); fallbacks = today                                 | Opus   | WP3                     |
| WP6    | [ ] Branding and Logo screens as locked: preview and part editors, crop, logo per place, text (closes #269, #265, #253); split if large            | Sonnet | WP2, WP5                |
| WP7    | [ ] Locale settings: money, tax label, regions, phone, ID, postcode, starter text                                                                  | Opus   | WP4, WP21b merged       |
| WP8    | [ ] Time zone, holidays, deadlines, quiet hours                                                                                                    | Opus   | WP7                     |
| WP9    | [ ] Region screen and setting locks                                                                                                                | Opus   | WP2, WP7, WP8           |
| WP10   | [ ] Neutral identifiers, reference prefix, webhook headers                                                                                         | Opus   | Ops B                   |
| WP11   | [ ] Categories without vehicle details: server gates, wizard, read pages                                                                           | Opus   | WP4                     |
| WP12   | [ ] **Second step:** own fields. Widening release, then editor and validation; wizard; lot pages, API and search                                   | Opus   | WP2, WP11, owner        |
| WP13   | [ ] **Second step:** own-field filters                                                                                                             | Sonnet | WP12                    |
| WP14   | [ ] Migration that saves live installs' locale and VAT rate; switch fallbacks to neutral; no-brand-in-code test                                    | Opus   | Ops C                   |
| WP15   | [ ] `setup:init`, setup checklist, `demo:load`, README, screenshots, deploy, backup and upgrade guides                                             | Sonnet | WP6, WP9, WP11, WP14    |
| WP15b  | [ ] Drafts for GitHub: description, topics, starter issues, #535 update (the owner applies them)                                                   | none   | WP15                    |
| WP16   | [ ] Release test (clean fork), upgrade rehearsal, final parity, docs sweep                                                                         | Sonnet | All                     |
| LAUNCH | [ ] New public repository with a clean first commit, then move the live site ([launch.md](./launch.md))                                            | Sonnet | All, owner at each step |
| IMP    | [x] Remove the WeBuyTractors importer, keep a generic demo re-dating tool (spec section 6, [brief](./importer-brief.md))                           | Opus   | WP2, ops A              |
| REN    | [ ] After IMP deploys: dry-run list of stored texts, owner sees it, then rename the demo seller to "Demo Machinery Seller" (reversible)            | Opus   | IMP, owner              |

## Owner ops (each needs the owner's explicit OK)

- **A, importer removal only:** read-only preflight from the import runbook on production.
- **B, before WP10 merges:** confirm whether any webhook receiver is connected.
- **C, before WP14 merges:** write AgriBid's brand (including its exact colour values), region and reference-prefix values into production; set `SITE_URL` in Vercel; confirm the public brand reader returns AgriBid's values; run the parity check.
- Closing #506 and removing old archives: waiting for the owner.

## Coordination

- VAT and settings files are shared with "Platform improvements coordinator 3". Agree the order before WP5, WP7 and WP8.
- The auction-page speed coordinator uses the same public brand reader (WP5).
- After PR #654 merges, briefs use `docs/changelog.d/` fragments and `bun run adr:new`; no hand-set versions.
- Verify in WP5 on a preview: edge caching of the brand files and the speed cost of `/brand.js`.

## Rules for every brief

- **Keep open tabs working (#665).** A tab opened before a deploy keeps calling the old backend. When you remove or change a public Convex function the web app calls, including its arguments or result shape, keep the old one working for one release and remove it in a later PR. Internal functions, and public ones no screen calls, can go straight away.

## Owner answers on logo, mockups and publishing (2026-12-29)

- Round one mockups: fine except the tabs. Round two (WP2b, Opus): two Branding directions and the Logo screen.
- **Owner's pick: direction B** ("I go with option b"): a site preview beside a short list, each part with its own editor, no tabs. **Branding and Logo are approved to build, in plan order only** (WP6 after WP5), from [`mockups/`](./mockups/README.md). WP6 tests the logo caps with wide, tall and square logos.
- **Region, Categories and Setup are not approved yet.** They are being redrawn in the same style; WP9, WP12 and the checklist screen in WP15 wait for that approval.
- Different logo images and sizes per place, phone against desktop (spec section 2).
- A new public repository replaces the rename ([launch.md](./launch.md)).
- "We Buy Tractors": rename to "Demo Machinery Seller" on the live site, as step REN after the importer removal is deployed: dry run listing every stored text before and after, shown to the owner first, then a reversible change with old values saved outside the repository.

## Sequencing calls (product manager, 2026-12-29; the owner can overrule)

- The vehicle-details switch ships first; own fields (WP12, WP13) are a second step and must be done before the track closes. The README claims them only once shipped.
- The setup checklist warns and asks for confirmation; the settlement warning is explicit.
- AgriBid's exact colours are hidden per-token values, protected on save and reset (spec section 2).
- WP2 (mockups) takes the worker slot straight after WP1: mobile first, phone and desktop, light and dark: theme editor, logo and icon crop, region, category settings (with room for own fields) and the setup checklist. The requesting coordinator gets the owner's approval.

Owner answers (2026-12-29): name `open-auction-platform`; importer removal approved, with the demo re-dating tool kept; #506 and the repository tidy approved (the requesting coordinator closes #506); the live admin and seller account check went to Platform coordinator 3.

**Order after WP2:** importer removal, then the tidy-up (TIDY, spec section 8), then the first brand steps (WP3 to WP5) while the owner reviews the mockups. One white-label worker at a time; the other slot belongs to auction-page speed. Tell the requesting coordinator when everything a rename needs is ready, including the README with screenshots.

WP1 brief: [wp1-brief.md](./wp1-brief.md).

## Mockup changes for the build briefs (2026-12-29)

1. Publish dialog: **Open checklist** is the main button, **Publish anyway** is secondary.
2. Use "Categories" in both the menu and the page title.
3. The "Second step" tag never ships, and the custom-fields section is hidden until fields are built.
4. Region: the line "The rate stays in Settings" links straight to the rate.

## Notes

- 2026-12-29 (IMP): demo sales are now picked by `auctions.demoRole`, not the `wbt:` seed id prefix. Deviation: `generateUploadUrl` moved to `photoBackfill`, and the importer-only `photoBackfill:listForSeeds` went with it. Kept literals: the `wbt:` prefix (`lib/demoData`) and the showroom sale copy (`lib/catalogueSaleCopy`). Ops A is the [demo preflight](../../../docs/runbooks/demo-data.md#deployment-preflight).
- 2026-12-29: design written by the coordinator; both worker slots were in use by other tracks.
- 2026-12-29: Opus plan review folded in. Declined: keeping the AgriBid pack as an example folder in the repository (contradicts the owner's decision).
- 2026-12-29: owner moved configuration into admin; hosted brand pack and locale variables dropped. Categories gained admin-defined fields. Importer removal put on hold; safety fix approved.
- 2026-12-29: second Opus review folded in (503 fallback, style block, exact-colour overrides, own fields as a second step) and the useful points of #506 (spec section 11).
