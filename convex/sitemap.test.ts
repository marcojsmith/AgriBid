/// <reference types="vite/client" />
import { describe, expect, it } from "vitest";
import { convexTest } from "convex-test";

import { api } from "./_generated/api";
import { SITEMAP_PAGE_SIZE } from "./sitemap";
import schema from "./schema";
import type { Doc, Id } from "./_generated/dataModel";

const modules = import.meta.glob("./**/*.*s");

type TestContext = ReturnType<typeof makeContext>;
type Section = "sales" | "lots" | "sellers";

/**
 * Builds a convex-test backend.
 *
 * @returns The test context
 */
function makeContext() {
  return convexTest(schema, modules);
}

/**
 * Inserts a sale.
 *
 * @param t - Test context
 * @param status - Sale status
 * @returns The sale id
 */
async function makeSale(
  t: TestContext,
  status: Doc<"auctions">["status"]
): Promise<Id<"auctions">> {
  return await t.run((ctx) =>
    ctx.db.insert("auctions", {
      title: "Sale",
      startTime: 1,
      endTime: 2,
      status,
      createdBy: "admin",
      createdAt: 1,
      updatedAt: 500,
    })
  );
}

/**
 * Inserts a lot.
 *
 * @param t - Test context
 * @param o - Field overrides
 * @returns The lot id
 */
async function makeLot(
  t: TestContext,
  o: Partial<Doc<"lots">> = {}
): Promise<Id<"lots">> {
  return await t.run((ctx) =>
    ctx.db.insert("lots", {
      title: "Tractor",
      make: "New Holland",
      model: "T6070",
      year: 2020,
      operatingHours: 10,
      location: "Malmesbury",
      reservePrice: 1,
      startingPrice: 1,
      currentPrice: 1,
      minIncrement: 1,
      sellerId: "seller",
      status: "assigned",
      images: {},
      ...o,
    })
  );
}

/**
 * Inserts a seller profile with a page slug.
 *
 * @param t - Test context
 * @param userId - Account id
 * @param slug - Page slug, omitted for a profile without one
 */
async function makeSeller(t: TestContext, userId: string, slug?: string) {
  await t.run(async (ctx) => {
    await ctx.db.insert("profiles", {
      userId,
      role: "seller",
      isVerified: true,
      publicName: "Public Name",
      slug,
      createdAt: 1,
      updatedAt: 999,
    });
  });
}

/**
 * Reads every page of a section.
 *
 * @param t - Test context
 * @param section - The section
 * @returns All entries
 */
async function readAll(t: TestContext, section: Section) {
  const entries: { key: string; lastModified?: number }[] = [];
  let cursor: string | null = null;
  for (;;) {
    const page: {
      entries: { key: string; lastModified?: number }[];
      isDone: boolean;
      continueCursor: string;
    } = await t.query(api.sitemap.getSitemapPage, { section, cursor });
    entries.push(...page.entries);
    if (page.isDone) return entries;
    cursor = page.continueCursor;
  }
}

/**
 * The keys of a section.
 *
 * @param t - Test context
 * @param section - The section
 * @returns Ids or slugs, sorted
 */
async function keys(t: TestContext, section: Section) {
  return (await readAll(t, section)).map((entry) => entry.key).sort();
}

describe("sitemap sales", () => {
  it("lists published and closed sales, never drafts", async () => {
    const t = makeContext();
    const published = await makeSale(t, "published");
    const closed = await makeSale(t, "closed");
    await makeSale(t, "draft");

    expect(await keys(t, "sales")).toEqual([published, closed].sort());
    expect((await readAll(t, "sales"))[0].lastModified).toBe(500);
  });
});

describe("sitemap lots", () => {
  it("lists only lots of non-draft sales that anyone can open", async () => {
    const t = makeContext();
    const published = await makeSale(t, "published");
    const closed = await makeSale(t, "closed");
    const draft = await makeSale(t, "draft");
    const gone = await makeSale(t, "published");
    await t.run((ctx) => ctx.db.delete("auctions", gone));

    const visible = [
      await makeLot(t, { auctionId: published }),
      await makeLot(t, { auctionId: published, status: "under_consideration" }),
      await makeLot(t, { auctionId: closed, status: "sold" }),
      await makeLot(t, { auctionId: closed, status: "unsold" }),
    ];
    await makeLot(t, { auctionId: draft });
    await makeLot(t, { auctionId: gone });
    await makeLot(t, { auctionId: published, hiddenByFlags: true });
    await makeLot(t, { auctionId: published, status: "approved" });
    await makeLot(t, { auctionId: published, status: "pending_review" });
    await makeLot(t, { status: "unsold" });

    expect(await keys(t, "lots")).toEqual(visible.sort());
  });

  it("does not show a signed-in admin more than anyone else", async () => {
    const t = makeContext();
    const draft = await makeSale(t, "draft");
    await makeLot(t, { auctionId: draft });
    await t.run(async (ctx) => {
      await ctx.db.insert("profiles", {
        userId: "admin",
        role: "admin",
        isVerified: true,
        createdAt: 1,
        updatedAt: 1,
      });
    });

    const page = await t
      .withIdentity({ subject: "admin" })
      .query(api.sitemap.getSitemapPage, { section: "lots", cursor: null });

    expect(page.entries).toEqual([]);
  });

  it("dates a lot by its latest save or settlement", async () => {
    const t = makeContext();
    const sale = await makeSale(t, "published");
    await makeLot(t, { auctionId: sale, updatedAt: 100, settledAt: 200 });

    expect((await readAll(t, "lots"))[0].lastModified).toBe(200);
  });

  it("pages through more lots than one page holds", async () => {
    const t = makeContext();
    const sale = await makeSale(t, "published");
    const count = SITEMAP_PAGE_SIZE.lots + 5;
    for (let i = 0; i < count; i += 1) await makeLot(t, { auctionId: sale });

    expect(await readAll(t, "lots")).toHaveLength(count);
  });
});

describe("sitemap sellers", () => {
  it("lists sellers whose page exists for an anonymous visitor", async () => {
    const t = makeContext();
    const published = await makeSale(t, "published");
    const draft = await makeSale(t, "draft");

    await makeSeller(t, "with-current", "current-seller");
    await makeLot(t, {
      sellerId: "with-current",
      auctionId: published,
      updatedAt: 300,
    });
    // Sold history keeps a page even when the lot left its sale.
    await makeSeller(t, "with-sold", "sold-seller");
    await makeLot(t, { sellerId: "with-sold", status: "sold" });
    await makeSeller(t, "with-draft", "draft-seller");
    await makeLot(t, { sellerId: "with-draft", auctionId: draft });
    await makeSeller(t, "with-hidden", "hidden-seller");
    await makeLot(t, {
      sellerId: "with-hidden",
      auctionId: published,
      hiddenByFlags: true,
    });
    await makeSeller(t, "with-hidden-sold", "hidden-sold-seller");
    await makeLot(t, {
      sellerId: "with-hidden-sold",
      status: "sold",
      hiddenByFlags: true,
    });
    await makeSeller(t, "with-unsold", "unsold-seller");
    await makeLot(t, { sellerId: "with-unsold", status: "unsold" });
    await makeSeller(t, "with-none", "empty-seller");
    await makeSeller(t, "no-slug");
    await makeLot(t, { sellerId: "no-slug", status: "sold" });

    const entries = await readAll(t, "sellers");

    expect(entries.map((e) => e.key).sort()).toEqual([
      "current-seller",
      "sold-seller",
    ]);
    expect(entries.find((e) => e.key === "current-seller")?.lastModified).toBe(
      300
    );
    for (const { key } of entries) {
      const page = await t.query(api.sellers.getSellerPage, { slug: key });
      expect(page.kind).toBe("ok");
    }
    expect(JSON.stringify(entries)).not.toContain("with-");
    expect(JSON.stringify(entries)).not.toContain("Public Name");
  });

  it("dates a seller by the latest save or settlement of a public lot", async () => {
    const t = makeContext();
    const sale = await makeSale(t, "published");
    await makeSeller(t, "u1", "one");
    await makeLot(t, {
      sellerId: "u1",
      status: "sold",
      updatedAt: 100,
      settledAt: 900,
    });
    await makeLot(t, { sellerId: "u1", auctionId: sale, updatedAt: 400 });
    // Newest of all, but hidden by reports: not a date to publish.
    await makeLot(t, {
      sellerId: "u1",
      status: "sold",
      updatedAt: 5000,
      hiddenByFlags: true,
    });

    expect(await readAll(t, "sellers")).toEqual([
      { key: "one", lastModified: 900 },
    ]);
  });

  it("omits the date when no public lot has one", async () => {
    const t = makeContext();
    await makeSeller(t, "u1", "one");
    await makeLot(t, { sellerId: "u1", status: "sold" });

    expect(await readAll(t, "sellers")).toEqual([{ key: "one" }]);
  });

  it("pages through more sellers than one page holds", async () => {
    const t = makeContext();
    const count = SITEMAP_PAGE_SIZE.sellers + 3;
    for (let i = 0; i < count; i += 1) {
      await makeSeller(t, `user-${String(i)}`, `seller-${String(i)}`);
      await makeLot(t, { sellerId: `user-${String(i)}`, status: "sold" });
    }

    expect(await readAll(t, "sellers")).toHaveLength(count);
  });
});
