# Spec: performance

## Goal

Make AgriBid load faster for visitors and do less work on the self-hosted backend when bids arrive, by shipping the ten improvements found in the 2026-12-23 review.

## Scope

- In: the ten items in [plan.md](./plan.md).
- Out: visual redesign, hosting changes, a paid image service, and the 5-second `useNow` re-renders (seen in the review, not one of the ten; see "Follow-ups" in the plan).

## Acceptance criteria

- [ ] Every item is merged, or marked in the plan as dropped with the reason.
- [ ] What people see and what they can access is unchanged, apart from loading speed: same labels, counts, sort order and photos.
- [ ] Each package records a before and after measurement of the thing it improves.
- [ ] No original photo is deleted or altered.
- [ ] Draft-sale, withheld and flagged lots stay hidden wherever they are hidden today.

## Open questions

None for the owner yet.
