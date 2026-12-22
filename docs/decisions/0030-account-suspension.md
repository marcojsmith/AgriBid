# 0030 - Account suspension

Date: 2026-12-22 | Status: Accepted

## Context

Nothing let an admin stop an account from bidding or listing (#259 item 13). Stopping it must not rewrite sales already in progress.

## Decision

- **Three optional fields on `profiles`** (`suspendedAt`, `suspendedBy`, `suspensionReason`), set and cleared together by `admin/suspension`, each change with a required reason and an audit entry. The reason is for admins only.
- **A suspended account cannot bid, set or raise a maximum bid, or send a lot for approval** (new or resubmitted). The checks are in the shared server guards: `getBiddingState` (behind `requireCanBid` and `canUserBid`) and `sendLotForApproval`.
- **Its standing maximum bids place nothing.** Like any ineligible proxy, the row is deleted the next time someone else bids on the lot. Restoring does not bring a deleted row back.
- **Everything already recorded stands:** bids (including a leading one, which can still win), wins, payments, collection, deposit refunds, Help, watching and notices. The seller can still edit drafts, withdraw a waiting lot and accept or decline a top bid. Admins can still approve, reject and assign its lots.
- **No admin can be suspended**, which also covers suspending yourself, and a suspended account cannot be promoted to admin.
- `getBidEligibility` stays the registration state alone, so suspension does not change registration records or figures.

## Consequences

- A suspended bidder can still win a lot they were leading; an admin voids the bid if it must not stand.
- A lot sent before the suspension stays in the review queue; the admin decides it.
- Suspension stops actions, not sign-in: the account can still read the site.
