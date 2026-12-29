# Plan: white-label, open-source auction platform

Spec: [spec.md](./spec.md) · Decision: [ADR draft](../../../docs/decisions/draft-white-label.md) · Issue: #535 · Branch: `docs/white-label-track`

**Not approved. Build nothing until the owner approves.**

## Models (owner, 2026-12-29)

Coordinator Sonnet 5.6, workers Sonnet 5.6, reviews Sonnet. Opus reviews only schema or data migrations, settings migrations, and anything touching money, VAT or bidding. Claude only. At most two workers across all AgriBid tracks.

## Work packages (in order, one PR each)

| #    | Package                                                                                                           | Review | Needs             |
| ---- | ----------------------------------------------------------------------------------------------------------------- | ------ | ----------------- |
| WP1  | [ ] Fork safety: remove the `admin@agribid.com` promotion, replace the open admin switch with `setup:makeAdmin`   | Sonnet | Approval          |
| WP2  | [ ] Move demo helpers to a neutral module, then remove the WeBuyTractors importer and showcase reset              | Opus   | Ops A             |
| WP3  | [ ] Capture the parity baseline                                                                                   | none   |                   |
| WP4  | [ ] Brand folder, prebuild pack script, brand copy, SEO, manifest, share images; AgriBid still the default        | Sonnet | WP3               |
| WP5  | [ ] Neutral identifiers, reference prefix, webhook headers                                                        | Opus   | Ops B             |
| WP6  | [ ] Make the brand default neutral (name, colours, icons) with the no-brand-in-code test                          | Sonnet | Ops C and parity  |
| WP7  | [ ] Widening only: `listingProfile`, province, `national_id`, validators. Deploys alone; it is the rollback floor | Opus   |                   |
| WP8  | [ ] Locale presets: money, tax label, regions, phone, ID, postcode, starter text (default `za`)                   | Opus   | WP7, WP21b merged |
| WP9  | [ ] Locale presets: time zone, holidays, deadlines and quiet hours (default `za`)                                 | Opus   | WP8               |
| WP10 | [ ] `general` listing profile (split into server and screens)                                                     | Opus   | WP7               |
| WP11 | [ ] Switch the locale default to `generic`                                                                        | Opus   | Ops D             |
| WP12 | [ ] `setup:init`, `demo:load`, README, screenshots, quick start, deploy guide, repository tidy                    | Sonnet | WP6, WP10, WP11   |
| WP13 | [ ] Final parity check, clean-clone walkthrough, docs sweep                                                       | Sonnet | All               |

The README comes after the locale and listing work, so it only claims what works.

## Owner ops (the coordinator does these after the owner's OK)

- **A, before WP2 deploys:** the import runbook's full read-only preflight on production; weekly reset switch off; repeat just before the deploy.
- **B, before WP5 merges:** set `REFERENCE_PREFIX=AB` on production Convex. Confirm whether any webhook receiver is connected.
- **C, before WP6 merges:** create the brand pack repository from the WP4 files; set `BRAND_PACK_URL`, `VITE_SITE_URL` and `SITE_URL` in Vercel (production and preview); deploy; run the parity check. Check `business.name` in Admin.
- **D, before WP11 merges:** set `LOCALE=za` on production Convex and `VITE_LOCALE=za` in Vercel; save the VAT rate in Admin; confirm both sides report `za`.
- **After approval, any time:** the owner renames the repository and sets its description and topics.

## Coordination

- VAT and settings files are shared with "Platform improvements coordinator 3". Agree the order before WP2, WP7 and WP8.
- After PR #654 merges, briefs use `docs/changelog.d/` fragments and `bun run adr:new`; no hand-set versions.
- Verify in WP4, on a preview share image, that files written by the prebuild reach Vercel's `api/` functions (the Convex CLI already runs the build before pushing functions).

## Owner decisions

1. Approve this plan in place of PR #506.
2. Listing kinds: two (`machinery`, `general`), no custom fields yet.
3. AgriBid brand pack: a small separate public repository.
4. Importer removal: live sample sales stay but can no longer be re-timed.
5. Repository tidy as in spec section 8.
6. WP1 first, since it protects the live site too.
7. Repository name.

## Notes

- 2026-12-29: design written by the coordinator; both worker slots were in use by other tracks.
- 2026-12-29: Opus plan review folded in. Declined: keeping the AgriBid pack as an example folder in the repository (contradicts the owner's decision).
