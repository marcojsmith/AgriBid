/**
 * The public pages a search engine may index, for `/sitemap.xml`
 * (`api/sitemap.ts`). Everything is judged as an anonymous visitor, whoever
 * calls, and only ids, slugs and change times are returned.
 */

import { v, type Infer } from "convex/values";

import { query, type QueryCtx } from "./_generated/server";
import { publicLotCheck } from "./lib/lotVisibility";
import { resolvePublicSeller } from "./lib/sellerLookup";

/**
 * Rows read per page. Sellers are few per page because each one reads up to
 * a couple of hundred lots to apply the seller page's own rule and date it.
 */
export const SITEMAP_PAGE_SIZE = { sales: 500, lots: 500, sellers: 20 };

/** Newest public lots of a seller that can date their page. */
const SELLER_DATE_SAMPLE = 100;

const entryValidator = v.object({
  /** A sale id, lot id or seller slug. */
  key: v.string(),
  lastModified: v.optional(v.number()),
});

const pageValidator = v.object({
  entries: v.array(entryValidator),
  isDone: v.boolean(),
  continueCursor: v.string(),
});

type Page = Infer<typeof pageValidator>;

/**
 * Published and closed sales.
 *
 * @param ctx - Query context
 * @param cursor - Page cursor
 * @returns One page of entries
 */
async function salesPage(ctx: QueryCtx, cursor: string | null): Promise<Page> {
  const { page, isDone, continueCursor } = await ctx.db
    .query("auctions")
    .paginate({ numItems: SITEMAP_PAGE_SIZE.sales, cursor });
  return {
    entries: page
      .filter((sale) => sale.status !== "draft")
      .map((sale) => ({ key: sale._id, lastModified: sale.updatedAt })),
    isDone,
    continueCursor,
  };
}

/**
 * Lots in a published or closed sale that anyone can open.
 *
 * @param ctx - Query context
 * @param cursor - Page cursor
 * @returns One page of entries (possibly fewer than the rows read)
 */
async function lotsPage(ctx: QueryCtx, cursor: string | null): Promise<Page> {
  const { page, isDone, continueCursor } = await ctx.db
    .query("lots")
    .paginate({ numItems: SITEMAP_PAGE_SIZE.lots, cursor });
  const isPublic = publicLotCheck(ctx);
  const entries: Page["entries"] = [];
  for (const lot of page) {
    if (lot.auctionId === undefined || !(await isPublic(lot))) continue;
    entries.push({
      key: lot._id,
      lastModified: Math.max(
        lot.updatedAt ?? lot._creationTime,
        lot.settledAt ?? 0
      ),
    });
  }
  return { entries, isDone, continueCursor };
}

/**
 * Sellers whose page exists, by the page's own rule.
 *
 * @param ctx - Query context
 * @param cursor - Page cursor
 * @returns One page of entries (possibly fewer than the rows read)
 */
async function sellersPage(
  ctx: QueryCtx,
  cursor: string | null
): Promise<Page> {
  const { page, isDone, continueCursor } = await ctx.db
    .query("profiles")
    // Profiles without a slug sort before every string.
    .withIndex("by_slug", (q) => q.gt("slug", ""))
    .paginate({ numItems: SITEMAP_PAGE_SIZE.sellers, cursor });
  const isPublic = publicLotCheck(ctx);
  const entries: Page["entries"] = [];
  for (const { slug } of page) {
    if (!slug) continue;
    const seller = await resolvePublicSeller(ctx, slug, SELLER_DATE_SAMPLE);
    if (!seller) continue;
    let newest = 0;
    for (const lot of seller.publicLots) {
      // The seller rule also reads lots hidden by reports: they date nothing.
      if (!(await isPublic(lot))) continue;
      newest = Math.max(newest, lot.updatedAt ?? 0, lot.settledAt ?? 0);
    }
    entries.push({ key: slug, ...(newest ? { lastModified: newest } : {}) });
  }
  return { entries, isDone, continueCursor };
}

const SECTIONS = { sales: salesPage, lots: lotsPage, sellers: sellersPage };

/**
 * Public: one page of one sitemap section. The page size is fixed here, so a
 * caller cannot ask for a bigger read.
 */
export const getSitemapPage = query({
  args: {
    section: v.union(
      v.literal("sales"),
      v.literal("lots"),
      v.literal("sellers")
    ),
    cursor: v.union(v.string(), v.null()),
  },
  returns: pageValidator,
  handler: async (ctx, args) => {
    return await SECTIONS[args.section](ctx, args.cursor);
  },
});
