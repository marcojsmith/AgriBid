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
  it("refuses a banner whose file has been deleted", async () => {
    const { t, admin, auctionId, now } = await setup();
    const bannerImage = await t.run(async (ctx) => {
      const id = await ctx.storage.store(new Blob(["banner"]));
      await ctx.storage.delete(id);
      return id;
    });

    await expect(
      admin.mutation(sales.updateAuction, { auctionId, bannerImage })
    ).rejects.toThrow("no longer available");
    await expect(
      admin.mutation(sales.createAuction, {
        title: "Second sale",
        location: "Online",
        startTime: now,
        endTime: now + 3_600_000,
        bannerImage,
      })
    ).rejects.toThrow("no longer available");
  });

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
        // Stamped with the lot's assignment, as the bid path does.
        saleAssignedAt: (await ctx.db.get("lots", lotId))?.saleAssignedAt,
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

  it("makes extended lots inherit a later sale close and rearms their alerts", async () => {
    const { t, admin, auctionId, createLot, now } = await setup();
    const lotId = await createLot();
    await admin.mutation(assignment.assignLotToAuction, { auctionId, lotId });
    await admin.mutation(sales.publishAuctionContainer, { auctionId });
    await t.run(async (ctx) => {
      await ctx.db.patch("lots", lotId, {
        extendedEndTime: now + 3_660_000,
        closingSoonNotifiedAt: now,
        closingSoonCursor: 11,
      });
    });
    await admin.mutation(sales.updateAuction, {
      auctionId,
      endTime: now + 7_200_000,
    });
    const lot = await t.run((ctx) => ctx.db.get("lots", lotId));
    expect(lot?.extendedEndTime).toBeUndefined();
    expect(lot?.closingSoonNotifiedAt).toBeUndefined();
    expect(lot?.closingSoonCursor).toBeUndefined();
  });

  it("keeps a sent closing-soon alert when the later close is still inside the window", async () => {
    const { t, admin, auctionId, createLot, now } = await setup();
    const lotId = await createLot();
    const otherLotId = await createLot();
    await admin.mutation(assignment.assignLotToAuction, { auctionId, lotId });
    await admin.mutation(assignment.assignLotToAuction, {
      auctionId,
      lotId: otherLotId,
    });
    await admin.mutation(sales.publishAuctionContainer, { auctionId });
    await t.run(async (ctx) => {
      await ctx.db.patch("auctions", auctionId, { endTime: now + 1_800_000 });
      await ctx.db.patch("lots", lotId, {
        extendedEndTime: now + 1_900_000,
        closingSoonNotifiedAt: now,
        closingSoonCursor: 11,
      });
      // Extended to exactly the new close: it simply inherits the sale close.
      await ctx.db.patch("lots", otherLotId, {
        extendedEndTime: now + 2_400_000,
      });
    });
    await admin.mutation(sales.updateAuction, {
      auctionId,
      endTime: now + 2_400_000,
    });
    const lot = await t.run((ctx) => ctx.db.get("lots", lotId));
    expect(lot?.extendedEndTime).toBeUndefined();
    // Still closing within the hour: watchers must not get a second alert.
    expect(lot?.closingSoonNotifiedAt).toBe(now);
    expect(lot?.closingSoonCursor).toBe(11);
    const other = await t.run((ctx) => ctx.db.get("lots", otherLotId));
    expect(other?.extendedEndTime).toBeUndefined();
  });

  it("refuses to close an upcoming sale while preserving assigned lots", async () => {
    const { t, admin, auctionId, createLot, now } = await setup();
    await admin.mutation(sales.updateAuction, {
      auctionId,
      startTime: now + 60_000,
    });
    const lotId = await createLot();
    await admin.mutation(assignment.assignLotToAuction, { auctionId, lotId });
    await admin.mutation(sales.publishAuctionContainer, { auctionId });
    await expect(
      admin.mutation(sales.closeAuctionContainer, { auctionId })
    ).rejects.toThrow(/before it opens/i);
    expect((await t.run((ctx) => ctx.db.get("lots", lotId)))?.status).toBe(
      "assigned"
    );
  });

  it("clears fee overrides explicitly and preserves omitted fees", async () => {
    const { t, admin, auctionId } = await setup();
    await admin.mutation(sales.updateAuction, {
      auctionId,
      defaultBuyerPremiumPct: 0.123456,
      defaultSellerCommissionPct: 0.076543,
    });
    await admin.mutation(sales.updateAuction, {
      auctionId,
      defaultBuyerPremiumPct: null,
    });
    const sale = await t.run((ctx) => ctx.db.get("auctions", auctionId));
    expect(sale?.defaultBuyerPremiumPct).toBeUndefined();
    expect(sale?.defaultSellerCommissionPct).toBe(0.076543);
    await admin.mutation(sales.updateAuction, {
      auctionId,
      defaultSellerCommissionPct: null,
    });
    expect(
      (await t.run((ctx) => ctx.db.get("auctions", auctionId)))
        ?.defaultSellerCommissionPct
    ).toBeUndefined();
  });

  it("returns candidate issues and reports even voided bids on published lots", async () => {
    const { t, admin, auctionId, createLot, now } = await setup();
    const lotId = await createLot();
    const candidate = await createLot(false);
    await admin.mutation(assignment.assignLotToAuction, { auctionId, lotId });
    await admin.mutation(sales.publishAuctionContainer, { auctionId });
    await t.run(async (ctx) => {
      await ctx.db.insert("bids", {
        lotId,
        bidderId: "buyer",
        amount: 1000,
        timestamp: now,
        status: "voided",
        // Stamped with the lot's assignment, as the bid path does.
        saleAssignedAt: (await ctx.db.get("lots", lotId))?.saleAssignedAt,
      });
    });
    const queries = api.auctions.queries.saleBuilder;
    const candidates = await admin.query(queries.listSaleCandidates, {
      paginationOpts: { cursor: null, numItems: 12 },
    });
    expect(candidates.page.map((lot) => lot._id)).toEqual([candidate]);
    expect(candidates.page[0]?.issues).toContain("0 of 8 photos");
    const details = await admin.query(queries.getSaleBuilder, { auctionId });
    expect(details?.lots[0]).toMatchObject({ hasBids: true });
  });

  it.each(["draft", "published"] as const)(
    "refuses a 101st lot in a %s sale",
    async (status) => {
      const { t, admin, auctionId, createLot } = await setup();
      const lotId = await createLot();
      await t.run(async (ctx) => {
        const original = await ctx.db.get("lots", lotId);
        if (!original) throw new Error("Missing lot fixture");
        const { _id, _creationTime, ...fields } = original;
        expect(_id).toBe(lotId);
        expect(_creationTime).toBeTypeOf("number");
        await ctx.db.patch("auctions", auctionId, { status });
        for (let number = 1; number <= 100; number++) {
          await ctx.db.insert("lots", {
            ...fields,
            status: "assigned",
            auctionId,
            lotNumber: number,
          });
        }
      });
      const add =
        status === "draft"
          ? assignment.assignLotToAuction
          : assignment.addLotToPublishedSale;
      await expect(admin.mutation(add, { auctionId, lotId })).rejects.toThrow(
        /already has 100 lots/
      );
      expect((await t.run((ctx) => ctx.db.get("lots", lotId)))?.status).toBe(
        "approved"
      );
    }
  );

  it("refuses builder access to a signed-in non-admin", async () => {
    const { t, auctionId, createLot, now } = await setup();
    await t.run(async (ctx) => {
      await ctx.db.insert("profiles", {
        userId: "seller",
        name: "Seller",
        role: "seller",
        isVerified: true,
        kycStatus: "verified",
        createdAt: now,
        updatedAt: now,
      });
    });
    const seller = t.withIdentity({ subject: "seller" });
    const lotId = await createLot();
    const opts = { paginationOpts: { cursor: null, numItems: 12 } };
    const queries = api.auctions.queries.saleBuilder;
    await expect(
      seller.query(queries.listSales, { ...opts, status: "draft" })
    ).rejects.toThrow(/admin/i);
    await expect(
      seller.query(queries.getSaleBuilder, { auctionId })
    ).rejects.toThrow(/admin/i);
    await expect(
      seller.query(queries.listSaleCandidates, opts)
    ).rejects.toThrow(/admin/i);
    await expect(
      seller.mutation(assignment.reorderDraftLots, { auctionId, lotIds: [] })
    ).rejects.toThrow(/admin/i);
    await expect(
      seller.mutation(assignment.addLotToPublishedSale, { auctionId, lotId })
    ).rejects.toThrow(/admin/i);
  });

  it("refuses partial and stale draft orders without changing the lot numbers", async () => {
    const { t, admin, auctionId, createLot } = await setup();
    const first = await createLot();
    const second = await createLot();
    const stale = await createLot();
    for (const lotId of [first, second]) {
      await admin.mutation(assignment.assignLotToAuction, { auctionId, lotId });
    }
    for (const lotIds of [[first], [first, stale], [second, second]]) {
      await expect(
        admin.mutation(assignment.reorderDraftLots, { auctionId, lotIds })
      ).rejects.toThrow(/lots changed/i);
    }
    expect((await t.run((ctx) => ctx.db.get("lots", second)))?.lotNumber).toBe(
      2
    );
  });

  it("refuses removal after the lot's own close even while the sale is open", async () => {
    const { t, admin, auctionId, createLot, now } = await setup();
    const lotId = await createLot();
    await admin.mutation(assignment.assignLotToAuction, { auctionId, lotId });
    await admin.mutation(sales.publishAuctionContainer, { auctionId });
    await t.run((ctx) =>
      ctx.db.patch("lots", lotId, { extendedEndTime: now - 1 })
    );
    await expect(
      admin.mutation(assignment.unassignLot, { auctionId, lotId })
    ).rejects.toThrow(/reached closing/i);
    expect((await t.run((ctx) => ctx.db.get("lots", lotId)))?.auctionId).toBe(
      auctionId
    );
  });

  it("explains why assigned and report-hidden lots cannot be assigned", async () => {
    const { t, admin, auctionId, createLot } = await setup();
    const assigned = await createLot();
    const hidden = await createLot();
    await admin.mutation(assignment.assignLotToAuction, {
      auctionId,
      lotId: assigned,
    });
    await t.run((ctx) => ctx.db.patch("lots", hidden, { hiddenByFlags: true }));
    await expect(
      admin.mutation(assignment.assignLotToAuction, {
        auctionId,
        lotId: assigned,
      })
    ).rejects.toThrow(/already in a sale/i);
    await expect(
      admin.mutation(assignment.assignLotToAuction, {
        auctionId,
        lotId: hidden,
      })
    ).rejects.toThrow(/hidden by reports/i);
  });
});

describe("publish numbering (fix round)", () => {
  it("tells each seller the lot number they have once publish renumbers the sale", async () => {
    const { t, admin, auctionId, createLot } = await setup();
    const first = await createLot();
    const second = await createLot();
    const third = await createLot();
    for (const lotId of [first, second, third]) {
      await admin.mutation(assignment.assignLotToAuction, { auctionId, lotId });
    }
    await admin.mutation(assignment.unassignLot, { auctionId, lotId: first });
    await admin.mutation(sales.publishAuctionContainer, { auctionId });

    const notices = await t.run(async (ctx) =>
      ctx.db
        .query("notifications")
        .filter((q) => q.eq(q.field("kind"), "lotApprovedInSale"))
        .collect()
    );
    const numberOf = (lotId: string) =>
      notices.find(
        (row) => row.target?.type === "lot" && row.target.lotId === lotId
      )?.snapshot?.lotNumber;
    expect(numberOf(second)).toBe(1);
    expect(numberOf(third)).toBe(2);
    expect(
      await t.run(async (ctx) => (await ctx.db.get("lots", second))?.lotNumber)
    ).toBe(1);
  });
});
