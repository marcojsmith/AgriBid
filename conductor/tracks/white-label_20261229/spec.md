# Spec: white-label, open-source auction platform

Status: **draft, waiting for owner approval.** Nothing here is built yet. Surveyed on `main` at `e821c506`. Replaces the unapproved plan in PR #506 (issue #535).

## Goal

Someone searching for an open-source auction platform can find this repository and run it with their own accounts. The live AgriBid site and its domain look exactly as they do now.

## Scope

- In: brand, domain, theme, icons, SEO, docs; locale (currency, tax, regions, phone, ID, time zone, holidays); asset model; removing the WeBuyTractors importer.
- Out: multi-tenancy, several currencies in one install, plugin systems, a theme editor, custom fields per category, translation into other languages, rewriting git history.

## 1. Repository and deployment

| Value                                                                           | Home                                         | Why there                                              |
| ------------------------------------------------------------------------------- | -------------------------------------------- | ------------------------------------------------------ |
| Name, tagline, home and SEO copy, footer credit, browser and share-card colours | `brand/brand.json`                           | HTML, manifest and share cards need them at build time |
| Colour and font overrides                                                       | `brand/theme.css`                            | Plain CSS over the existing tokens                     |
| Icons                                                                           | `public/`                                    | Same file names as today                               |
| Domain                                                                          | `VITE_SITE_URL` and `SITE_URL` (Vercel)      | Already exist                                          |
| Locale preset                                                                   | `LOCALE` (Convex) and `VITE_LOCALE` (Vercel) | Convex and the web app are separate builds             |
| Payment and ticket reference prefix                                             | `REFERENCE_PREFIX` (Convex)                  | Generated on the server                                |
| Company details (legal name, VAT number, address, contacts)                     | Existing `business.*` admin settings         | Already editable, and server messages can read them    |
| Fee rates, increments, deposit, bank details                                    | Existing admin settings                      | Unchanged                                              |

The repository ships a neutral `brand/` folder. A deployment may set `BRAND_PACK_URL` to an archive of its own `brand.json`, `theme.css` and icons. A prebuild script downloads it, copies only those known file names over the defaults and **fails the build** if the download or a file is bad, so a branded site can never quietly ship neutral. The URL names a commit, so builds are repeatable. No new settings screen. `robots.txt`, the service worker's fallback title and the build's fallback domain become part of the generated or neutral files too.

The pack is deliberately not an example folder inside this repository: the owner decided the AgriBid brand lives outside it. The plan review suggested otherwise because a download can fail a deploy; pinning a commit and failing loudly is the accepted cost.

The AgriBid pack lives in its own small repository.

The app name keeps today's rule: `business.name` if set, otherwise the brand name. Server messages use `business.name` with a neutral fallback.

## 2. Theme

- `src/index.css` gets neutral colour values. AgriBid's `theme.css` is a copy of today's light and dark token values, so parity does not depend on picking colours again.
- `theme.css` is imported after `index.css` and uses the same selectors (`:root`, `@media screen { .dark }`).
- Inter and Lora stay as the bundled fonts, including in share images. A pack may change the font variables for the web app; share-image fonts are not configurable.
- The wordmark is text, so there is no logo upload. The favicon and app icons are the logo.
- Share images take their colours and wordmark from `brand.json`; the brand is added to the image cache key.
- A test fails if brand names or brand colour codes appear in application code.

## 3. Locale

Two presets as plain TypeScript data in `convex/lib/locale/`: `za` and `generic`. The files read no environment variables; Convex, the web app and `api/` each select a preset at their own entry point, and an unknown value is an error.

The default stays `za` until the last step of the rollout, then becomes `generic` in its own PR. A wrong default would otherwise shift pay-by dates, quiet hours, typed sale times and the VAT rate on the live site.

| Item            | `za` (today's behaviour, unchanged)  | `generic`                                |
| --------------- | ------------------------------------ | ---------------------------------------- |
| Money           | `R`, space groups, comma decimals    | `$`, comma groups, point decimals        |
| Tax             | VAT, 15%, South African number check | "Tax", 0%, free-form number              |
| Time zone       | `Africa/Johannesburg`                | `UTC`                                    |
| Holidays        | South African calendar               | Weekends only, plus the admin's dates    |
| Regions         | Nine provinces                       | None; the region field is hidden         |
| Phone           | `+27` rules                          | Any international number                 |
| ID and postcode | SA ID, passport; 4 digits            | National ID or passport; free-form       |
| Starter text    | POPIA, PAIA, CPA templates and FAQ   | Neutral templates that say to get advice |

- Money formatting stays deterministic string building, driven by preset data, as `src/lib/currency.ts` does now for server and browser consistency. Time zones use one helper over `Intl` with the preset's IANA zone. It converts both ways (display, and typed local time to UTC), handles daylight saving, and business days are counted in calendar days, not 24-hour steps.
- Fee rates are admin settings, not locale.
- One currency per install. Bids stay in whole units. Changing the preset after money records exist is unsupported and documented as such.
- Schema changes are widening only: `province` from a fixed list to an optional checked string (collection address, its decryption and formatting, the account fallback and `transportQuotes.deliveryProvince` follow), postcode rules from the preset, and `national_id` added to the ID type.
- VAT invoices (#533) keep their behaviour. Only the tax label and number check move into the preset, after WP21b merges, agreed with its coordinator.

**Order of rollout:** AgriBid gets `LOCALE=za` and `VITE_LOCALE=za`, and an explicitly stored VAT rate, and both sides are confirmed to report `za` before the default changes. Changing `LOCALE` on Convex needs no code push; manual `convex deploy` runs skip the prebuild, so server locale must never depend on it.

## 4. Asset model

One optional field on `equipmentCategories`: `listingProfile`, either `machinery` or `general`. **Absent means `machinery`**, so no live data changes and no backfill.

- `machinery` (vehicles, plant, farm equipment): exactly today. Make, model, year, hours, specs, condition checklist, eight named photo shots.
- `general` (anything else): seller types a title and description and uploads photos, with a minimum count and no named shots. Machinery fields are hidden and stored as `""` and `0`, which the code already treats as unknown.

Work this needs:

- **Server gates:** `sendLotForApproval` loads the category first, then branches both the required fields and the photo rules. Today it always requires make, model, year and eight named shots, and unnamed photos are capped at 6 while the minimum is 8, so the `general` cap must be above the largest allowed minimum.
- **Sell wizard:** photos come before category today. Ask for the category first **only when an active `general` category exists**, so AgriBid's flow is unchanged. Add title and description inputs and an "add photo" tile, and send and return both fields on every draft save and resume (`getMyDraft` returns no description today, and a missing title is rebuilt as `""`).
- **Buyer page:** a description section for `general` lots only.
- **Category changes:** one shared clean-up on draft saves; `updateLot` and `adminUpdateLot` refuse to move a submitted lot between profiles.
- **Admin:** choose the profile when adding or editing a category; lot review and the lot list stop showing hours and "8 required" for `general` lots.
- **Elsewhere:** checklist optional on create; make, year and hours filters, saved-search fields and make/model wording hidden when no active category is `machinery`; lot SEO drops the empty brand and farm wording; sold-price history never lists lots without make and model, so it is hidden for them.

Read pages show whatever values a lot has, so changing a category never hides old data. The public API keeps its shape (`make`, `model` are `""`; `year`, `operatingHours` are `null`). `getCategories` returns named fields and accepts the new one. Table and index names keep the word "equipment"; renaming them is a risky migration that users would never see.

**Rollback:** once a category stores `listingProfile` (or a lot has no province, or a user `national_id`), older code cannot be deployed. So the wider schema and validators ship alone first, and that release is the oldest one to roll back to.

Agriculture becomes example seed data (categories and makes such as John Deere), used by the example setup, not by the application code. AgriBid's catalogue is already in its database.

Rejected: custom fields per category (new storage, filtering and API work, worth doing only when someone needs it); a switch per field (more settings, more untested combinations); one install-wide kind (rules out mixed sales).

## 5. Identifiers and migrations

| Identifier                                                     | Plan                                                                                                                                            |
| -------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `agribid-theme`, admin menu, inbox visit and watch-prompt keys | New neutral keys; read the old key once and copy it. The inline script in `index.html` does too                                                 |
| Session keys and the in-page push event                        | Rename                                                                                                                                          |
| Sign-in and push subscriptions                                 | Not affected: Clerk, the service worker path and the VAPID keys do not change                                                                   |
| Payment reference `AB-`, ticket `ABH-`                         | New references use `REFERENCE_PREFIX`; AgriBid sets `AB`. Stored ones never change, and old tickets without one keep the built-in `ABH-L…` form |
| API key prefix `abk_`                                          | Keep: renaming rejects issued keys                                                                                                              |
| Webhook headers `X-AgriBid-*`                                  | Rename to `X-Auction-*`. If a receiver is connected, send both for one release                                                                  |
| Export file names, demo e-mail addresses                       | Neutral                                                                                                                                         |
| `auctions.seedId`, `lots.seedId`, demo fields                  | Stay in the schema; live records use them                                                                                                       |

## 6. Removing the importer

Remove the importer, its retiming jobs, the weekly showcase reset, its runbook, scripts and tests. Move to a neutral module **first**: the demo-bidder check (keeps demo money out of invoices, payments and accounts), the demo-lot prefix test used by sold prices and photo backfill, and the upload-link function the backfill borrows. Keep `catalogueSaleCopy`, which rewrites old imported sale titles on public pages and invoices, until an approved data fix.

Consequences: live imported lots and photos stay, but their sales can no longer be re-timed. Before deploying, run the full preflight in the import runbook on production (nothing queued or running, no half-moved sale), stop new scheduling, and check again just before the deploy (read-only, needs the owner's OK). This also ends the `demo-retiming-integrity` track.

## 7. Safety for people who fork

Found in the survey, and relevant to the live site too:

- Seeding promotes whoever holds `admin@agribid.com` to administrator. Remove it.
- `admin_debug.promoteToAdmin` is callable by anyone while `ALLOW_DEV_ADMIN_PROMOTION` is set. Replace it with an internal `setup:makeAdmin`, run from the command line by whoever controls the deployment.
- Add `setup:init` for an empty database: starter categories and the registration deposit switched off (it is on by default with no bank details). Running it twice changes nothing.
- Add `demo:load`: a few made-up lots, for trying it out and for screenshots. It refuses to run on production.

## 8. What stays in the repository

Keep: code, tests, setup and deploy guides, architecture docs, decisions, changelog, contributing, security policy and the working notes (status, lessons, tracks).

Remove: `conductor/archive`, `docs/archive`, finished mockup files, importer material, and duplicate agent-tool folders (`.agent`, `.gemini`) if unused. Strip personal machine details (host names, the owner's server address) from `AGENTS.md`, status and runbooks into untracked local notes. Git history keeps the old files.

## 9. Being found

- README, in order: one-line pitch ("open-source real-time auction platform"), screenshots, features, quick start, deploy guide, configure your brand and locale, AgriBid as a live example, licence.
- Quick start: needs free Convex and Clerk accounts, so aim for one page and two setup commands. Claim a time only after someone has timed a clean run.
- Description: "Open-source real-time auction platform: timed online auctions with live and proxy bidding, reserves, seller listings and an admin dashboard. React, Convex, Clerk."
- Topics: `auction`, `auction-platform`, `online-auction`, `auction-software`, `bidding`, `marketplace`, `real-time`, `white-label`, `react`, `typescript`, `convex`, `clerk`.
- Name ideas (availability not checked):

  | Name                    | Reason                             |
  | ----------------------- | ---------------------------------- |
  | `open-auction-platform` | Matches what people search for     |
  | `openbid`               | Short and clear                    |
  | `open-gavel`            | Memorable, still says auction      |
  | `lotline`               | Distinctive, needs the description |
  | `bidstack`              | Short; says less about open source |

- A rename: GitHub forwards old links and `git` addresses (never create a new repository under the old name, which stops that). Afterwards check the Vercel Git connection, update local remotes and the T3 project, and fix badges and doc links.

## 10. Visual parity

1. Before the first brand change: run `main` against a local throwaway backend with fixed data and capture home, a lot, a sale, dashboard and admin at phone and desktop, light and dark. Also capture the public live pages (read-only).
2. After each brand change: same build with the AgriBid pack, same data, compare image by image. Also compare page titles, meta tags, manifest and a share image.
3. After deploy: compare the public live pages. Signing in on production creates records, so the owner checks dashboard and admin there.

## Acceptance criteria

- [ ] The live site matches its baseline, and existing users keep sign-in, theme choice and push.
- [ ] A fresh clone with no brand or locale settings shows no AgriBid, WeBuyTractors or South African wording.
- [ ] Someone new follows the README to a completed test sale with their own accounts.
- [ ] A `general` lot can be listed, bid on and sold; a `machinery` lot behaves as before.
- [ ] The `za` preset produces the same money, date and deadline results as today (tests).

## Open questions

See the decisions in [`plan.md`](./plan.md#owner-decisions).
