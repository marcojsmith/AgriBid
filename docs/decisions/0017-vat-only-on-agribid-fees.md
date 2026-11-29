# 0017 - VAT only on AgriBid's fees

Date: 2026-11-29 | Status: Accepted

Supersedes the 2026-11-23 "VAT basis" in the `improve-screen-mockups` track decisions (VAT on the bid for VAT-registered sellers). There was no earlier ADR on VAT.

## Context

From 2026-11-23 the buyer's total depended on the seller: VAT was added to the bid plus the premium for a VAT-registered seller (R 400 000 bid → R 515 200) and to the premium only for a private seller (→ R 455 200). Every amount path carried the seller's VAT status (`sellerVatKind` on the lot and My bids rows, `vatKind` on won-lot payments), and the lot page said "No VAT on the bid (private seller)" or "VAT: tax invoice issued".

The owner decided on 2026-11-29: "The seller's price should include the seller's VAT and is not something we worry about. We only apply VAT to the commission we charge on the platform."

## Decision

- AgriBid charges VAT only on its own fees: the buyer's premium (and other buyer fees) on the buyer side, and the seller's commission (and other seller fees) on the seller side.
- No VAT is added to the bid, whatever the seller's VAT status. Every lot: R 400 000 bid → 400 000 + 48 000 premium (12%) + 7 200 VAT on the premium = **R 455 200**. The premium % and VAT rate stay admin settings.
- Seller payout = sale price − commission − VAT on the commission. There is no VAT-on-sale line.
- One formula, used by the backend and the frontend: `calculateBuyerTotal` and `calculateSellerPayout` in `convex/lib/buyerTotal.ts` (re-exported to the client from `src/lib/vat.ts`). The won-lot payment record, the confirm sheet, the lot page cost box, the Home and Event worked totals, Fees & rules, My bids and the sold-lot fee breakdown all use it.
- The public seller label is no longer about VAT (owner, same day): the lot page seller row and the seller page header show "Dealer" when `profiles.sellerType` is `dealer`, and "Private seller" for every other type (private farmer, farming business) and when the type is not set. One helper, `sellerLabelFor` in `convex/lib/sellerLabel.ts`, builds it on the server; the lot query returns `sellerLabel` (replacing `sellerVatKind` and `sellerTypeLabel`; it uses the type snapshotted on the lot when set, else the live profile) and the seller page query returns `sellerLabel` (replacing `vatKind`).
- Seller VAT status stays in Account (and the admin seller VAT dialog) for the seller's own records. It changes no amount and is not shown publicly.

## Consequences

- `lotPayments.vatKind` is no longer written and is optional in the schema so any older row still validates; drop it once no row has it. Prod had no `lotPayments` rows, so no data migration was needed. Nothing else stores a VAT-inclusive amount (fee-total counters are before VAT).
- `getMyBidsOverview` no longer reads each seller's profile.
- `lots.sellerVatRegistered` and `profiles.vatRegistered` are still snapshotted and editable, but only `sellerType` affects what buyers see.
- The 2026-11-23 track wording ("12% premium + 15% VAT", "No VAT on the bid (private seller)", the R 515 200 example) is replaced everywhere by "12% premium + 15% VAT on the premium" and R 455 200.
