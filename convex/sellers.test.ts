/// <reference types="vite/client" />

/**
 * Integration coverage for the public seller page queries, the trimmed old
 * public queries and seller reports.
 */

import { describe, expect, it } from "vitest";
import { convexTest } from "convex-test";

import { api } from "./_generated/api";
import { SOLD_COUNT_CAP } from "./sellers";
import { assignSellerSlug } from "./lib/sellerSlugs";
import schema from "./schema";
import type { Doc, Id } from "./_generated/dataModel";

const modules = import.meta.glob("./**/*.*s");

const makeContext = () => convexTest(schema, modules);
type Ctx = ReturnType<typeof makeContext>;

const NOW = Date.now();
const HOUR = 60 * 60 * 1000;
const SELLER = "user_seller_clerk_id";
const OTHER = "user_other_clerk_id";
const ADMIN = "user_admin_clerk_id";
const PAGE = { numItems: 20, cursor: null };

/** Strings that must never appear in a public seller page result. */
const PRIVATE_STRINGS = [
  SELLER,
  "seller@private.example",
  "+27825550147",
  "kycStatus",
  "emailVerified",
  "phoneVerified",
  "bankingVerified",
  "taxNumberVerified",
  "bidsPlaced",
  "userId",
  "sellerId",
  "winnerId",
  "bidderId",
];

/**
 * Asserts a public result carries nothing private.
 *
 * @param result - The query result
 */
function expectNoPrivateData(result: unknown): void {
  const json = JSON.stringify(result);
  for (const text of PRIVATE_STRINGS) {
    expect(json).not.toContain(text);
  }
}

/**
 * Inserts a profile.
 *
 * @param t - Test context
 * @param userId - The user id
 * @param extra - Extra profile fields
 */
async function addProfile(
  t: Ctx,
  userId: string,
  extra: Partial<Doc<"profiles">> = {}
): Promise<void> {
  await t.run(async (ctx) => {
    await ctx.db.insert("profiles", {
      userId,
      role: "buyer",
      isVerified: false,
      createdAt: NOW - 100 * HOUR,
      updatedAt: NOW,
      ...extra,
    });
  });
}

/**
 * Inserts a seller profile with private fields set, and gives it a slug.
 *
 * @param t - Test context
 * @param extra - Extra profile fields
 * @returns The seller's slug
 */
async function addSeller(
  t: Ctx,
  extra: Partial<Doc<"profiles">> = {}
): Promise<string> {
  await addProfile(t, SELLER, {
    role: "seller",
    isVerified: true,
    kycStatus: "verified",
    email: "seller@private.example",
    name: "Thandi Nkosi",
    companyName: "Nkosi Boerdery",
    location: "Wolmaransstad",
    emailVerified: true,
    phoneVerified: true,
    bankingVerified: true,
    taxNumberVerified: true,
    ...extra,
  });
  return await t.run(async (ctx) => {
    const profile = await ctx.db
      .query("profiles")
      .withIndex("by_userId", (q) => q.eq("userId", SELLER))
      .unique();
    if (!profile) throw new Error("missing");
    const slug = await assignSellerSlug(ctx, profile);
    if (!slug) throw new Error("no slug");
    return slug;
  });
}

/**
 * Inserts a published sale.
 *
 * @param t - Test context
 * @param title - The sale title
 * @param status - The sale status
 * @returns The auction id
 */
async function addSale(
  t: Ctx,
  title = "November Sale",
  status: Doc<"auctions">["status"] = "published"
): Promise<Id<"auctions">> {
  return await t.run(async (ctx) =>
    ctx.db.insert("auctions", {
      title,
      status,
      startTime: NOW - 2 * HOUR,
      endTime: NOW + 5 * HOUR,
      createdBy: "admin",
      createdAt: NOW,
      updatedAt: NOW,
    })
  );
}

/**
 * Inserts a lot for the seller.
 *
 * @param t - Test context
 * @param extra - Lot fields to set
 * @returns The lot id
 */
async function addLot(
  t: Ctx,
  extra: Partial<Doc<"lots">> = {}
): Promise<Id<"lots">> {
  return await t.run(async (ctx) =>
    ctx.db.insert("lots", {
      title: "JD 8R",
      make: "John Deere",
      model: "8R",
      year: 2020,
      operatingHours: 100,
      location: "Free State",
      reservePrice: 1000,
      startingPrice: 500,
      currentPrice: 800,
      minIncrement: 10,
      sellerId: SELLER,
      images: { additional: [] },
      status: "assigned",
      ...extra,
    })
  );
}

/**
 * Inserts `count` reviews of the seller by distinct reviewers.
 *
 * @param t - Test context
 * @param count - How many reviews
 * @param lotId - A lot to hang them on
 */
async function addReviews(
  t: Ctx,
  count: number,
  lotId: Id<"lots">
): Promise<void> {
  await t.run(async (ctx) => {
    for (let i = 0; i < count; i++) {
      const reviewerId = `reviewer_${String(i)}_clerk_id`;
      await ctx.db.insert("profiles", {
        userId: reviewerId,
        name: `Reviewer${String(i)} Surname${String(i)}`,
        email: `reviewer${String(i)}@private.example`,
        role: "buyer",
        isVerified: true,
        createdAt: NOW,
        updatedAt: NOW,
      });
      await ctx.db.insert("reviews", {
        lotId,
        reviewerId,
        revieweeId: SELLER,
        rating: 5 - (i % 2),
        comment: `Comment ${String(i)}`,
        createdAt: NOW - i * HOUR,
        ...(i === 0 && {
          response: { text: "Thanks!", createdAt: NOW },
        }),
      });
    }
  });
}

/**
 * Inserts `count` sold lots for the seller in one transaction.
 *
 * @param t - Test context
 * @param count - How many sold lots
 */
async function addSoldLots(t: Ctx, count: number): Promise<void> {
  await t.run(async (ctx) => {
    for (let i = 0; i < count; i++) {
      await ctx.db.insert("lots", {
        title: `Sold ${String(i)}`,
        make: "John Deere",
        model: "8R",
        year: 2020,
        operatingHours: 100,
        location: "Free State",
        reservePrice: 1000,
        startingPrice: 500,
        currentPrice: 800,
        minIncrement: 10,
        sellerId: SELLER,
        images: { additional: [] },
        status: "sold",
        settledAt: NOW - i * HOUR,
      });
    }
  });
}

describe("getSellerPage", () => {
  it("is not_found for an unknown slug", async () => {
    const t = makeContext();
    expect(await t.query(api.sellers.getSellerPage, { slug: "nope" })).toEqual({
      kind: "not_found",
    });
  });

  it("is not_found when the seller has no public lots", async () => {
    const t = makeContext();
    const slug = await addSeller(t);
    await addLot(t, { status: "draft" });
    await addLot(t, { status: "unsold" });
    expect(await t.query(api.sellers.getSellerPage, { slug })).toEqual({
      kind: "not_found",
    });
  });

  it("is not_found while the seller's only lots sit in an unpublished sale", async () => {
    const t = makeContext();
    const slug = await addSeller(t);
    const draftSale = await addSale(t, "Draft Sale", "draft");
    await addLot(t, { auctionId: draftSale, province: "gauteng" });
    expect(await t.query(api.sellers.getSellerPage, { slug })).toEqual({
      kind: "not_found",
    });

    const published = await addSale(t);
    await addLot(t, { auctionId: published, province: "north_west" });
    expect(await t.query(api.sellers.getSellerPage, { slug })).toMatchObject({
      kind: "ok",
      seller: { province: "north_west" },
    });
  });

  it("returns the public header without anything private", async () => {
    const t = makeContext();
    const slug = await addSeller(t, {
      vatRegistered: true,
      bio: "Farming since 1980.",
    });
    const auctionId = await addSale(t);
    await addLot(t, { auctionId, province: "north_west" });
    await addLot(t, { auctionId, province: "north_west" });
    await addLot(t, { auctionId, province: "gauteng" });
    await addLot(t, { status: "sold", province: "free_state" });

    const result = await t.query(api.sellers.getSellerPage, { slug });

    expect(result).toEqual({
      kind: "ok",
      seller: {
        publicName: "Nkosi Boerdery",
        slug: "nkosi-boerdery",
        location: "Wolmaransstad",
        province: null,
        sellerLabel: "Private seller",
        soldCount: 1,
        soldCountCapped: false,
        memberSince: NOW - 100 * HOUR,
        bio: "Farming since 1980.",
        isOwn: false,
        reviews: null,
      },
    });
    expectNoPrivateData(result);
  });

  it("shows a province only when every recent public lot shares it", async () => {
    const t = makeContext();
    const slug = await addSeller(t);
    const auctionId = await addSale(t);
    await addLot(t, { auctionId, province: "gauteng" });
    await addLot(t, { status: "sold", province: "gauteng" });
    expect(await t.query(api.sellers.getSellerPage, { slug })).toMatchObject({
      seller: { province: "gauteng" },
    });

    // One lot elsewhere, or one lot with no province, and no province is shown.
    await addLot(t, { auctionId, province: "western_cape" });
    expect(await t.query(api.sellers.getSellerPage, { slug })).toMatchObject({
      seller: { province: null },
    });
  });

  it("shows no province when a recent public lot has none", async () => {
    const t = makeContext();
    const slug = await addSeller(t);
    const auctionId = await addSale(t);
    await addLot(t, { auctionId, province: "gauteng" });
    await addLot(t, { status: "sold" });
    expect(await t.query(api.sellers.getSellerPage, { slug })).toMatchObject({
      seller: { province: null },
    });
  });

  it("labels a dealer Dealer and every other seller Private seller, whatever their VAT status", async () => {
    const t = makeContext();
    const slug = await addSeller(t, {
      vatRegistered: true,
      sellerType: "dealer",
    });
    await addLot(t, { status: "sold" });
    const result = await t.query(api.sellers.getSellerPage, { slug });
    expect(result).toMatchObject({
      kind: "ok",
      seller: { sellerLabel: "Dealer", province: null, bio: null },
    });
    expect(JSON.stringify(result)).not.toContain("vatKind");

    await t.run(async (ctx) => {
      const profile = await ctx.db
        .query("profiles")
        .withIndex("by_userId", (q) => q.eq("userId", SELLER))
        .unique();
      if (profile) {
        await ctx.db.patch("profiles", profile._id, {
          sellerType: "farming_business",
        });
      }
    });
    expect(await t.query(api.sellers.getSellerPage, { slug })).toMatchObject({
      seller: { sellerLabel: "Private seller" },
    });

    await t.run(async (ctx) => {
      const profile = await ctx.db
        .query("profiles")
        .withIndex("by_userId", (q) => q.eq("userId", SELLER))
        .unique();
      if (profile) {
        await ctx.db.patch("profiles", profile._id, {
          sellerType: undefined,
          location: "  ",
        });
      }
    });
    expect(await t.query(api.sellers.getSellerPage, { slug })).toMatchObject({
      seller: { sellerLabel: "Private seller", location: null },
    });
  });

  it("never shows the pending About text, only the approved one", async () => {
    const t = makeContext();
    const slug = await addSeller(t, {
      bio: "Approved text",
      bioPending: "Unreviewed text",
      bioStatus: "pending",
    });
    await addLot(t, { status: "sold" });
    const result = await t.query(api.sellers.getSellerPage, { slug });
    expect(result).toMatchObject({ seller: { bio: "Approved text" } });
    expect(JSON.stringify(result)).not.toContain("Unreviewed");
  });

  it("flags isOwn for the seller only, without exposing the id", async () => {
    const t = makeContext();
    const slug = await addSeller(t);
    await addLot(t, { status: "sold" });

    const own = await t
      .withIdentity({ subject: SELLER })
      .query(api.sellers.getSellerPage, { slug });
    expect(own).toMatchObject({ seller: { isOwn: true } });
    expectNoPrivateData(own);

    const other = await t
      .withIdentity({ subject: OTHER })
      .query(api.sellers.getSellerPage, { slug });
    expect(other).toMatchObject({ seller: { isOwn: false } });
  });

  it("hides reviews below three and shows the rating from three", async () => {
    const t = makeContext();
    const slug = await addSeller(t);
    const lotId = await addLot(t, { status: "sold" });

    await addReviews(t, 2, lotId);
    expect(await t.query(api.sellers.getSellerPage, { slug })).toMatchObject({
      seller: { reviews: null },
    });

    await t.run(async (ctx) => {
      await ctx.db.insert("reviews", {
        lotId,
        reviewerId: "reviewer_extra",
        revieweeId: SELLER,
        rating: 3,
        createdAt: NOW,
      });
    });
    // Ratings are 5, 4 and 3.
    expect(await t.query(api.sellers.getSellerPage, { slug })).toMatchObject({
      seller: { reviews: { avgRating: 4, count: 3 } },
    });
  });

  it("redirects an old slug to the current one", async () => {
    const t = makeContext();
    const oldSlug = await addSeller(t);
    await addLot(t, { status: "sold" });
    await t.run(async (ctx) => {
      const profile = await ctx.db
        .query("profiles")
        .withIndex("by_userId", (q) => q.eq("userId", SELLER))
        .unique();
      if (!profile) throw new Error("missing");
      const renamed = { ...profile, companyName: "Brand New Name" };
      await ctx.db.patch("profiles", profile._id, {
        companyName: "Brand New Name",
      });
      await assignSellerSlug(ctx, renamed);
    });

    expect(await t.query(api.sellers.getSellerPage, { slug: oldSlug })).toEqual(
      { kind: "redirect", slug: "brand-new-name" }
    );
    expect(
      await t.query(api.sellers.getSellerPage, { slug: "brand-new-name" })
    ).toMatchObject({ kind: "ok", seller: { publicName: "Brand New Name" } });
  });

  it("is not_found for a redirect whose seller has no public lots", async () => {
    const t = makeContext();
    const oldSlug = await addSeller(t);
    await t.run(async (ctx) => {
      const profile = await ctx.db
        .query("profiles")
        .withIndex("by_userId", (q) => q.eq("userId", SELLER))
        .unique();
      if (!profile) throw new Error("missing");
      await ctx.db.insert("sellerSlugRedirects", {
        slug: "ghost",
        userId: "nobody",
        createdAt: NOW,
      });
      await ctx.db.patch("profiles", profile._id, { slug: "other-slug" });
    });
    await addLot(t, { status: "draft" });
    expect(await t.query(api.sellers.getSellerPage, { slug: "ghost" })).toEqual(
      {
        kind: "not_found",
      }
    );
    expect(await t.query(api.sellers.getSellerPage, { slug: oldSlug })).toEqual(
      { kind: "not_found" }
    );
  });
});

describe("getSellerPageLots", () => {
  it("returns empty lists for an unknown slug", async () => {
    const t = makeContext();
    expect(await t.query(api.sellers.getSellerPageLots, { slug: "x" })).toEqual(
      {
        current: [],
        currentSales: [],
        sold: [],
        soldTotal: 0,
        soldTotalCapped: false,
      }
    );
  });

  it("lists current lots per published sale, soonest sale first, by lot number", async () => {
    const t = makeContext();
    const slug = await addSeller(t);
    const later = await addSale(t, "Later Sale");
    const sooner = await addSale(
      t,
      "Showroom stock: fixed-price tractors and implements"
    );
    await t.run(async (ctx) => {
      await ctx.db.patch("auctions", later, { endTime: NOW + 30 * HOUR });
      await ctx.db.patch("auctions", sooner, {
        endTime: NOW + 5 * HOUR,
        seedId: "wbt:auction:listings",
      });
    });
    const draftSale = await addSale(t, "Draft Sale", "draft");
    await addLot(t, { auctionId: later, lotNumber: 3, title: "Later 3" });
    await addLot(t, { auctionId: later, lotNumber: 1, title: "Later 1" });
    await addLot(t, { auctionId: later, title: "Later no number" });
    await addLot(t, { auctionId: sooner, lotNumber: 2, title: "Sooner 2" });
    await addLot(t, { auctionId: draftSale, lotNumber: 1, title: "In draft" });
    await addLot(t, {
      auctionId: later,
      lotNumber: 9,
      title: "Hidden",
      hiddenByFlags: true,
    });
    await addLot(t, { title: "Not in a sale" });

    const result = await t.query(api.sellers.getSellerPageLots, { slug });

    expect(result.current.map((lot) => lot.title)).toEqual([
      "Sooner 2",
      "Later 1",
      "Later 3",
      "Later no number",
    ]);
    expect(result.currentSales).toEqual([
      {
        auctionId: sooner,
        title: "Showroom stock auction",
        endTime: NOW + 5 * HOUR,
        lotCount: 1,
        capped: false,
      },
      {
        auctionId: later,
        title: "Later Sale",
        endTime: NOW + 30 * HOUR,
        lotCount: 3,
        capped: false,
      },
    ]);
    expectNoPrivateData(result);
    expect(JSON.stringify(result)).not.toContain("reservePrice");
  });

  it("returns one sale for a seller with lots in one sale", async () => {
    const t = makeContext();
    const slug = await addSeller(t);
    const sale = await addSale(t, "Only Sale");
    await addLot(t, { auctionId: sale, lotNumber: 1 });
    await addLot(t, { auctionId: sale, lotNumber: 2 });
    const result = await t.query(api.sellers.getSellerPageLots, { slug });
    expect(result.currentSales).toHaveLength(1);
    expect(result.currentSales[0]).toMatchObject({
      auctionId: sale,
      lotCount: 2,
      capped: false,
    });
  });

  it("uses the extended end time of a lot as the sale's end", async () => {
    const t = makeContext();
    const slug = await addSeller(t);
    const sale = await addSale(t);
    await addLot(t, { auctionId: sale, lotNumber: 1 });
    await addLot(t, {
      auctionId: sale,
      lotNumber: 2,
      extendedEndTime: NOW + 9 * HOUR,
    });
    const result = await t.query(api.sellers.getSellerPageLots, { slug });
    expect(result.currentSales[0].endTime).toBe(NOW + 9 * HOUR);
  });

  it("caps each sale's lots at 24 and flags the sale as capped", async () => {
    const t = makeContext();
    const slug = await addSeller(t);
    const sale = await addSale(t);
    const other = await addSale(t, "Other Sale");
    for (let i = 1; i <= 26; i++) {
      await addLot(t, { auctionId: sale, lotNumber: i });
    }
    await addLot(t, { auctionId: other, lotNumber: 1 });
    const result = await t.query(api.sellers.getSellerPageLots, { slug });
    const inSale = result.current.filter((lot) => lot.auctionId === sale);
    expect(inSale).toHaveLength(24);
    expect(inSale[23].lotNumber).toBe(24);
    const capped = result.currentSales.find((s) => s.auctionId === sale);
    expect(capped).toMatchObject({ lotCount: 26, capped: true });
    const small = result.currentSales.find((s) => s.auctionId === other);
    expect(small).toMatchObject({ lotCount: 1, capped: false });
  });

  it("flags every sale as capped when the read of assigned lots hit its limit", async () => {
    const t = makeContext();
    const slug = await addSeller(t);
    const sale = await addSale(t);
    await t.run(async (ctx) => {
      for (let i = 1; i <= 100; i++) {
        await ctx.db.insert("lots", {
          title: `Lot ${String(i)}`,
          make: "John Deere",
          model: "8R",
          year: 2020,
          operatingHours: 100,
          location: "Free State",
          reservePrice: 1000,
          startingPrice: 500,
          currentPrice: 800,
          minIncrement: 10,
          sellerId: SELLER,
          images: { additional: [] },
          status: "assigned",
          auctionId: sale,
          lotNumber: i,
        });
      }
    });
    const result = await t.query(api.sellers.getSellerPageLots, { slug });
    expect(result.current).toHaveLength(24);
    expect(result.currentSales[0]).toMatchObject({ capped: true });
  });

  it("lists sold lots newest first with price, date and photo", async () => {
    const t = makeContext();
    const slug = await addSeller(t);
    const storageId = await t.run(
      async (ctx) => await ctx.storage.store(new Blob(["img"]))
    );
    await addLot(t, {
      status: "sold",
      title: "Older",
      currentPrice: 100_000,
      settledAt: NOW - 10 * HOUR,
    });
    await addLot(t, {
      status: "sold",
      title: "Newer",
      currentPrice: 250_000,
      settledAt: NOW - HOUR,
      images: { front: storageId, additional: [] },
      winnerId: "buyer_clerk_id",
    });
    await addLot(t, { status: "sold", title: "Undated", currentPrice: 5 });

    const result = await t.query(api.sellers.getSellerPageLots, { slug });

    expect(result.sold.map((lot) => lot.title)).toEqual([
      "Newer",
      "Older",
      "Undated",
    ]);
    expect(result.sold[0]).toMatchObject({
      soldPrice: 250_000,
      soldAt: NOW - HOUR,
    });
    expect(result.sold[0].image).toEqual(expect.any(String));
    expect(result.sold[1].image).toBeNull();
    expect(result.sold[2].soldAt).toBeNull();
    expect(result.soldTotal).toBe(3);
    expectNoPrivateData(result);
    expect(JSON.stringify(result)).not.toContain("buyer_clerk_id");
  });

  it("follows an old slug like the current one", async () => {
    const t = makeContext();
    const slug = await addSeller(t);
    await addLot(t, { status: "sold", title: "Sold one" });
    await t.run(async (ctx) => {
      const profile = await ctx.db
        .query("profiles")
        .withIndex("by_userId", (q) => q.eq("userId", SELLER))
        .unique();
      if (!profile) throw new Error("missing");
      await ctx.db.patch("profiles", profile._id, { slug: "renamed" });
      await ctx.db.insert("sellerSlugRedirects", {
        slug,
        userId: SELLER,
        createdAt: NOW,
      });
    });
    const result = await t.query(api.sellers.getSellerPageLots, { slug });
    expect(result.sold.map((lot) => lot.title)).toEqual(["Sold one"]);
  });
});

describe("sold counts stop at SOLD_COUNT_CAP", () => {
  it.each([
    { label: "under the cap", sold: 3, count: 3, capped: false },
    {
      label: "at the cap",
      sold: SOLD_COUNT_CAP,
      count: SOLD_COUNT_CAP,
      capped: false,
    },
    {
      label: "over the cap",
      sold: SOLD_COUNT_CAP + 1,
      count: SOLD_COUNT_CAP,
      capped: true,
    },
  ])("$label", async ({ sold, count, capped }) => {
    const t = makeContext();
    const slug = await addSeller(t);
    await addSoldLots(t, sold);

    const page = await t.query(api.sellers.getSellerPage, { slug });
    expect(page).toMatchObject({
      kind: "ok",
      seller: { soldCount: count, soldCountCapped: capped },
    });

    const lots = await t.query(api.sellers.getSellerPageLots, { slug });
    expect(lots.soldTotal).toBe(count);
    expect(lots.soldTotalCapped).toBe(capped);
    expect(lots.sold).toHaveLength(Math.min(sold, 50));
  });

  it("reads at most the cap plus a few documents, however many have sold", async () => {
    // Convex enforces a per-transaction read limit; here it sits well below
    // the number of sold lots, so counting by collect() would throw.
    const t = convexTest({
      schema,
      modules,
      transactionLimits: { documentsRead: SOLD_COUNT_CAP + 200 },
    });
    const slug = await addSeller(t);
    await addSoldLots(t, SOLD_COUNT_CAP * 2);

    expect(await t.query(api.sellers.getSellerPage, { slug })).toMatchObject({
      seller: { soldCount: SOLD_COUNT_CAP, soldCountCapped: true },
    });
    const lots = await t.query(api.sellers.getSellerPageLots, { slug });
    expect(lots).toMatchObject({
      soldTotal: SOLD_COUNT_CAP,
      soldTotalCapped: true,
    });
  });
});

describe("getSellerPageReviews", () => {
  it("is empty below three reviews", async () => {
    const t = makeContext();
    const slug = await addSeller(t);
    const lotId = await addLot(t, { status: "sold" });
    await addReviews(t, 2, lotId);
    expect(
      await t.query(api.sellers.getSellerPageReviews, {
        slug,
        paginationOpts: PAGE,
      })
    ).toEqual({ page: [], isDone: true, continueCursor: "" });
  });

  it("is empty for an unknown slug", async () => {
    const t = makeContext();
    expect(
      await t.query(api.sellers.getSellerPageReviews, {
        slug: "nope",
        paginationOpts: PAGE,
      })
    ).toEqual({ page: [], isDone: true, continueCursor: "" });
  });

  it("returns reviews newest first with first names only", async () => {
    const t = makeContext();
    const slug = await addSeller(t);
    const lotId = await addLot(t, { status: "sold" });
    await addReviews(t, 4, lotId);
    await t.run(async (ctx) => {
      await ctx.db.insert("reviews", {
        lotId,
        reviewerId: "ghost_reviewer",
        revieweeId: SELLER,
        rating: 1,
        createdAt: NOW - 50 * HOUR,
      });
    });

    const result = await t.query(api.sellers.getSellerPageReviews, {
      slug,
      paginationOpts: PAGE,
    });

    expect(result.page.map((r) => r.reviewerFirstName)).toEqual([
      "Reviewer0",
      "Reviewer1",
      "Reviewer2",
      "Reviewer3",
      "Buyer",
    ]);
    expect(result.page[0]).toEqual({
      rating: 5,
      comment: "Comment 0",
      createdAt: NOW,
      reviewerFirstName: "Reviewer0",
      response: { text: "Thanks!", createdAt: NOW },
    });
    const json = JSON.stringify(result);
    expect(json).not.toContain("Surname");
    expect(json).not.toContain("reviewer0@private.example");
    expect(json).not.toContain("reviewer_0_clerk_id");
    expect(json).not.toContain("lotId");
  });

  it("uses the account name, and falls back to the public name when there is none", async () => {
    const t = makeContext();
    const slug = await addSeller(t);
    const lotId = await addLot(t, { status: "sold" });
    await addReviews(t, 3, lotId);
    await t.run(async (ctx) => {
      const reviewer = await ctx.db
        .query("profiles")
        .withIndex("by_userId", (q) => q.eq("userId", "reviewer_1_clerk_id"))
        .unique();
      if (reviewer) {
        await ctx.db.patch("profiles", reviewer._id, {
          name: undefined,
          publicName: "Sipho D.",
        });
      }
      const other = await ctx.db
        .query("profiles")
        .withIndex("by_userId", (q) => q.eq("userId", "reviewer_2_clerk_id"))
        .unique();
      if (other) {
        await ctx.db.patch("profiles", other._id, {
          publicName: "Ndlovu Farms",
        });
      }
    });
    const result = await t.query(api.sellers.getSellerPageReviews, {
      slug,
      paginationOpts: PAGE,
    });
    const names = result.page.map((r) => r.reviewerFirstName);
    expect(names).toContain("Sipho");
    expect(names).toContain("Reviewer2");
    expect(names).not.toContain("Ndlovu");
  });
});

describe("getSellerSlugByUserId", () => {
  it("returns null for a seller with no public lot", async () => {
    const t = makeContext();
    await addSeller(t);
    await addLot(t, { status: "draft" });
    expect(
      await t.query(api.sellers.getSellerSlugByUserId, { userId: SELLER })
    ).toBeNull();
  });

  it("returns the slug, or null when there is none", async () => {
    const t = makeContext();
    const slug = await addSeller(t);
    await addLot(t, { status: "sold" });
    await addProfile(t, OTHER);
    expect(
      await t.query(api.sellers.getSellerSlugByUserId, { userId: SELLER })
    ).toBe(slug);
    expect(
      await t.query(api.sellers.getSellerSlugByUserId, { userId: OTHER })
    ).toBeNull();
    expect(
      await t.query(api.sellers.getSellerSlugByUserId, { userId: "nobody" })
    ).toBeNull();
  });
});

describe("getLotById seller link", () => {
  it("returns the public name and slug of a seller with a page", async () => {
    const t = makeContext();
    const slug = await addSeller(t, { publicName: "Nkosi Boerdery" });
    const auctionId = await addSale(t);
    const lotId = await addLot(t, { auctionId });

    const detail = await t.query(api.auctions.getLotById, { lotId });
    expect(detail?.sellerSlug).toBe(slug);
    expect(detail?.sellerPublicName).toBe("Nkosi Boerdery");
    const json = JSON.stringify(detail);
    expect(json).not.toContain("Thandi");
    expect(json).not.toContain("seller@private.example");
  });

  it("leaves both fields out when the seller has no slug", async () => {
    const t = makeContext();
    await addProfile(t, SELLER, { role: "seller", publicName: "No Slug Ltd" });
    const auctionId = await addSale(t);
    const lotId = await addLot(t, { auctionId });

    const detail = await t.query(api.auctions.getLotById, { lotId });
    expect(detail?.sellerSlug).toBeUndefined();
    expect(detail?.sellerPublicName).toBeUndefined();
  });

  it("leaves both fields out when the seller has no public name", async () => {
    const t = makeContext();
    await addProfile(t, SELLER, { role: "seller", slug: "some-slug" });
    const auctionId = await addSale(t);
    const lotId = await addLot(t, { auctionId });

    const detail = await t.query(api.auctions.getLotById, { lotId });
    expect(detail?.sellerSlug).toBeUndefined();
    expect(detail?.sellerPublicName).toBeUndefined();
  });

  it("leaves both fields out when the seller page would not exist", async () => {
    const t = makeContext();
    await addSeller(t, { publicName: "Nkosi Boerdery" });
    // Assigned but in a draft sale: not public, so the page is not_found.
    const auctionId = await addSale(t, "Draft Sale", "draft");
    const lotId = await addLot(t, { auctionId });

    const detail = await t.query(api.auctions.getLotById, { lotId });
    expect(detail?.sellerSlug).toBeUndefined();
    expect(detail?.sellerPublicName).toBeUndefined();
  });
});

describe("reporting a seller", () => {
  /**
   * Seeds a seller with a public lot and a signed-in reporter.
   *
   * @param t - Test context
   * @returns The seller's slug
   */
  async function seed(t: Ctx): Promise<string> {
    const slug = await addSeller(t);
    await addLot(t, { status: "sold" });
    await addProfile(t, OTHER);
    return slug;
  }

  const asReporter = (t: Ctx) => t.withIdentity({ subject: OTHER });

  it("reportSellerBySlug files a report against the seller", async () => {
    const t = makeContext();
    const slug = await seed(t);
    await expect(
      asReporter(t).mutation(api.profileFlags.reportSellerBySlug, {
        slug,
        reason: "misleading_listing",
        details: "Photos are not of the machine",
      })
    ).resolves.toEqual({ success: true });

    const flags = await t.run(
      async (ctx) => await ctx.db.query("profileFlags").collect()
    );
    expect(flags).toHaveLength(1);
    expect(flags[0]).toMatchObject({
      reportedUserId: SELLER,
      reporterId: OTHER,
      reason: "misleading_listing",
      status: "pending",
    });
  });

  it("resolves an old slug", async () => {
    const t = makeContext();
    const slug = await seed(t);
    await t.run(async (ctx) => {
      const profile = await ctx.db
        .query("profiles")
        .withIndex("by_userId", (q) => q.eq("userId", SELLER))
        .unique();
      if (!profile) throw new Error("missing");
      await ctx.db.patch("profiles", profile._id, { slug: "renamed" });
      await ctx.db.insert("sellerSlugRedirects", {
        slug,
        userId: SELLER,
        createdAt: NOW,
      });
    });
    await asReporter(t).mutation(api.profileFlags.reportSellerBySlug, {
      slug,
      reason: "suspected_fraud",
    });
    const flags = await t.run(
      async (ctx) => await ctx.db.query("profileFlags").collect()
    );
    expect(flags[0]).toMatchObject({ reportedUserId: SELLER });
  });

  it("rejects an unknown slug", async () => {
    const t = makeContext();
    await seed(t);
    await expect(
      asReporter(t).mutation(api.profileFlags.reportSellerBySlug, {
        slug: "nobody",
        reason: "other",
      })
    ).rejects.toThrow("Seller not found");
  });

  it("rejects a redirect whose seller is gone", async () => {
    const t = makeContext();
    await seed(t);
    await t.run(async (ctx) => {
      await ctx.db.insert("sellerSlugRedirects", {
        slug: "orphan",
        userId: "deleted_user",
        createdAt: NOW,
      });
    });
    await expect(
      asReporter(t).mutation(api.profileFlags.reportSellerBySlug, {
        slug: "orphan",
        reason: "other",
      })
    ).rejects.toThrow("Seller not found");
  });

  it("rejects a seller whose page does not exist yet", async () => {
    const t = makeContext();
    const slug = await addSeller(t);
    await addLot(t, { status: "pending_review" });
    await addProfile(t, OTHER);
    await expect(
      asReporter(t).mutation(api.profileFlags.reportSellerBySlug, {
        slug,
        reason: "other",
      })
    ).rejects.toThrow("Seller not found");
  });

  it("asks a signed-out caller to sign in before saying anything about the slug", async () => {
    const t = makeContext();
    await seed(t);
    const error: unknown = await t
      .mutation(api.profileFlags.reportSellerBySlug, {
        slug: "nobody",
        reason: "other",
      })
      .then(
        () => null,
        (e: unknown) => e
      );
    expect(error).toBeInstanceOf(Error);
    expect(String(error)).not.toContain("Seller not found");
  });

  it("applies the self-report and duplicate rules", async () => {
    const t = makeContext();
    const slug = await seed(t);
    await expect(
      t
        .withIdentity({ subject: SELLER })
        .mutation(api.profileFlags.reportSellerBySlug, {
          slug,
          reason: "other",
        })
    ).rejects.toThrow("You cannot report your own profile");

    await asReporter(t).mutation(api.profileFlags.reportSellerBySlug, {
      slug,
      reason: "offensive_content",
    });
    await expect(
      asReporter(t).mutation(api.profileFlags.reportSellerBySlug, {
        slug,
        reason: "other",
      })
    ).rejects.toThrow("You have already reported this profile");
  });

  it("requires a signed-in reporter", async () => {
    const t = makeContext();
    const slug = await seed(t);
    await expect(
      t.mutation(api.profileFlags.reportSellerBySlug, { slug, reason: "other" })
    ).rejects.toThrow();
  });

  it("accepts the new reasons and rejects the retired ones", async () => {
    const t = makeContext();
    const slug = await seed(t);
    await expect(
      asReporter(t).mutation(api.profileFlags.reportSellerBySlug, {
        slug,
        reason: "offensive_content",
      })
    ).resolves.toEqual({ success: true });
    await expect(
      asReporter(t).mutation(api.profileFlags.reportSellerBySlug, {
        slug,
        // Retired reason: the validator refuses it for new reports.
        reason: "fake_account" as never,
      })
    ).rejects.toThrow();
  });

  it("admins still list reports that carry a retired reason", async () => {
    const t = makeContext();
    await seed(t);
    await addProfile(t, ADMIN, { role: "admin" });
    await t.run(async (ctx) => {
      await ctx.db.insert("profileFlags", {
        reportedUserId: SELLER,
        reporterId: OTHER,
        reason: "fake_account",
        status: "pending",
        createdAt: NOW,
      });
      await ctx.db.insert("profileFlags", {
        reportedUserId: SELLER,
        reporterId: "another",
        reason: "suspected_fraud",
        status: "pending",
        createdAt: NOW,
      });
    });
    const flags = await t
      .withIdentity({ subject: ADMIN })
      .query(api.profileFlags.getAllPendingProfileFlags, {});
    expect(flags.map((f) => f.reason).sort()).toEqual([
      "fake_account",
      "suspected_fraud",
    ]);
  });
});

describe("sold lots hidden by reports (#570)", () => {
  /**
   * Inserts `count` lots for the seller in one transaction.
   *
   * @param t - Test context
   * @param count - How many lots
   * @param extra - Lot fields to set
   */
  async function addMany(
    t: Ctx,
    count: number,
    extra: Partial<Doc<"lots">>
  ): Promise<void> {
    await t.run(async (ctx) => {
      for (let i = 0; i < count; i++) {
        await ctx.db.insert("lots", {
          title: `Many ${String(i)}`,
          make: "John Deere",
          model: "8R",
          year: 2020,
          operatingHours: 100,
          location: "Free State",
          reservePrice: 1000,
          startingPrice: 500,
          currentPrice: 800,
          minIncrement: 10,
          sellerId: SELLER,
          images: { additional: [] },
          status: "sold",
          ...extra,
        });
      }
    });
  }

  it("cannot make a seller page, slug lookup or seller link exist", async () => {
    const t = makeContext();
    const slug = await addSeller(t, { publicName: "Nkosi Boerdery" });
    const lotId = await addLot(t, { status: "sold", hiddenByFlags: true });

    expect(await t.query(api.sellers.getSellerPage, { slug })).toEqual({
      kind: "not_found",
    });
    expect(
      await t.query(api.sellers.getSellerSlugByUserId, { userId: SELLER })
    ).toBeNull();
    expect(
      await t.query(api.sellers.getSellerPageLots, { slug })
    ).toMatchObject({ sold: [], soldTotal: 0, soldTotalCapped: false });
    // The seller still sees their own lot, without a link to a missing page.
    const detail = await t
      .withIdentity({ subject: SELLER })
      .query(api.auctions.getLotById, { lotId });
    expect(detail).not.toBeNull();
    expect(detail?.sellerSlug).toBeUndefined();
  });

  it("leaves them out of the sold list, the counts and the province", async () => {
    const t = makeContext();
    const slug = await addSeller(t);
    await addLot(t, { status: "sold", title: "Shown", province: "gauteng" });
    await addLot(t, {
      status: "sold",
      title: "Restored",
      province: "gauteng",
      hiddenByFlags: false,
    });
    await addLot(t, {
      status: "sold",
      title: "Hidden",
      province: "limpopo",
      hiddenByFlags: true,
    });

    const lots = await t.query(api.sellers.getSellerPageLots, { slug });
    expect(lots.sold.map((lot) => lot.title).sort()).toEqual([
      "Restored",
      "Shown",
    ]);
    expect(lots.soldTotal).toBe(2);
    expect(await t.query(api.sellers.getSellerPage, { slug })).toMatchObject({
      seller: { soldCount: 2, province: "gauteng" },
    });
  });

  it("fills the list and keeps the count exact when the newest lots are hidden", async () => {
    const t = makeContext();
    const slug = await addSeller(t);
    await addMany(t, 30, {});
    await addMany(t, 30, { hiddenByFlags: false });
    await addMany(t, 60, { hiddenByFlags: true });

    const lots = await t.query(api.sellers.getSellerPageLots, { slug });
    expect(lots.sold).toHaveLength(50);
    expect(lots).toMatchObject({ soldTotal: 60, soldTotalCapped: false });
  });

  it.each([
    { extra: 0, capped: false },
    { extra: 1, capped: true },
  ])(
    "counts only shown lots at the cap ($extra over)",
    async ({ extra, capped }) => {
      const t = makeContext();
      const slug = await addSeller(t);
      await addMany(t, SOLD_COUNT_CAP - 5, {});
      await addMany(t, 20, { hiddenByFlags: true });
      await addMany(t, 5 + extra, { hiddenByFlags: false });

      expect(await t.query(api.sellers.getSellerPage, { slug })).toMatchObject({
        seller: { soldCount: SOLD_COUNT_CAP, soldCountCapped: capped },
      });
    }
  );

  it("does not let hidden assigned lots use up the read of current lots", async () => {
    const t = makeContext();
    const slug = await addSeller(t);
    const auctionId = await addSale(t);
    await addMany(t, 100, {
      status: "assigned",
      auctionId,
      hiddenByFlags: true,
    });
    await addLot(t, { auctionId, title: "Visible" });

    const lots = await t.query(api.sellers.getSellerPageLots, { slug });
    expect(lots.current.map((lot) => lot.title)).toEqual(["Visible"]);
    expect(lots.currentSales).toMatchObject([{ lotCount: 1, capped: false }]);
  });
});

describe("sold lots switched off for seller pages (#570)", () => {
  /**
   * Stores the site-wide setting.
   *
   * @param t - Test context
   * @param value - Whether seller pages show sold lots
   */
  async function setShowSold(t: Ctx, value: boolean): Promise<void> {
    await t.run(async (ctx) => {
      await ctx.db.insert("settings", {
        key: "seller_page_sold_lots",
        value,
        description: "test",
        updatedAt: NOW,
      });
    });
  }

  it("sends no sold rows and no count, to visitors and to the seller", async () => {
    const t = makeContext();
    const slug = await addSeller(t);
    const auctionId = await addSale(t);
    await addLot(t, { auctionId, lotNumber: 1, title: "Current one" });
    await addLot(t, { status: "sold", title: "Sold one" });
    await setShowSold(t, false);

    for (const viewer of [t, t.withIdentity({ subject: SELLER })]) {
      expect(
        await viewer.query(api.sellers.getSellerPage, { slug })
      ).toMatchObject({
        kind: "ok",
        seller: { soldCount: 0, soldCountCapped: false },
      });
      const lots = await viewer.query(api.sellers.getSellerPageLots, { slug });
      expect(lots).toMatchObject({
        sold: [],
        soldTotal: 0,
        soldTotalCapped: false,
      });
      expect(lots.current.map((lot) => lot.title)).toEqual(["Current one"]);
      expect(JSON.stringify(lots)).not.toContain("Sold one");
    }
  });

  it("keeps the page, its links and its sitemap entry with only sold lots", async () => {
    const t = makeContext();
    const slug = await addSeller(t);
    await addLot(t, { status: "sold" });
    await setShowSold(t, false);

    expect(await t.query(api.sellers.getSellerPage, { slug })).toMatchObject({
      kind: "ok",
    });
    expect(
      await t.query(api.sellers.getSellerSlugByUserId, { userId: SELLER })
    ).toBe(slug);
    const sitemap = await t.query(api.sitemap.getSitemapPage, {
      section: "sellers",
      cursor: null,
    });
    expect(sitemap.entries.map((entry) => entry.key)).toEqual([slug]);
  });

  it("shows sold lots again when switched back on", async () => {
    const t = makeContext();
    const slug = await addSeller(t);
    await addLot(t, { status: "sold", title: "Sold one" });
    await setShowSold(t, true);

    expect(await t.query(api.sellers.getSellerPage, { slug })).toMatchObject({
      seller: { soldCount: 1 },
    });
    const lots = await t.query(api.sellers.getSellerPageLots, { slug });
    expect(lots.sold.map((lot) => lot.title)).toEqual(["Sold one"]);
  });
});
