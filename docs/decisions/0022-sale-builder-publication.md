# ADR 0022 · Draft ordering and published sale safeguards

- **Status** Accepted
- **Date** 2026-12-01

## Context

The builder needs a complete list to enforce the publication checklist and freeze the draft order in one Convex transaction. Older imports may already have lot numbers or a numbering counter. Bidding uses a published sale's window and an individual lot's anti-sniping extension, if set.

## Decision

- Cap builder assignments at 100 per sale so reorder and publish can check the whole sale in one bounded transaction. Show bounded counts and the first 100 lots for larger legacy sales. Keep their public pages and automatic settlement.
- While a sale is a draft, renumber in the same transaction that adds, removes or reorders lots. Publication rechecks the current sale details, uploaded photo minimum, reserve and per-lot collection address, then freezes the resulting order. Published additions use the existing issuance counter and honour existing imported numbers.
- Refuse removal if any bid exists, including a voided bid. A published removal leaves the number unused. After bidding opens keep the opening time fixed and allow close extensions that respect each lot's existing deadline. When a later sale close overtakes a lot's anti-sniping extension, clear the extension so the lot inherits the new deadline and re-arm its closing-soon alert. Manual close starts only after the sale opens. Once the scheduled closing time passes, settlement owns the sale window.
- Preserve the assignment-time snapshots of fee defaults and seller type. Audit sale create, edit, publish, assignment, removal and reorder.

## Rollout

Deploy Convex before the frontend. The optional sale location field needs no migration. Staff must supply it when preparing a legacy draft for publication.
