# 0007 - Verified-only bidding

Date: undated (facts corrected 2026-12-22) | Status: Accepted

## Context

Marketplace integrity requires that bidders are identified.

## Decision

Only KYC-verified users may bid. The server enforces it: `placeBid` calls `requireCanBid` (`convex/lib/bidGuard.ts`), which refuses a suspended account, a registration whose documents are not all approved and, while the registration deposit setting is on, a buyer whose deposit is not `received`. Standing proxy bids are checked with the same rule (`canUserBid`). The lot page's `BidPanel` shows the matching prompt, with a link to registration or the status page, from `getMyBidEligibility`.

## Consequences

- Backend is the enforcement point; UI checks are feedback only.
- The one rule for who may bid is `computeBidEligibility` (`convex/lib/bidEligibility.ts`); screens read it through queries instead of repeating it.
- Granular flags (`emailVerified`, `phoneVerified`, `bankingVerified`, `taxNumberVerified`) exist on `profiles`; only `emailVerified` has a write path so far.
