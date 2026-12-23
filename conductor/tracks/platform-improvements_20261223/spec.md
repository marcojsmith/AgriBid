# Spec: platform improvements

## Goal

Close the gaps between AgriBid and the best paid and open-source auction platforms: reliability, fraud controls, professional auction formats, the money trail, discovery and community. One GitHub issue per area tracks what is done; this track holds the work packages.

## Scope

- In: #529 settlement, #530 end-to-end and load tests, #531 fraud and disputes, #532 auction formats, #533 money trail, #534 search and discovery, #536 community.
- Not started: #535 fork and run. The owner has not approved the plan in draft PR #506. Do not start it or merge #506.
- Out: hosting (the production backend stays where it is), email and SMS (#251), card payments and escrow, live webcast.

## Acceptance criteria

- [ ] Every checklist item in the issues above is done, or marked there as blocked or dropped by the owner.
- [ ] A sale that uses none of the new options behaves exactly as it did before.
- [ ] Draft-sale, withheld and flagged lots stay out of every new public surface.

## Open questions

See "Waiting on the owner" in [plan.md](./plan.md).
