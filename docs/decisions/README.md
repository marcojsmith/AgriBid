# Architecture Decision Records

One short ADR per architectural or product decision. Status is `Accepted` unless noted.

Create one with `bun run adr:new <slug>`. It stays `draft-<slug>.md`, and out of the index, until `bun run release:compile` numbers it after merge.

## Index

| #    | Title                                                                                                         | Date       |
| ---- | ------------------------------------------------------------------------------------------------------------- | ---------- |
| 0001 | [Clerk over Better Auth](0001-clerk-over-betterauth.md)                                                       | 2026-09    |
| 0002 | [Stable userId identity bridge](0002-stable-userid-identity-bridge.md)                                        | undated    |
| 0003 | [Auction container and lots split](0003-auction-container-and-lots.md)                                        | 2026-09-16 |
| 0004 | [Derived lot liveness](0004-derived-lot-liveness.md)                                                          | 2026-09-16 |
| 0005 | [Fee snapshot at lot assignment](0005-fee-snapshot-at-assignment.md)                                          | 2026-09-16 |
| 0006 | [AES-256-GCM PII encryption](0006-pii-encryption-aes-gcm.md)                                                  | undated    |
| 0007 | [Verified-only bidding](0007-verified-only-bidding.md)                                                        | undated    |
| 0008 | [Scalar buyerId/sellerId conversations](0008-scalar-conversation-participants.md)                             | 2026-09    |
| 0009 | [Weekly showcase reset](0009-weekly-showcase-reset.md)                                                        | 2026-09    |
| 0010 | [Permanent strictTypeChecked lint](0010-strict-type-checked-lint.md)                                          | 2026-09-12 |
| 0011 | [Route-based admin portal](0011-route-based-admin-portal.md)                                                  | undated    |
| 0012 | [Convex file storage for images](0012-convex-file-storage-images.md)                                          | undated    |
| 0013 | [Hierarchical equipment catalog](0013-hierarchical-equipment-catalog.md)                                      | 2026-03    |
| 0014 | [Keep CORS helpers without consumers](0014-keep-cors-helpers.md)                                              | 2026-09    |
| 0015 | [One design system](0015-design-system.md)                                                                    | 2026-11    |
| 0016 | [Production backend on self-hosted Convex](0016-self-hosted-convex-prod.md)                                   | 2026-11    |
| 0017 | [VAT only on AgriBid's fees](0017-vat-only-on-agribid-fees.md)                                                | 2026-11-29 |
| 0018 | [Per-lot encrypted collection address](0018-per-lot-collection-address.md)                                    | 2026-11-29 |
| 0019 | [Help ticket threads and Messages retirement](0019-help-ticket-threads.md)                                    | 2026-11-30 |
| 0020 | [South African business days for lot review](0020-south-african-business-days.md)                             | 2026-12-01 |
| 0021 | [Seller payout records](0021-seller-payout-records.md)                                                        | 2026-12-01 |
| 0022 | [Draft ordering and published sale safeguards](0022-sale-builder-publication.md)                              | 2026-12-01 |
| 0023 | [Admin payout queue order](0023-admin-payout-queue-order.md)                                                  | 2026-12-01 |
| 0026 | [Standing proxy bids belong to one sale assignment](0026-proxy-bids-per-assignment.md)                        | 2026-12-12 |
| 0028 | [Route home link previews before the static index](0028-home-link-preview-routing.md)                         | 2026-12-19 |
| 0029 | [Two-phase orphaned-upload sweep](0029-two-phase-upload-sweep.md)                                             | 2026-12-22 |
| 0033 | [Each due lot settles in its own nested mutation](0033-settle-each-lot-alone.md)                              | 2026-12-23 |
| 0035 | [The server guesses Home's sales and the page checks](0035-home-sales-guess.md)                               | 2026-12-24 |
| 0036 | [Registration deposit activation guard](0036-deposit-activation-guard.md)                                     | 2026-12-24 |
| 0037 | [Signed-in pages fetch early and render after sign-in](0037-signed-in-pages-fetch-early-render-after-auth.md) | 2026-12-24 |
| 0038 | [Stored bidder numbers](0038-stored-bidder-numbers.md)                                                        | 2026-12-24 |
| 0039 | [Hold guest prompts on a sign-in hint](0039-hold-guest-prompts-on-a-sign-in-hint.md)                          | 2026-12-24 |
| 0040 | [Failed settlements are recorded and can be retried](0040-record-failed-settlements.md)                       | 2026-12-24 |
| 0041 | [Generate the sitemap on request](0041-generated-sitemap.md)                                                  | 2026-12-24 |
| 0042 | [Optional bid increment table per sale](0042-per-sale-increment-tables.md)                                    | 2026-12-24 |
| 0043 | [What the first download is split into](0043-first-load-split.md)                                             | 2026-12-24 |
| 0044 | [A staggered lot's close is derived from its lot number](0044-staggered-lot-closing.md)                       | 2026-12-24 |
| 0045 | [What public lot search matches](0045-lot-search-text.md)                                                     | 2026-12-24 |
| 0046 | [Accounting CSV exports and reconciliation check](0046-accounting-exports-and-reconciliation.md)              | 2026-12-24 |
| 0047 | [Browsing pages straight from an index](0047-browse-paging.md)                                                | 2026-12-24 |
| 0048 | [The seller statement is a view of the stored payout](0048-seller-payout-statement.md)                        | 2026-12-24 |
| 0049 | [Sold-price history by make and model](0049-sold-price-history.md)                                            | 2026-12-24 |
| 0050 | [Saved searches and their alerts](0050-saved-search-alerts.md)                                                | 2026-12-24 |
| 0051 | [Maintained totals for the admin fee and error screens](0051-admin-totals.md)                                 | 2026-12-24 |
| 0052 | [Sold lots on seller pages](0052-seller-page-sold-lots.md)                                                    | 2026-12-25 |
| 0053 | [Read API and signed webhooks](0053-read-api-and-webhooks.md)                                                 | 2026-12-25 |
| 0054 | [Theme choice is per browser](0054-theme-choice.md)                                                           | 2026-12-26 |
| 0055 | [Scoped watch state for displayed lots](0055-scoped-watch-state.md)                                           | 2026-12-26 |
| 0056 | [Queue a heart while sign-in resolves](0056-pending-watch-intent.md)                                          | 2026-12-26 |
| 0057 | [DOM tests run in the vmThreads pool](0057-dom-test-pool.md)                                                  | 2026-12-26 |
| 0058 | [CI enforces coverage; no tests in the commit hook](0058-coverage-in-ci.md)                                   | 2026-12-26 |
| 0059 | [Prepare a dormant browse projection](0059-dormant-browse-projection.md)                                      | 2026-12-26 |
| 0060 | [A relisted lot starts afresh](0060-relisted-lot-starts-afresh.md)                                            | 2026-12-26 |
| 0061 | [Browser tests run on a throwaway local backend](0061-browser-test-harness.md)                                | 2026-12-26 |
| 0062 | [The load test acts as its bidders with the admin key](0062-load-test-acting-identities.md)                   | 2026-12-26 |
| 0063 | [Bound import bid cleanup conservatively](0063-import-bid-history.md)                                         | 2026-12-26 |
| 0064 | [Retain bidder numbers when demo bids are removed](0064-demo-bidder-number-retention.md)                      | 2026-12-27 |
| 0065 | [Resume the stale engagement sweep](0065-engagement-sweep-cursor.md)                                          | 2026-12-27 |
| 0066 | [Demo retiming cursor and legacy batches](0066-retiming-cursor.md)                                            | 2026-12-27 |
| 0067 | [Keep the compact live state experiment internal](0067-internal-live-state-experiment.md)                     | 2026-12-27 |
| 0068 | [Numbered VAT tax invoices](0068-numbered-vat-invoices.md)                                                    | 2026-12-29 |
| 0069 | [Release automatically when fragments build up](0069-automatic-releases.md)                                   | 2026-12-29 |
| 0070 | [Number versions and ADRs after merge](0070-number-releases-after-merge.md)                                   | 2026-12-29 |
| 0071 | [White-label platform with configuration in admin](0071-white-label.md) | 2026-12-29 |

## Template

```markdown
# DRAFT - Title

Date: YYYY-MM-DD (or undated) | Status: Accepted

## Context

Why a decision was needed.

## Decision

What we chose.

## Consequences

What follows, good and bad.
```
