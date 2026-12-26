# Bidding Data Flow

This document describes the bidding system architecture, data flows, and processes in AgriBid.

## Bidding Architecture

```text
┌─────────────────────────────────────────────────────────────┐
│                     Frontend (React)                         │
│                                                              │
│  ┌──────────────┐    ┌──────────────┐    ┌──────────────┐   │
│  │ BiddingPanel │    │   BidForm    │  │ BidHistory   │   │
│  └──────┬───────┘    └──────┬───────┘    └──────┬───────┘   │
└─────────┼───────────────────┼───────────────────┼───────────┘
          │                   │                   │
          ▼                   ▼                   ▼
┌─────────────────────────────────────────────────────────────┐
│                   Convex Mutations                           │
│                                                              │
│  ┌──────────────────────────────────────────────────────┐  │
│  │              convex/auctions/bidding.ts             │  │
│  │                                                      │  │
│  │  • placeBid()                                        │  │
│  │  • placeProxyBid()                                   │  │
│  │  • cancelProxyBid()                                  │  │
│  └──────────────────────────────────────────────────────┘  │
└─────────────────────────┬───────────────────────────────────┘
                          │
                          ▼
┌─────────────────────────────────────────────────────────────┐
│                    Convex Database                          │
│                                                              │
│  ┌──────────────┐    ┌──────────────┐    ┌────────────┐  │
│  │   auctions   │    │     bids      │   │ proxy_bids │  │
│  │  (current)   │    │  (history)   │   │ (automated)│  │
│  └──────────────┘    └──────────────┘    └────────────┘  │
└─────────────────────────────────────────────────────────────┘
```

---

## Minimum next bid

The first bid may equal the opening price. Later bids must beat the current price by the increment: the lot's `minIncrement`, or, when its sale has an `incrementTable`, the band holding the current price (`convex/lib/increment.ts`, [ADR 0042](../../decisions/0042-per-sale-increment-tables.md)). Proxy bids use the same function. The mutation code below is a simplified sketch.

## Bid Placement Flow

### Manual Bidding

```text
User Views Auction Detail
           │
           ▼
    Checks Current Price
    + Minimum Increment
           │
           ▼
    Enters Bid Amount
           │
           ▼
    Clicks "Place Bid"
           │
           ▼
    ConfirmBidSheet (bid, premium, VAT)
           │
     ┌─────┴─────┐
     │           │
     ▼           ▼
 Confirm     Cancel
     │           │
     ▼           ▼
 Submit Bid   Return
     │
     ▼
┌─────────────────────────────┐
│   Convex placeBid()        │
│                             │
│  1. Validate auction active │
│  2. Validate bid >= minimum │
│  3. Validate not self-bid   │
│  4. Check proxy bids        │
│  5. Update auction price    │
│  6. Handle soft close      │
│  7. Record bid in history  │
│  8. Trigger notifications  │
└─────────────────────────────┘
           │
           ▼
    Update UI (real-time)
           │
           ▼
    Show Success/Error
```

### Core Bidding Mutation

```typescript
// convex/auctions/bidding.ts

export const placeBid = mutation({
  args: {
    auctionId: v.id("auctions"),
    amount: v.number(),
  },
  handler: async (ctx, args) => {
    // 1. Authenticate user
    const { profile, userId } = await requireProfile(ctx);

    // 2. Get auction
    const auction = await ctx.db.get(args.auctionId);

    // 3. Validate auction is active
    if (auction.status !== "active") {
      throw new Error("Auction is not active");
    }

    // 4. Calculate minimum bid
    const minBid = auction.currentPrice + auction.minIncrement;
    if (args.amount < minBid) {
      throw new Error(`Minimum bid is ${minBid}`);
    }

    // 5. Prevent self-bidding
    if (auction.sellerId === userId) {
      throw new Error("Cannot bid on your own auction");
    }

    // 6. Check for proxy bids
    const proxyBids = await ctx.db
      .query("proxy_bids")
      .withIndex("by_auction", (q) => q.eq("auctionId", args.auctionId))
      .collect();

    // ... proxy bid processing

    // 7. Handle soft close
    const now = Date.now();
    const timeRemaining = (auction.endTime || 0) - now;
    const SOFT_CLOSE_THRESHOLD = 120000; // 2 minutes

    const newEndTime =
      timeRemaining < SOFT_CLOSE_THRESHOLD
        ? now + SOFT_CLOSE_THRESHOLD
        : auction.endTime;

    // 8. Update auction
    await ctx.db.patch(args.auctionId, {
      currentPrice: args.amount,
      endTime: newEndTime,
      isExtended: timeRemaining < SOFT_CLOSE_THRESHOLD,
    });

    // 9. Record bid
    await ctx.db.insert("bids", {
      auctionId: args.auctionId,
      bidderId: userId,
      amount: args.amount,
      timestamp: now,
      status: "valid",
    });

    // 10. Create notification for outbid user
    // ... notification logic
  },
});
```

---

## Soft Close Mechanism

### Anti-Sniping Logic

A lot closes at its sale's `endTime`, or later by its lot number when the sale sets `lotCloseGapSeconds` ([ADR 0044](../../decisions/0044-staggered-lot-closing.md)).

The soft close feature restarts a lot's 2-minute countdown (end = now + 2 minutes) if a bid is placed in its final 2 minutes.

```text
┌─────────────────────────────────────────┐
│         Auction End Time                 │
│                                         │
│    ┌─────────────────────────────────┐   │
│    │                                 │   │
│    │      Normal Bidding            │   │
│    │      (0 - 2 min remaining)      │   │
│    │                                 │   │
│    └─────────────────────────────────┘   │
│                   │                        │
│                   ▼                        │
│    ┌─────────────────────────────────┐   │
│    │     Final 2 Minutes             │   │
│    │     (timeRemaining < 2 min)    │   │
│    └─────────────────────────────────┘   │
│                   │                        │
│        ┌─────────┴─────────┐               │
│        ▼                   ▼               │
│   No New Bid           New Bid             │
│        │                   │               │
│        ▼                   ▼               │
│   Auction Ends      Extend +2 min          │
│                          │                 │
│                          ▼                 │
│                    Check Again             │
│                    (loop continues)        │
└─────────────────────────────────────────┘
```

### Implementation Details

- **Threshold**: 120,000ms (2 minutes)
- **Extension**: Adds 120,000ms to current time
- **Flag**: `isExtended` field tracks if soft close occurred
- **Cron Job**: Settles expired auctions every minute

---

## Proxy Bidding

### Overview

Proxy bidding allows users to set a maximum amount they're willing to pay. The system automatically bids on their behalf up to their maximum.

### Flow

```text
User Sets Maximum Bid (Proxy Bid)
           │
           ▼
    Save Proxy Bid Config
    (auctionId, bidderId, maxBid)
           │
           ▼
    ┌─────────────────────────────┐
    │ When Another Bid is Placed │
    └─────────────────────────────┘
           │
           ▼
    Check for Proxy Bids
    (sorted by maxBid descending)
           │
           ▼
    ┌───────────────────────────────────┐
    │ Is There a Higher Proxy Bid?      │
    └───────────────────────────────────┘
           │
     ┌─────┴─────┐
     │           │
     ▼           ▼
    Yes         No
     │           │
     ▼           ▼
┌────────────────────┐
│ Auto-Place Bid    │
│ at:               │
│ min(otherBid +    │
│  minIncrement,    │
│  proxyMaxBid)     │
└────────────────────┘
     │
     ▼
┌──────────────────────────────────┐
│ If proxyBid.maxBid reached:     │
│ Notify user they were outbid    │
│ at their maximum               │
└──────────────────────────────────┘
```

### Proxy Bid Mutation

```typescript
export const placeProxyBid = mutation({
  args: {
    auctionId: v.id("auctions"),
    maxBid: v.number(),
  },
  handler: async (ctx, args) => {
    const { profile, userId } = await requireProfile(ctx);

    // Validate auction exists and is active
    // Validate maxBid >= currentPrice + minIncrement

    // Upsert proxy bid
    const existing = await ctx.db
      .query("proxy_bids")
      .withIndex("by_bidder_auction", (q) =>
        q.eq("bidderId", userId).eq("auctionId", args.auctionId)
      )
      .unique();

    if (existing) {
      // Update if new max is higher
      if (args.maxBid > existing.maxBid) {
        await ctx.db.patch(existing._id, {
          maxBid: args.maxBid,
          updatedAt: Date.now(),
        });
      }
    } else {
      await ctx.db.insert("proxy_bids", {
        auctionId: args.auctionId,
        bidderId: userId,
        maxBid: args.maxBid,
        updatedAt: Date.now(),
      });
    }
  },
});
```

---

## Auction Settlement

### Cron Job Process

```text
Scheduled Function (every 1 minute)
           │
           ▼
    Query Active Auctions
    where endTime < now
           │
           ▼
    For Each Expired Auction:
           │
           ├────────────────────┐
           ▼                    ▼
    Has Bids?            No Bids?
           │                    │
           ▼                    ▼
    Reserve Met?         Status: unsold
    │                    │
    ├────┐               │
    ▼    ▼               ▼
   Yes   No          ┌─────────────────┐
    │    │           │ Notify Seller   │
    ▼    ▼           └─────────────────┘
Status: Status:
sold   unsold
    │               │
    ▼               ▼
┌─────────────────────────┐
│ • Set winnerId         │
│ • Set status: sold     │
│ • Notify winner        │
│ • Notify seller        │
└─────────────────────────┘
```

### Settlement Implementation

`settleExpiredLotsHandler` in `convex/auctions/settlement/settle.ts`:

1. Reads each `published` sale and takes its due `assigned` lots through `by_status_and_auctionId_and_extendedEndTime_and_lotNumber`. A lot is due once its close time has passed (`convex/lib/lotClose.ts`, [ADR 0044](../../decisions/0044-staggered-lot-closing.md)). Lots that are not due are not read.
2. Settles up to `SETTLEMENT_BATCH_SIZE` of them, each in its own nested mutation (`settleDueLot`) running `settleLot`: highest valid bid, then `sold`, `under_consideration` or `unsold` (or `pending_review` when a legacy bid history cannot be verified). Each result takes the lot out of `assigned`. A lot that throws keeps none of its writes, stays `assigned` and is retried on the next run; the run attempts at most `SETTLEMENT_MAX_ATTEMPTS` lots and returns `failed`, and the cron job is recorded as failing (ADR 0033).
3. Closes ended sales that have no assigned lots left.
4. If due lots remain and at least one settled, continues at once. The cron path continues through `cronJobs.settleExpiredAuctions`, so the admin switch also stops a backlog. A manual run of `settleExpiredLots` continues ungated.

---

## Bid History & Audit

### Bid Recording

All bids are recorded in the `bids` table with:

- `auctionId`: Reference to auction
- `bidderId`: User who placed bid
- `amount`: Bid amount
- `timestamp`: Unix timestamp
- `status`: `valid` or `voided`

### Voiding Bids

In cases requiring bid voiding (e.g., fraud detection):

- Bid status changed to `voided` rather than deleted
- Maintains audit trail
- Auction price recalculated if needed

---

## Real-Time Updates

### Frontend Subscription

```typescript
// React component using Convex hooks
const auction = useQuery("auctions:get", { auctionId });

const bids = useQuery("bids:getByAuction", { auctionId });

// Real-time updates automatically
// when bids change
```

### Notification System

When a bid is placed:

1. Check previous highest bidder
2. Create notification for outbid user
3. Notification appears in real-time via Convex

### Engagement ranking

Every valid bid insert bumps the lot's `bids:<lotId>` counter and `voidBid` decrements it. The counter covers the lot's latest sale: assignment sets it to 0 ([ADR 0060](../../decisions/0060-relisted-lot-starts-afresh.md)). A cron (`refresh engagement scores`, every 5 minutes, on by default) rebuilds `engagementScores` for live auctions from the bids, watcher and view counters only, with `score = bids * 3 + watchers * 2 + log2(1 + views)`; `getMostEngagedLots` reads just that table, so views never re-run it. `migrations:backfillBidCounts` rebuilds the bid counters; do not run it on a deployment with imported lots, whose counters keep the source's count.

---

_Last Updated: 2026-03-02_
