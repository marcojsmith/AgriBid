/**
 * A user's saved browse searches (ADR 0050). Every function works only on the
 * caller's own rows; another user's search answers like a missing one.
 */

import { ConvexError, v, type Infer } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import {
  internalMutation,
  mutation,
  query,
  type MutationCtx,
} from "./_generated/server";
import {
  MAX_SAVED_SEARCHES,
  SAVED_SEARCH_DELETE_BATCH,
  SAVED_SEARCH_MAX_NAME_LENGTH,
  SAVED_SEARCH_MAX_TERM_LENGTH,
} from "./constants";
import {
  getAuthUser,
  getAuthenticatedUserId,
  requireAuth,
  resolveUserId,
} from "./lib/auth";
import { enforceRateLimit } from "./lib/rateLimit";

/** What browsing can be narrowed by, as a saved search keeps it. */
const filterFields = {
  search: v.optional(v.string()),
  make: v.optional(v.string()),
  /** A category id as it came from the URL. */
  categoryId: v.optional(v.string()),
  minYear: v.optional(v.number()),
  maxYear: v.optional(v.number()),
  minPrice: v.optional(v.number()),
  maxPrice: v.optional(v.number()),
  maxHours: v.optional(v.number()),
};

const createArgs = v.object({ name: v.string(), ...filterFields });

/**
 * A name as it is stored.
 *
 * @param name - What the user typed
 * @returns The trimmed name
 * @throws ConvexError when it is empty or too long
 */
function cleanName(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) throw new ConvexError("Give the search a name.");
  if (trimmed.length > SAVED_SEARCH_MAX_NAME_LENGTH) {
    throw new ConvexError(
      `A name can be at most ${String(SAVED_SEARCH_MAX_NAME_LENGTH)} characters.`
    );
  }
  return trimmed;
}

/**
 * A search term or make as it is stored; an empty one is no filter.
 *
 * @param value - What was sent
 * @returns The trimmed text, or undefined
 * @throws ConvexError when it is too long
 */
function cleanTerm(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  if (!trimmed) return undefined;
  if (trimmed.length > SAVED_SEARCH_MAX_TERM_LENGTH) {
    throw new ConvexError("That search is too long.");
  }
  return trimmed;
}

/**
 * Checks one end of a range or a cap.
 *
 * @param value - The number, if sent
 * @param label - What it is, for the message
 * @param min - The smallest allowed
 * @param whole - Whether it must be a whole number
 * @throws ConvexError when it is not allowed
 */
function checkNumber(
  value: number | undefined,
  label: string,
  min: number,
  whole: boolean
): void {
  if (value === undefined) return;
  if (
    !Number.isFinite(value) ||
    value < min ||
    (whole && !Number.isInteger(value))
  ) {
    throw new ConvexError(`Enter a valid ${label}.`);
  }
}

/**
 * The filters of a new search, validated.
 *
 * @param ctx - Mutation context
 * @param args - What was sent
 * @returns The fields to store
 * @throws ConvexError when a value is not allowed or nothing is searched for
 */
async function cleanFilters(ctx: MutationCtx, args: Infer<typeof createArgs>) {
  const { minYear, maxYear, minPrice, maxPrice, maxHours } = args;
  checkNumber(minYear, "year", 1, true);
  checkNumber(maxYear, "year", 1, true);
  checkNumber(minPrice, "price", 0, false);
  checkNumber(maxPrice, "price", 0, false);
  checkNumber(maxHours, "number of hours", 1, false);
  if (minYear !== undefined && maxYear !== undefined && minYear > maxYear) {
    throw new ConvexError("The first year is after the last.");
  }
  if (minPrice !== undefined && maxPrice !== undefined && minPrice > maxPrice) {
    throw new ConvexError("The lowest price is above the highest.");
  }

  let categoryId: Id<"equipmentCategories"> | undefined;
  if (args.categoryId) {
    const id = ctx.db.normalizeId("equipmentCategories", args.categoryId);
    if (!id || !(await ctx.db.get("equipmentCategories", id))) {
      throw new ConvexError("Choose an existing category.");
    }
    categoryId = id;
  }

  const filters = {
    search: cleanTerm(args.search),
    make: cleanTerm(args.make),
    categoryId,
    minYear,
    maxYear,
    minPrice,
    maxPrice,
    maxHours,
  };
  if (Object.values(filters).every((value) => value === undefined)) {
    throw new ConvexError("Add a search term or a filter.");
  }
  return filters;
}

/**
 * The signed-in caller, counted against the write limit.
 *
 * @param ctx - Mutation context
 * @returns The caller's id
 */
async function writer(ctx: MutationCtx): Promise<string> {
  const userId = await getAuthenticatedUserId(ctx);
  await enforceRateLimit(ctx, userId, "saved_search_edit");
  return userId;
}

/**
 * One of the caller's own searches, for a change to it.
 *
 * @param ctx - Mutation context
 * @param id - The search
 * @returns The row
 * @throws ConvexError when it is missing or someone else's
 */
async function ownSearch(
  ctx: MutationCtx,
  id: Id<"savedSearches">
): Promise<Doc<"savedSearches">> {
  const userId = await writer(ctx);
  const row = await ctx.db.get("savedSearches", id);
  if (row?.userId !== userId) {
    throw new ConvexError("Saved search not found");
  }
  return row;
}

/** The caller's saved searches, oldest first; empty for a guest. */
export const listMySavedSearches = query({
  args: {},
  returns: v.array(
    v.object({
      _id: v.id("savedSearches"),
      name: v.string(),
      ...filterFields,
      categoryId: v.optional(v.id("equipmentCategories")),
      alertsEnabled: v.boolean(),
      createdAt: v.number(),
    })
  ),
  handler: async (ctx) => {
    const authUser = await getAuthUser(ctx);
    const userId = authUser ? resolveUserId(authUser) : null;
    if (!userId) return [];
    const rows = await ctx.db
      .query("savedSearches")
      .withIndex("by_userId", (q) => q.eq("userId", userId))
      .take(MAX_SAVED_SEARCHES);
    return rows.map((row) => ({
      _id: row._id,
      name: row.name,
      search: row.search,
      make: row.make,
      categoryId: row.categoryId,
      minYear: row.minYear,
      maxYear: row.maxYear,
      minPrice: row.minPrice,
      maxPrice: row.maxPrice,
      maxHours: row.maxHours,
      alertsEnabled: row.alertsEnabled,
      createdAt: row.createdAt,
    }));
  },
});

/** Saves a search with its alerts on. */
export const createSavedSearch = mutation({
  args: createArgs,
  returns: v.id("savedSearches"),
  handler: async (ctx, args) => {
    const userId = await writer(ctx);
    const name = cleanName(args.name);
    const filters = await cleanFilters(ctx, args);
    const existing = await ctx.db
      .query("savedSearches")
      .withIndex("by_userId", (q) => q.eq("userId", userId))
      .take(MAX_SAVED_SEARCHES);
    if (existing.length >= MAX_SAVED_SEARCHES) {
      throw new ConvexError(
        `You can save at most ${String(MAX_SAVED_SEARCHES)} searches. Delete one first.`
      );
    }
    const now = Date.now();
    return await ctx.db.insert("savedSearches", {
      ...filters,
      userId,
      authId: (await requireAuth(ctx))._id,
      name,
      alertsEnabled: true,
      createdAt: now,
      updatedAt: now,
    });
  },
});

/** Renames one of the caller's searches. */
export const renameSavedSearch = mutation({
  args: { id: v.id("savedSearches"), name: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const row = await ownSearch(ctx, args.id);
    await ctx.db.patch("savedSearches", row._id, {
      name: cleanName(args.name),
      updatedAt: Date.now(),
    });
    return null;
  },
});

/** Switches one of the caller's searches' alerts on or off. */
export const setSavedSearchAlerts = mutation({
  args: { id: v.id("savedSearches"), enabled: v.boolean() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const row = await ownSearch(ctx, args.id);
    await ctx.db.patch("savedSearches", row._id, {
      alertsEnabled: args.enabled,
      updatedAt: Date.now(),
    });
    return null;
  },
});

/**
 * Removes a batch of a deleted search's alert rows, and queues the next.
 *
 * @param ctx - Mutation context
 * @param searchId - The deleted search
 */
async function deleteAlertRows(
  ctx: MutationCtx,
  searchId: Id<"savedSearches">
): Promise<void> {
  const rows = await ctx.db
    .query("savedSearchAlerts")
    .withIndex("by_searchId_and_auctionId", (q) => q.eq("searchId", searchId))
    .take(SAVED_SEARCH_DELETE_BATCH);
  for (const row of rows) {
    await ctx.db.delete("savedSearchAlerts", row._id);
  }
  if (rows.length === SAVED_SEARCH_DELETE_BATCH) {
    await ctx.scheduler.runAfter(0, internal.savedSearches.purgeAlertRows, {
      searchId,
    });
  }
}

/** Continues removing a deleted search's alert rows. */
export const purgeAlertRows = internalMutation({
  args: { searchId: v.id("savedSearches") },
  returns: v.null(),
  handler: async (ctx, args) => {
    await deleteAlertRows(ctx, args.searchId);
    return null;
  },
});

/** Deletes one of the caller's searches. */
export const deleteSavedSearch = mutation({
  args: { id: v.id("savedSearches") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const row = await ownSearch(ctx, args.id);
    await ctx.db.delete("savedSearches", row._id);
    await deleteAlertRows(ctx, row._id);
    return null;
  },
});
