/**
 * Looking up a seller by page slug, shared by the public seller page queries
 * and `reportSellerBySlug` so both agree on what "a seller page exists" means.
 */

import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { lotCloseTime } from "./lotClose";

/** Lots shown per sale on the page. */
const CURRENT_LOTS_CAP = 24;
/** Assigned lots read before filtering to published sales. */
const ASSIGNED_READ_CAP = 100;

/**
 * Finds the profile behind a slug, following a rename redirect.
 *
 * @param ctx - Query context
 * @param slug - A seller slug, current or old
 * @returns The profile and whether the slug was an old one, or null
 */
export async function resolveSlug(
  ctx: QueryCtx,
  slug: string
): Promise<{ profile: Doc<"profiles">; redirected: boolean } | null> {
  const current = await ctx.db
    .query("profiles")
    .withIndex("by_slug", (q) => q.eq("slug", slug))
    .first();
  if (current) return { profile: current, redirected: false };

  const redirect = await ctx.db
    .query("sellerSlugRedirects")
    .withIndex("by_slug", (q) => q.eq("slug", slug))
    .first();
  if (!redirect) return null;

  const owner = await ctx.db
    .query("profiles")
    .withIndex("by_userId", (q) => q.eq("userId", redirect.userId))
    .unique();
  if (!owner?.slug) return null;
  return { profile: owner, redirected: true };
}

/**
 * A seller's lots of one status that reports have not hidden, in creation
 * order. Never-flagged and restored lots are two index ranges, so each is read
 * on its own and merged: at most `2 * take` documents, however many are hidden.
 *
 * @param ctx - Query context
 * @param sellerId - The seller's user id
 * @param status - Lot status
 * @param order - Oldest or newest first
 * @param take - How many to return
 * @returns Up to `take` lots
 */
export async function unhiddenSellerLots(
  ctx: QueryCtx,
  sellerId: string,
  status: "sold" | "assigned",
  order: "asc" | "desc",
  take: number
): Promise<Doc<"lots">[]> {
  const ranges = await Promise.all(
    [undefined, false].map((hidden) =>
      ctx.db
        .query("lots")
        .withIndex("by_sellerId_and_status_and_hiddenByFlags", (q) =>
          q
            .eq("sellerId", sellerId)
            .eq("status", status)
            .eq("hiddenByFlags", hidden)
        )
        .order(order)
        .take(take)
    )
  );
  const direction = order === "asc" ? 1 : -1;
  return ranges
    .flat()
    .sort((a, b) => direction * (a._creationTime - b._creationTime))
    .slice(0, take);
}

/**
 * A seller's newest public lots, newest first: sold lots and lots in a
 * published sale, never one hidden by reports. A lot in a draft sale is not
 * public yet.
 *
 * @param ctx - Query context
 * @param sellerId - The seller's user id
 * @param take - How many to return
 * @returns Up to `take` lots
 */
export async function recentPublicLots(
  ctx: QueryCtx,
  sellerId: string,
  take: number
): Promise<Doc<"lots">[]> {
  const [sold, current] = await Promise.all([
    unhiddenSellerLots(ctx, sellerId, "sold", "desc", take),
    currentLots(ctx, sellerId),
  ]);
  return [...sold, ...current.lots]
    .sort((a, b) => b._creationTime - a._creationTime)
    .slice(0, take);
}

/** One published sale holding some of a seller's current lots. */
export interface CurrentSale {
  auction: Doc<"auctions">;
  /** The sale's effective end: the latest of its end and these lots' closes. */
  endTime: number;
  /** The seller's lots in this sale. Exact unless `capped`. */
  lotCount: number;
  /** True when lots were left out (per-sale cap or the read cap), so `lotCount` may be low. */
  capped: boolean;
}

/**
 * The seller's lots in published sales, grouped by sale. Sales come soonest
 * end first; each sale's lots are by lot number and capped at
 * {@link CURRENT_LOTS_CAP}.
 *
 * @param ctx - Query context
 * @param sellerId - The seller's user id
 * @returns The lots (sale order, then lot number) and one entry per sale
 */
export async function currentLots(
  ctx: QueryCtx,
  sellerId: string
): Promise<{ lots: Doc<"lots">[]; sales: CurrentSale[] }> {
  const assigned = await unhiddenSellerLots(
    ctx,
    sellerId,
    "assigned",
    "asc",
    ASSIGNED_READ_CAP
  );
  // The read was cut short: some lots are not seen, so no count is exact.
  const readCapHit = assigned.length >= ASSIGNED_READ_CAP;

  const auctionIds = [
    ...new Set(
      assigned.flatMap((lot) => (lot.auctionId ? [lot.auctionId] : []))
    ),
  ];
  const auctions = new Map<Id<"auctions">, Doc<"auctions">>();
  for (const auction of await Promise.all(
    auctionIds.map((id) => ctx.db.get("auctions", id))
  )) {
    if (auction?.status === "published") auctions.set(auction._id, auction);
  }

  const bySale = new Map<Id<"auctions">, Doc<"lots">[]>();
  for (const lot of assigned) {
    if (lot.auctionId === undefined || !auctions.has(lot.auctionId)) {
      continue;
    }
    bySale.set(lot.auctionId, [...(bySale.get(lot.auctionId) ?? []), lot]);
  }

  const sales: CurrentSale[] = [];
  const lots: Doc<"lots">[] = [];
  for (const [auctionId, saleLots] of bySale) {
    const auction = auctions.get(auctionId);
    if (!auction) continue;
    const sorted = [...saleLots].sort(
      (a, b) =>
        (a.lotNumber ?? Number.MAX_SAFE_INTEGER) -
        (b.lotNumber ?? Number.MAX_SAFE_INTEGER)
    );
    const shown = sorted.slice(0, CURRENT_LOTS_CAP);
    sales.push({
      auction,
      endTime: Math.max(
        auction.endTime,
        ...saleLots.map((lot) => lotCloseTime(lot, auction))
      ),
      lotCount: sorted.length,
      capped: readCapHit || sorted.length > shown.length,
    });
    lots.push(...shown);
  }
  sales.sort((a, b) => a.endTime - b.endTime);
  const order = new Map(sales.map((sale, i) => [sale.auction._id, i]));
  lots.sort(
    (a, b) =>
      (order.get(a.auctionId as Id<"auctions">) ?? 0) -
      (order.get(b.auctionId as Id<"auctions">) ?? 0)
  );
  return { lots, sales };
}

/**
 * The public link fields for a seller: slug and public name, only when the
 * seller page exists (a slug, a public name and at least one public lot, the
 * same test as {@link resolvePublicSeller}). Nothing private is returned.
 *
 * @param ctx - Query context
 * @param profile - The seller's profile, or null when there is none
 * @returns The slug and public name, or null when the seller has no page
 */
export async function getPublicSellerLink(
  ctx: QueryCtx,
  profile: Doc<"profiles"> | null
): Promise<{ slug: string; publicName: string } | null> {
  if (!profile?.slug || !profile.publicName) return null;
  const lots = await recentPublicLots(ctx, profile.userId, 1);
  if (lots.length === 0) return null;
  return { slug: profile.slug, publicName: profile.publicName };
}

/**
 * Resolves a slug (current or renamed) to a seller whose page exists: one with
 * at least one public lot (sold, or in a published sale). Anything else is the
 * same "no such seller" answer, so callers cannot probe for hidden slugs.
 *
 * @param ctx - Query or mutation context
 * @param slug - A seller slug, current or old
 * @param sample - How many recent public lots to return (at least 1)
 * @returns The profile, whether the slug was an old one, and the recent public lots; or null
 */
export async function resolvePublicSeller(
  ctx: QueryCtx,
  slug: string,
  sample = 1
): Promise<{
  profile: Doc<"profiles">;
  redirected: boolean;
  publicLots: Doc<"lots">[];
} | null> {
  const resolved = await resolveSlug(ctx, slug);
  if (!resolved) return null;
  const publicLots = await recentPublicLots(
    ctx,
    resolved.profile.userId,
    Math.max(1, sample)
  );
  if (publicLots.length === 0) return null;
  return { ...resolved, publicLots };
}
