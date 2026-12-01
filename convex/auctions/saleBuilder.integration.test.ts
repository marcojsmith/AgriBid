/// <reference types="vite/client" />

import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";

import { api } from "../_generated/api";
import schema from "../schema";

const modules = {
  ...import.meta.glob("../**/*.ts"),
  ...Object.fromEntries(
    Object.entries(import.meta.glob("./**/*.ts")).map(([path, loader]) => [
      "../auctions/" + path.slice(2),
      loader,
    ])
  ),
};
const sales = api.auctions.mutations.adminCrud;
const assignment = api.auctions.mutations.assignment;

async function setup() {
  const t = convexTest(schema, modules);
  const now = Date.now();
  await t.run(async (ctx) => {
    await ctx.db.insert("profiles", {
      userId: "admin",
      name: "Administrator",
      role: "admin",
      isVerified: true,
      kycStatus: "verified",
      createdAt: now,
      updatedAt: now,
    });
  });
  const admin = t.withIdentity({ subject: "admin" });
  const auctionId = await admin.mutation(sales.createAuction, {
    title: "Equipment sale",
    location: "Online",
    startTime: now - 60_000,
    endTime: now + 3_600_000,
  });
  const createLot = (ready = true) =>
    t.run(async (ctx) => {
      const images = ready
        ? await Promise.all(
            Array.from({ length: 8 }, (_, index) =>
              ctx.storage.store(
                new Blob([String(index)], { type: "image/jpeg" })
              )
            )
          )
        : [];
      return ctx.db.insert("lots", {
        title: "Tractor",
        make: "John Deere",
        model: "1140",
        year: 1986,
        operatingHours: 5100,
        location: "Pretoria",
        province: "gauteng",
        collectionAddress: ready ? "encrypted" : undefined,
        images,
        reservePrice: ready ? 0 : 1,
        startingPrice: 1000,
        currentPrice: 1000,
        minIncrement: 100,
        sellerId: "seller",
        status: "approved",
        createdAt: now,
        updatedAt: now,
      });
    });
  return { t, admin, auctionId, createLot, now };
}

describe("sale builder", () => {
  it("gates publication and published additions on the same readiness checks", async () => {
    const { admin, auctionId, createLot } = await setup();
    await expect(
      admin.mutation(sales.publishAuctionContainer, { auctionId })
    ).rejects.toThrow(/lot/i);
    const lotId = await createLot(false);
    await admin.mutation(assignment.assignLotToAuction, { auctionId, lotId });
    const details = await admin.query(
      api.auctions.queries.saleBuilder.getSaleBuilder,
      { auctionId }
    );
    expect(details?.lots[0]?.issues).toHaveLength(3);
    await expect(
      admin.mutation(sales.publishAuctionContainer, { auctionId })
    ).rejects.toThrow(/lot/i);
    await admin.mutation(assignment.unassignLot, { auctionId, lotId });
    await admin.mutation(assignment.assignLotToAuction, {
      auctionId,
      lotId: await createLot(),
    });
    await admin.mutation(sales.publishAuctionContainer, { auctionId });
    await expect(
      admin.mutation(assignment.assignLotToAuction, { auctionId, lotId })
    ).rejects.toThrow(/draft/i);
    await expect(
      admin.mutation(assignment.addLotToPublishedSale, { auctionId, lotId })
    ).rejects.toThrow(/photo/i);
  });

  it("compacts and reorders drafts, then preserves published gaps and audits changes", async () => {
    const { t, admin, auctionId, createLot } = await setup();
    const first = await createLot();
    const second = await createLot();
    const third = await createLot();
    for (const lotId of [first, second, third]) {
      await admin.mutation(assignment.assignLotToAuction, { auctionId, lotId });
    }
    await admin.mutation(assignment.unassignLot, { auctionId, lotId: second });
    await admin.mutation(assignment.reorderDraftLots, {
      auctionId,
      lotIds: [third, first],
    });
    expect(
      await t.run(async (ctx) => (await ctx.db.get("lots", first))?.lotNumber)
    ).toBe(2);
    await admin.mutation(sales.publishAuctionContainer, { auctionId });
    await expect(
      admin.mutation(assignment.reorderDraftLots, {
        auctionId,
        lotIds: [first, third],
      })
    ).rejects.toThrow(/draft/i);
    await admin.mutation(assignment.unassignLot, { auctionId, lotId: third });
    await admin.mutation(assignment.addLotToPublishedSale, {
      auctionId,
      lotId: second,
    });
    expect(
      await t.run(async (ctx) => (await ctx.db.get("lots", first))?.lotNumber)
    ).toBe(2);
    expect(
      await t.run(async (ctx) => (await ctx.db.get("lots", second))?.lotNumber)
    ).toBe(3);
    const actions = await t.run(async (ctx) =>
      (await ctx.db.query("auditLogs").take(20)).map((entry) => entry.action)
    );
    expect(actions).toEqual(
      expect.arrayContaining([
        "CREATE_SALE",
        "PUBLISH_SALE",
        "ADD_SALE_LOT",
        "REMOVE_SALE_LOT",
      ])
    );
  });

  it("keeps the highest issued number when removing from an older published sale", async () => {
    const { t, admin, auctionId, createLot } = await setup();
    const removed = await createLot();
    const added = await createLot();
    await t.run(async (ctx) => {
      await ctx.db.patch("auctions", auctionId, { status: "published" });
      await ctx.db.patch("lots", removed, {
        auctionId,
        status: "assigned",
        lotNumber: 29,
      });
    });
    await admin.mutation(assignment.unassignLot, { auctionId, lotId: removed });
    await admin.mutation(assignment.addLotToPublishedSale, {
      auctionId,
      lotId: added,
    });
    expect(
      await t.run(async (ctx) => (await ctx.db.get("lots", added))?.lotNumber)
    ).toBe(30);
  });

  it("lists dated sales with capped counts and approved, unassigned candidates", async () => {
    const { t, admin, auctionId, createLot } = await setup();
    const lotId = await createLot(false);
    const hidden = await createLot(false);
    await t.run(async (ctx) => {
      const current = await ctx.db.get("lots", lotId);
      if (!current) throw new Error("Missing fixture lot");
      const { _id: id, _creationTime: creationTime, ...fields } = current;
      expect(id).toBe(lotId);
      expect(creationTime).toBeTypeOf("number");
      await ctx.db.patch("lots", hidden, { hiddenByFlags: true });
      for (let index = 0; index < 101; index++) {
        await ctx.db.insert("lots", {
          ...fields,
          auctionId,
          lotNumber: index + 1,
          status: "assigned",
        });
      }
    });
    const { listSales, listSaleCandidates, getSaleBuilder } =
      api.auctions.queries.saleBuilder;
    const opts = { paginationOpts: { numItems: 12, cursor: null } };
    await expect(
      t.query(listSales, { ...opts, status: "draft" })
    ).rejects.toThrow(/auth|admin/i);
    expect(
      (await admin.query(listSales, { ...opts, status: "draft" })).page
    ).toEqual([
      expect.objectContaining({
        _id: auctionId,
        count: 100,
        capped: true,
        location: "Online",
      }),
    ]);
    expect((await admin.query(listSaleCandidates, opts)).page).toEqual([
      expect.objectContaining({ _id: lotId, image: null }),
    ]);
    expect(await admin.query(getSaleBuilder, { auctionId })).toMatchObject({
      capped: true,
      issues: ["Reduce the sale to 100 lots or fewer"],
    });
    await expect(
      admin.mutation(sales.publishAuctionContainer, { auctionId })
    ).rejects.toThrow(/100 lots/);
  });

  it("protects a running sale and refuses to remove a lot with bids", async () => {
    const { admin, t, auctionId, createLot, now } = await setup();
    const lotId = await createLot();
    await admin.mutation(assignment.assignLotToAuction, { auctionId, lotId });
    await admin.mutation(sales.publishAuctionContainer, { auctionId });
    await t.run(async (ctx) => {
      await ctx.db.insert("bids", {
        lotId,
        bidderId: "buyer",
        amount: 1000,
        timestamp: now,
        status: "valid",
      });
    });
    await expect(
      admin.mutation(assignment.unassignLot, { auctionId, lotId })
    ).rejects.toThrow(/bids/i);
    await expect(
      admin.mutation(sales.updateAuction, {
        auctionId,
        startTime: now + 60_000,
      })
    ).rejects.toThrow(/opened/i);
    await expect(
      admin.mutation(sales.updateAuction, { auctionId, endTime: now + 10_000 })
    ).rejects.toThrow(/shorten/i);
    await admin.mutation(sales.updateAuction, {
      auctionId,
      endTime: now + 7_200_000,
    });
  });
});
