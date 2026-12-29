# Spec: white-label, open-source auction platform

Status: **approved design (owner approved the redesign in outline, 2026-12-29).** Nothing is built yet. Surveyed on `main` at `e821c506`. Supersedes the unapproved plan in PR #506 (issue #535; see section 11; closing #506 is still open). Builds on #269 (theming settings, previously "not now"), #265 (logo and share image) and #253 (icon upload and cropping).

## Goal

Someone searching for an open-source auction platform can find this repository and run it with their own accounts. The live AgriBid site and its domain look exactly as they do now.

## Scope

- In: brand, theme, icons, SEO text, contact details, locale (currency, tax, regions, phone, ID, time zone, holidays), fees and categories with their fields, all edited in admin; docs; fork safety.
- Out: multi-tenancy, several currencies in one install, plugin systems, a full token editor, uploading fonts, translation, rewriting git history.

## 1. What is configured where

Everything editable lives in the Convex database and is edited in admin. **The AgriBid values live in AgriBid's production database, not in the repository.** The repository ships neutral defaults.

| Admin screen | Holds                                                                                                                                                                            |
| ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Branding     | Name, short name, tagline, logo per place (otherwise the name as text), icons, colours, font choice, corner radius, SEO and share text, home headline, footer credit             |
| Region       | Currency and number format, tax name, time zone, regions, phone country, country profile (ID, postcode and phone checks, holiday calendar, starter legal text), reference prefix |
| Existing     | Company and contact details, VAT number, tax rate, fees, increments, deposit, bank details, holiday exceptions, legal pages, FAQ                                                 |
| Categories   | Each category's fields (section 4)                                                                                                                                               |

The owner's "show sold lots on seller pages" switch already shipped (#593, `sellerPagesShowSoldLots`) and stays in the existing platform settings; nothing here duplicates it.

### Environment variables that remain

| Variable                                                 | Where                   | Why it cannot be an admin setting                                                       |
| -------------------------------------------------------- | ----------------------- | --------------------------------------------------------------------------------------- |
| `VITE_CONVEX_URL`, `VITE_CONVEX_SITE_URL`                | Web build               | How to reach the database at all                                                        |
| `VITE_CLERK_PUBLISHABLE_KEY`, `CLERK_JWT_ISSUER_DOMAIN`  | Web, Convex             | Needed before anyone can sign in                                                        |
| `SITE_URL`                                               | Web build and functions | The public address is needed while building and serving pages; replaces `VITE_SITE_URL` |
| `ALLOWED_ORIGINS`                                        | Convex                  | A security boundary an admin account must not be able to widen                          |
| `PII_ENCRYPTION_KEY`, `DOCUMENT_ENCRYPTION_KEY`          | Convex                  | Secrets                                                                                 |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | Convex                  | Secrets for push messages (optional)                                                    |
| `APP_ENV`, `SEED_SECRET`                                 | Convex                  | Says this is production; protects seeding                                               |
| `CONVEX_DEPLOY_KEY` or self-hosted URL and admin key     | Web host                | Deploy credentials                                                                      |
| `ALLOW_*`, `TAILSCALE_CERT_NAME`                         | Local only              | Development switches                                                                    |

## 2. Theme editor

Part of the Branding screen, deliberately small (#269, #265, #253).

**Approved design (owner, 2026-12-29):** a large site preview (desktop and phone, with a **Show dark** button) beside a short list of parts. Each part opens its own editor with Cancel and Save. No tabs or boxed switchers. The Branding and Logo screens are locked in [`mockups/`](./mockups/README.md) and may be built in plan order only. Region, Categories and Setup are **not** approved yet.

- Three light colours: brand, accent (the `--secondary` token, not the pale `--accent`) and page background. Dark colours are derived, with optional overrides for the same three.
- One function derives the brand and neutral tokens: hue from an input, fixed lightness for soft, hero, muted, border and text tokens, capped saturation for neutrals, button text chosen by contrast. Tests run extreme colours for contrast. Status, success, warning, error, watch, chip, overlay, toast and chart colours stay fixed.
- **Exact parity:** today's tokens use more hues than three inputs can produce. So the saved theme may also hold per-token values, set from the command line and not shown in the editor. AgriBid's database holds today's exact values. They are kept unless a colour is actually changed: saving the editor with unchanged colours never overwrites them. Changing a colour drops them, after a confirmation.
- **Reset and undo:** reset asks for confirmation (on a live site it replaces the whole look), and the previous theme is kept so one click restores it, hidden values included.
- Colours are **stored as three bounded, finite numbers (hue, saturation, lightness), never as CSS text**, and the server rejects anything else. Generated output is one `<style>` block (`:root`, then `@media screen { .dark }`), never inline styles, which would break dark mode and printing. The browser-bar colour in `src/lib/theme.ts` and `index.html` follows the brand.
- Fonts: Inter with Lora (today), Inter only, or the device's own. No uploads. Only the chosen files are loaded. Corner radius: three choices.
- **Logo per place (owner, 2026-12-29).** One required image, the square mark: browser tab, phone and install icons. Optional images, each with an optional dark version, for the desktop header, phone header, footer, link previews, and invoices and statements. A place without its own image uses the desktop header logo, then the square mark with the site name. Before any image is uploaded, the name shows as text. The site name can be hidden when the logo contains it; it stays as alternative text.
- **Logo sizes:** small, medium or large per place, with separate desktop and phone values where a place appears on both. Header caps are 40 px high by 220 px wide on desktop and 32 by 140 px on phones: starting values, to be tested in the build with wide, tall and square logos. The header never gets taller. Images have a fixed width and height so nothing jumps, and the smallest suitable file is served.
- No logo on the sign-in page and no separately uploaded share image; link previews keep their generated picture, with the logo on it.
- Uploads: the square mark can be any size; pan and zoom it in a square crop, preview every size, then confirm. PNG, JPEG or WebP only, never SVG. The server decodes and re-encodes each image (`sharp`, to be proven on the self-hosted backend), and only checked storage IDs are accepted, never URLs. An optional second tab icon for dark mode keeps what `favicon.svg` does today.
- Live preview in light and dark, a contrast check that warns before saving low-contrast choices, and "reset to default".

## 3. How saved settings reach pages

One public reader, `getPublicBrand`, returns only public values (name, text, colours, font, radius, image URLs, locale display rules, a version number). Everything outside the React app uses it through one Vercel function module.

| Consumer                           | How                                                                                                |
| ---------------------------------- | -------------------------------------------------------------------------------------------------- |
| First paint (browsers)             | `/brand.js`, a small script in the page head: writes the style block, font preload, title and meta |
| React app                          | Starts from the same values, then follows the live query, so admin changes show at once            |
| Manifest, icons                    | One function behind the same paths, routed before static files; the files in `public/` are deleted |
| `robots.txt`, sitemap              | `robots.txt` written at build time from `SITE_URL`; the sitemap stays a function                   |
| Link previews and share images     | `api/share` and `api/og` read it per request; the version joins the image cache key                |
| Push messages                      | The server puts the name in the message. `sw.js` keeps a neutral fallback                          |
| Server messages, exports, invoices | Convex reads the settings directly                                                                 |

- **No flash.** `/brand.js` is a blocking script served from the edge cache, found by the browser alongside the stylesheet, so it adds no request in series. `index.html` itself holds no brand. A tiny inline script first applies the copy the browser saved last time.
- **Conditions agreed with the page-speed work:** test whether a returning visitor with a saved copy can skip blocking (apply it inline, fetch the fresh one without waiting). The delivery package passes only if first paint of the lot page on the throttled phone profile, on an edge hit, costs no more than about 0.2 s over the build before it (edge miss measured too); otherwise revisit, including writing the brand in at build time.
- **Freshness.** `max-age=0, s-maxage=60, stale-while-revalidate`: an admin save reaches new page loads within about a minute on a busy site; the first load after a quiet spell may get the previous copy once. A version number is in the data and the share-image key.
- **When settings cannot be read** (the function gives the Convex read at most 1 second): the function answers **503, never a neutral 200**, which would overwrite the good cached copy. The edge keeps serving its last good copy, a returning browser uses its saved copy, and only otherwise do neutral defaults show. The page always renders.
- **Local development:** `vite dev` and `preview` do not run `api/`, so a small dev middleware serves the same paths.
- Installed app icons may never update on iOS; do not promise it. The manifest's identity fields do not change.
- If the speed measurements show the blocking script costs too much, the alternative is writing the brand into `index.html` at build time, at the price of changes waiting for the next deploy.

## 3a. Locale and locks

Locale is stored settings, read by Convex per request, by functions per request and by the app from the values above. Formatting functions take the locale as a parameter or from a store filled before first render; none reads an environment variable.

- Two country profiles supply what cannot be typed into a form: **South Africa** (today: SA ID and passport checks, `+27`, 4-digit postcodes, holiday calendar, POPIA, PAIA and CPA starter text) and **International** (national ID or passport, any phone number, free postcodes, weekends only, neutral starter text). Choosing one fills the other fields; currency, tax name, time zone and regions stay editable.
- Money formatting stays deterministic string building from the stored symbol and separators. Time zones use one helper over `Intl` with an IANA zone, converting both ways, handling daylight saving, and counting business days as calendar days.
- One currency per install; bids stay whole units.
- Schema changes are widening only: `province` to an optional checked string (collection address, its decryption and formatting, account fallback and `transportQuotes.deliveryProvince` follow) and `national_id`.
- Issued invoices never change. Whether they store the tax label must be checked and, if not, stored before the label can be edited. VAT invoice behaviour (#533) is otherwise unchanged and agreed with its coordinator.

### Settings that lock

"Live data" means any bid, lot payment, lot fee, registration deposit, invoice or payout exists. The server enforces these; the screen explains them. Saving the value already in effect is always allowed.

| Setting                         | Before live data                              | With live data                                                          |
| ------------------------------- | --------------------------------------------- | ----------------------------------------------------------------------- |
| Currency                        | Confirm if lots exist (amounts not converted) | **Locked**                                                              |
| Time zone, country profile      | Free                                          | Refused while a sale is open or scheduled; otherwise typed confirmation |
| Tax name, tax rate              | Free                                          | Confirm; past records keep their stored values                          |
| Regions                         | Free                                          | Rename or add; a region in use cannot be removed                        |
| Phone country, holiday calendar | Free                                          | Confirm; affects new input and new deadlines only                       |
| Reference prefix                | Free                                          | Confirm; new references only                                            |

Stored closing times and pay-by dates never move when a setting changes. Before the fallbacks turn neutral, a one-time migration saves the current locale and VAT rate on any install that already has live data.

## 4. Categories and their fields

Two things per category, both edited in admin:

1. **Vehicle and machinery details** (a switch; absent means on, so nothing changes for live data): make, model, year, hours, machine specs, condition checklist and the named photo shots, exactly as today. Off: the seller types a title and description and uploads photos, with a minimum count.
2. **Own fields** (up to 12, **second step**, see below): label, type (text, number, choice, yes/no), required, shown in filters, optional unit and choices.

Storage: `equipmentCategories.vehicleDetails` (optional boolean), later `fields` (optional list) and `lots.attributes` (optional record of field key to value). Keys are generated by the server (a letter, then letters, digits, underscores); choices are stored by key. **Fields and choices are never deleted, only retired; type and unit never change; the switch locks once the category has lots.** So old lots always display correctly without versioned definitions. "Required" is checked only when a lot is sent for approval. Values of retired fields are kept on save.

Filters: choice and yes/no match a value; number takes a range (and must exclude lots without the value, both in the query and in `matchesLotFilter`). Shown only once a category is chosen, applied in the same browse query, keys checked on the server; pages can be sparse (ADR 0047). Search indexes cannot filter on these keys, so with a search term the filter runs after the result cap and can miss matches; say so in the screen. Sale pages do not get own-field filters at first. Text fields are not filters; their values go into the search text ahead of the description. Saved searches do not store own-field filters at first, so saving is disabled while one is active.

**Cost:** two fixed kinds (the switch) are about 2 packages; own fields add about 4 (editor and validation; sell wizard and drafts; lot pages, API and search; filters). The main risk is a value silently dropped on one of the many write paths (new draft, resume, seller and admin edit, lot reads). Recommendation: **ship the switch first, then own fields as a second step** (decided 2026-12-29). Own fields stay in scope and must be finished before the track closes. The README does not claim them until they ship.

Work needed for switch-off categories:

- **Server gates:** `sendLotForApproval` loads the category first, then branches required fields and photo rules. Today it always requires make, model, year and eight named shots, and unnamed photos are capped at 6 while the minimum is 8, so the cap must exceed the largest minimum.
- **Sell wizard:** photos come before category today. Ask for the category first **only when an active category has the switch off or own fields**, so AgriBid's flow is unchanged. Title and description inputs and an "add photo" tile, returned on every draft save and resume (`getMyDraft` returns no description; a missing title is rebuilt as `""`).
- **Category changes:** one shared clean-up on draft saves; admin updates refuse to move a submitted lot between categories with different settings.
- **Read pages:** description and own fields on the lot page and admin review; no "0 hrs" or "8 required"; make, year and hours filters hidden when no active category has the switch on; lot SEO without farm wording; sold-price history hidden for lots without make and model.

The public API keeps its shape (`""` and `null` when unused) and, with own fields, adds `attributes` with key, label, value and unit. Webhooks and accounting exports do not change. Share previews drop the make and model wording for lots without it. Table names keep "equipment"; renaming is risk without user benefit. Agriculture is example seed data only.

**Rollback:** once any row uses a new field, older code cannot deploy. Each widening of the schema therefore ships alone first, with readers that understand the new data, and that release is the oldest one to roll back to. Before the first one, rehearse a backup and restore, including files and encryption keys, on a throwaway backend. Stop on any money or identity difference.

## 5. Identifiers and migrations

| Identifier                                                  | Plan                                                                                                                  |
| ----------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `agribid-theme`, admin menu, inbox visit, watch-prompt keys | Neutral keys; read the old key once and copy it                                                                       |
| Session keys, in-page push event                            | Rename                                                                                                                |
| Sign-in and push subscriptions                              | Not affected: Clerk, service worker path and VAPID keys do not change                                                 |
| Payment `AB-`, ticket `ABH-`                                | New references use the stored prefix (AgriBid: `AB`). Stored ones never change; old tickets without one keep `ABH-L…` |
| API key prefix `abk_`                                       | Keep: renaming rejects issued keys                                                                                    |
| Webhook headers `X-AgriBid-*`                               | Rename to `X-Auction-*`; if a receiver is connected, send both for one release                                        |
| Export file names, demo e-mail addresses                    | Neutral                                                                                                               |
| `seedId` and demo fields                                    | Stay; live records use them                                                                                           |

**AgriBid's values** are written into its production database once (with the owner's OK), from a file kept outside the repository, before any default turns neutral. Until then the code's fallbacks equal today's behaviour.

## 6. Removing the importer, keeping a demo re-dating tool

Owner, 2026-12-29: remove WeBuyTractors, keep the re-dating of demo sales. It becomes a small generic demo tool with no WeBuyTractors names, keeping #639's safety guards, that only ever touches sales marked as demo data.

Move to a neutral module first: the demo-bidder check (keeps demo money out of invoices, payments and accounts), the demo-lot prefix test, and the upload-link function the photo backfill borrows. Keep `catalogueSaleCopy`, live demo lots and bids, and stored `wbt:` seed ids. Detail: [importer brief](./importer-brief.md).

Before the deploy, run the read-only preflight on production (nothing queued or running under the old names, no half-moved sale). Any live change needs the owner's OK first.

## 7. Safety for people who fork

Found in the survey, and relevant to the live site too. The first item is approved to go ahead now:

- Seeding promotes whoever signed up as `admin@agribid.com` to administrator. Remove it.
- `admin_debug.promoteToAdmin` is callable by anyone while `ALLOW_DEV_ADMIN_PROMOTION` is set. Replace it with an internal `setup:makeAdmin`, run from the command line by whoever controls the deployment.
- Add `setup:init` for an empty database: example categories and the registration deposit switched off (it is on by default with no bank details). Running it twice changes nothing.
- Add `demo:load`: a few made-up lots, for trying it out and for screenshots. It refuses to run on production.

## 7a. Running it for real

- **Setup checklist in admin** ("before your first sale"): first admin, company details, region saved, tax, payment details, deposit, automatic settlement, published legal pages. Publishing a sale with items open asks for confirmation. It is a warning, not a block, because AgriBid keeps settlement off on purpose. The settlement warning says plainly that lots will not close or be marked sold on their own while it is off. `setup:init` switches settlement **on** for an empty database, so a newcomer's sale does settle.
- **Upgrades:** a fork pulls the new release and deploys. Its settings live in its database, so nothing is merged by hand. Releases only widen the schema, list any manual step under "Upgrade notes", and name the oldest version they upgrade from. Rehearse once: previous release, custom brand and data, upgrade, check.
- **Backup and restore:** a guide using Convex export and import with file storage, and keeping the encryption keys separately. Rehearsed once.
- **Releases:** tagged releases already exist; the README says to install the latest one.
- **Security reports:** GitHub private reporting is already on and documented in `SECURITY.md`; only its link changes on a rename.
- **Release test:** someone new to the repository, using only the docs and their own accounts, lists an item, takes a bid and sees the lot settle.

## 8. What stays in the repository

Keep: code, tests, setup and deploy guides, architecture docs, decisions, changelog, contributing, security policy and working notes.

To remove (owner approved, 2026-12-29): `conductor/archive`, `docs/archive`, finished mockups, unused agent-tool folders, and details of the owner's PC and server in `AGENTS.md`, status and runbooks. First check nothing in use refers to them (docs links, `AGENTS.md`, scripts, running tracks and their worktrees). Details agents still need move to an untracked local file. A real secret found on the way is reported as file and type only, since removal leaves it in Git history.

## 9. Being found

- README, in order: one-line pitch ("open-source real-time auction platform"), **screenshots**, features, quick start, deploy guide, configure your brand and region in admin, AgriBid as a live example, licence.
- `demo:load` data is mixed goods (for example furniture, art, a vehicle, tools), so nothing suggests one kind of auction.
- Screenshots use the neutral default brand and `demo:load` data on a local backend, never real users' or production data, and include the theme editor.
- Quick start: needs free Convex and Clerk accounts; aim for one page. Claim a time only after timing a clean run.
- Description: "Open-source real-time auction platform: timed online auctions with live and proxy bidding, reserves, seller listings and an admin dashboard. React, Convex, Clerk."
- Topics: `auction`, `auction-platform`, `online-auction`, `auction-software`, `bidding`, `marketplace`, `real-time`, `white-label`, `react`, `typescript`, `convex`, `clerk`.
- Project name: **`open-auction-platform`** (owner, 2026-12-29). Use it in new README, docs and package metadata. Publish no links to a new address until the owner renames the repository.

### GitHub items this track prepares

Drafted in the track for the owner to apply; the owner makes the changes on GitHub: repository description, topics, a few starter issues for newcomers, and an update to #535. #506 stays open until the owner agrees to close it.

### What a repository rename touches

The domain is the Vercel project's name, so renaming the repository does not change it.

| Item                                                                                                     | Action                                                      |
| -------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| `src/components/Footer.tsx` (repository link) and its test                                               | Code change: make it a neutral constant for the new address |
| `scripts/release-notes.ts` (fallback name; CI passes the real one)                                       | Code change                                                 |
| `README.md`, `CONTRIBUTING.md`, `SECURITY.md`, `CODE_OF_CONDUCT.md`, `.github/ISSUE_TEMPLATE/config.yml` | Link updates                                                |
| Admin setting for error reports (`github_repo_owner`, `github_repo_name`)                                | Owner edits it in admin                                     |
| Vercel Git connection                                                                                    | Check after the rename; reconnect if needed                 |
| Local `git` remotes and the T3 project                                                                   | Update                                                      |

GitHub forwards old links until a new repository takes the old name. The code stops depending on the old domain (`agribid-iota.vercel.app`) once the brand delivery package ships (`src/lib/seo.ts`, `vite.config.ts`, `public/robots.txt`, `src/pages/DesignSystem.tsx` and tests).

## 10. Visual parity

1. Before the first brand change: run `main` against a local throwaway backend with fixed data and capture home, a lot, a sale, dashboard and admin at phone and desktop, light and dark. Also capture the public live pages (read-only).
2. After each brand change: same build with AgriBid's values loaded into the local database, same data, compare image by image. Also compare page titles, meta tags, manifest and a share image.
3. After deploy: compare the public live pages. Signing in on production creates records, so the owner checks dashboard and admin there.

## Acceptance criteria

- [ ] The live site matches its baseline, and existing users keep sign-in, theme choice and push.
- [ ] A fresh install shows no AgriBid, WeBuyTractors or South African wording.
- [ ] An admin changes name, colours, logo and region with no code or redeploy (category fields in the second step), and link previews follow.
- [ ] No saved value can inject CSS or script, and locked settings are refused by the server.
- [ ] The release test in section 7a passes, and an upgrade keeps a fork's settings.
- [ ] With South African settings, money, date and deadline results equal today's (tests).

## 11. What came from the earlier review (#506)

| Point                                                            | Verdict | Why                                                                           |
| ---------------------------------------------------------------- | ------- | ----------------------------------------------------------------------------- |
| One public repository, independent forks                         | Kept    | No shared hosting or multi-tenancy                                            |
| Neutral fresh install, AgriBid as example                        | Kept    |                                                                               |
| File-based brand preset per install                              | Changed | Owner: edited in admin, stored in the database                                |
| Self-serve theme editor deferred                                 | Changed | Owner: it is part of admin, kept small                                        |
| Audited first-admin step                                         | Kept    | `setup:makeAdmin`                                                             |
| Server gate on money until setup is complete                     | Changed | A checklist with confirmation; a gate risks blocking live bidding             |
| Settlement off by default strands a new fork                     | Kept    | `setup:init` switches it on                                                   |
| Versioned category definitions                                   | Changed | Fields are retired, never deleted; type and unit frozen                       |
| Per-category photo roles and inspection checks                   | Dropped | Today's set for vehicle categories, free photos otherwise; far less to build  |
| Separate search table for category filters                       | Dropped | Filter in the existing query; accept sparse pages and the search limit        |
| General goods: title, description, photos                        | Kept    | The switch in section 4 (no separate condition field; an own field can do it) |
| South African and second-region profiles                         | Kept    | South Africa and International                                                |
| Currency locked after money exists                               | Kept    | Server-enforced                                                               |
| Restore rehearsal, readers before writers, rollback boundary     | Kept    | Section 4, rollback                                                           |
| Clean-fork and upgrade rehearsals                                | Kept    | Release test                                                                  |
| Backup guide, tagged release, security contact                   | Kept    | Releases and security reporting already exist                                 |
| Mixed-goods demo                                                 | Kept    |                                                                               |
| Interim README before the features work                          | Dropped | One README, once it is true                                                   |
| Legal advice before live use; costs and required services listed | Kept    | In the deploy guide                                                           |
| Commission recording gap (#501)                                  | Done    | Already closed                                                                |

## Open questions

See the decisions in [`plan.md`](./plan.md#owner-decisions).
