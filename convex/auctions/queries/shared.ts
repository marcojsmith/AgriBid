import { paginationOptsValidator, type PaginationOptions } from "convex/server";

import { query } from "../../_generated/server";
import type { QueryCtx } from "../../_generated/server";
import { getAuthUser, resolveUserId } from "../../lib/auth";
import { LotSummaryValidator, OwnerLotSummaryValidator } from "../helpers";

export { paginationOptsValidator, type PaginationOptions };
export { query };
export type { QueryCtx };
export { LotSummaryValidator, OwnerLotSummaryValidator };

/** Lot status values surfaced by the public browse filters */
export type LotStatus = "assigned" | "under_consideration" | "sold" | "unsold";

/** Filter options for lot status queries */
export type StatusFilter = "active" | "closed" | "all";

/**
 * Converts StatusFilter to array of stored lot statuses.
 *
 * A lot is "active" when it is `assigned` to a published, in-window parent
 * auction — that window check happens at query time, so this only maps the
 * filter to the underlying stored statuses.
 *
 * @param filter - The status filter to convert
 * @returns Array of lot statuses
 */
export function statusesForFilter(filter: StatusFilter): LotStatus[] {
  if (filter === "active") return ["assigned"];
  if (filter === "closed") return ["under_consideration", "sold", "unsold"];
  return ["assigned", "under_consideration", "sold", "unsold"];
}

/**
 * Gets the authenticated user ID from the query context, or null if not authenticated.
 *
 * @param ctx - Convex Query context
 * @returns The user ID or null
 */
export async function getAuthenticatedUserId(
  ctx: QueryCtx
): Promise<string | null> {
  const authUser = await getAuthUser(ctx);
  if (!authUser) return null;
  return resolveUserId(authUser);
}
