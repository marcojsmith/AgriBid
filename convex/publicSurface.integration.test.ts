/// <reference types="vite/client" />

import { describe, it, expect } from "vitest";
import { convexTest } from "convex-test";

import * as auctions from "./auctions";
import * as bidQueries from "./auctions/queries/bids";
import * as browseQueries from "./auctions/queries/browse";
import * as messages from "./messages";
import * as profileFlags from "./profileFlags";
import * as reviews from "./reviews";
import * as userActivity from "./userActivity";
import { api } from "./_generated/api";
import schema from "./schema";

const modules = import.meta.glob("./**/*.*s");

/** Account id of the admin who created the sale; must stay private. */
const ADMIN = "user_admin_secret";
const COMMISSION = 0.07;
const PAGE = { numItems: 10, cursor: null };

/**
 * Seeds an admin profile and one published sale with creator and fee defaults.
 *
 * @returns The test context and the sale id
 */
async function seedSale() {
  const t = convexTest(schema, modules);
  const auctionId = await t.run(async (ctx) => {
    await ctx.db.insert("profiles", {
      userId: ADMIN,
      role: "admin",
      isVerified: true,
      createdAt: 1,
      updatedAt: 1,
    });
    return await ctx.db.insert("auctions", {
      title: "Sale",
      status: "published",
      startTime: 1,
      endTime: 2,
      defaultBuyerPremiumPct: 0.1,
      defaultSellerCommissionPct: COMMISSION,
      createdBy: ADMIN,
      createdAt: 1,
      updatedAt: 1,
    });
  });
  return { t, auctionId };
}

describe("public sale responses", () => {
  it("omit the creator and the seller commission", async () => {
    const { t, auctionId } = await seedSale();

    const list = await t.query(api.auctions.getPublishedAuctions, {
      paginationOpts: PAGE,
    });
    const header = await t.query(api.auctions.getPublishedAuction, {
      auctionId,
    });

    expect(list.page).toHaveLength(1);
    expect(header).not.toBeNull();
    for (const sale of [list.page[0], header]) {
      expect(sale).not.toHaveProperty("createdBy");
      expect(sale).not.toHaveProperty("defaultSellerCommissionPct");
      expect(sale).toHaveProperty("defaultBuyerPremiumPct", 0.1);
    }
    expect(JSON.stringify([list, header])).not.toContain(ADMIN);
  });

  it("keep both fields on the admin queries", async () => {
    const { t, auctionId } = await seedSale();
    const admin = t.withIdentity({ subject: ADMIN });
    const expected = {
      createdBy: ADMIN,
      defaultSellerCommissionPct: COMMISSION,
    };

    const all = await admin.query(api.auctions.getAllAuctions, {});
    const one = await admin.query(api.auctions.getAuctionById, { auctionId });

    expect(all[0]).toMatchObject(expected);
    expect(one).toMatchObject(expected);
  });
});

describe("retired public functions", () => {
  it.each<[string, object, string]>([
    ["auctions", auctions, "getSellerInfo"],
    ["auctions", auctions, "getSellerListings"],
    ["auctions", auctions, "getMyBids"],
    ["auctions", auctions, "getMyBidsCount"],
    ["auctions/queries/browse", browseQueries, "getSellerInfo"],
    ["auctions/queries/browse", browseQueries, "getSellerListings"],
    ["auctions/queries/bids", bidQueries, "getMyBids"],
    ["auctions/queries/bids", bidQueries, "getMyBidsCount"],
    ["auctions/queries/bids", bidQueries, "getMyBidsStats"],
    ["reviews", reviews, "getSellerReviews"],
    ["userActivity", userActivity, "getSellerActivity"],
    ["profileFlags", profileFlags, "reportProfile"],
    ["messages", messages, "startConversation"],
  ])("%s no longer exports %s", (_module, exported, name) => {
    expect(Object.keys(exported)).not.toContain(name);
  });
});
