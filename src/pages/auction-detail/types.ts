import type { api } from "convex/_generated/api";
import type { FunctionReturnType } from "convex/server";

/** The public lot the lot page shows, once loaded and found. */
export type LotDetail = NonNullable<
  FunctionReturnType<typeof api.auctions.queries.browse.getLotById>
>;
