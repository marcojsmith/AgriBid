/// <reference types="vite/client" />

/**
 * Integration coverage (real in-memory Convex backend) for clearing saved
 * optional specs with `null`, and for the admin lot dialog's edit details.
 */

import { describe, expect, it } from "vitest";
import { convexTest } from "convex-test";

import { api } from "./_generated/api";
import schema from "./schema";
import type { Id } from "./_generated/dataModel";

const modules = import.meta.glob("./**/*.*s");

const ADMIN = "user_admin";
const SELLER = "user_seller";

const createTestContext = () => convexTest(schema, modules);
type TestContext = ReturnType<typeof createTestContext>;

const asAdmin = (t: TestContext) => t.withIdentity({ subject: ADMIN });
const asSeller = (t: TestContext) => t.withIdentity({ subject: SELLER });

const SPECS = {
  powerKw: 90,
  drive: "4wd",
  transmission: "CVT",
  frontTyrePct: 60,
  rearTyrePct: 40,
  serialNumber: "SN1",
} as const;

const CLEAR_ALL = {
  powerKw: null,
  drive: null,
  transmission: null,
  frontTyrePct: null,
  rearTyrePct: null,
  serialNumber: null,
} as const;

/**
 * Seeds an admin, a seller and one draft lot with every spec filled in.
 *
 * @param t - The convex-test context.
 * @returns The lot id.
 */
async function seedLot(t: TestContext): Promise<Id<"lots">> {
  return await t.run(async (ctx) => {
    const now = Date.now();
    for (const [userId, role] of [
      [ADMIN, "admin"],
      [SELLER, "seller"],
    ] as const) {
      await ctx.db.insert("profiles", {
        userId,
        role,
        isVerified: true,
        createdAt: now,
        updatedAt: now,
      });
    }
    return await ctx.db.insert("lots", {
      title: "Draft",
      make: "John Deere",
      model: "8R",
      year: 2020,
      operatingHours: 100,
      location: "Pretoria",
      description: "",
      startingPrice: 1000,
      reservePrice: 0,
      currentPrice: 1000,
      minIncrement: 100,
      sellerId: SELLER,
      status: "draft",
      images: {
        front: "https://cdn.test/front.jpg",
        additional: ["https://cdn.test/rear.jpg"],
      },
      imageAngles: { "https://cdn.test/front.jpg": "front" },
      ...SPECS,
      createdAt: now,
      updatedAt: now,
    });
  });
}

const readLot = (t: TestContext, lotId: Id<"lots">) =>
  t.run(async (ctx) => ctx.db.get("lots", lotId));

describe("clearing optional specs", () => {
  it("saveDraft removes a spec sent as null", async () => {
    const t = createTestContext();
    const lotId = await seedLot(t);

    await asSeller(t).mutation(api.auctions.saveDraft, {
      lotId,
      ...CLEAR_ALL,
    });

    const lot = await readLot(t, lotId);
    for (const key of Object.keys(CLEAR_ALL)) {
      expect(lot).not.toHaveProperty(key);
    }
    expect(lot).toMatchObject({ make: "John Deere" });
  });

  it("saveDraft keeps the specs that were not sent", async () => {
    const t = createTestContext();
    const lotId = await seedLot(t);

    await asSeller(t).mutation(api.auctions.saveDraft, {
      lotId,
      serialNumber: null,
    });

    const lot = await readLot(t, lotId);
    expect(lot).toMatchObject({
      powerKw: 90,
      drive: "4wd",
      transmission: "CVT",
      frontTyrePct: 60,
      rearTyrePct: 40,
    });
    expect(lot).not.toHaveProperty("serialNumber");
  });

  it("saveDraft accepts nulls on a new draft", async () => {
    const t = createTestContext();
    await seedLot(t);
    await t.run(async (ctx) => {
      for (const lot of await ctx.db.query("lots").collect()) {
        await ctx.db.patch("lots", lot._id, { createdAt: 0 });
      }
    });

    const lotId = await asSeller(t).mutation(api.auctions.saveDraft, {
      make: "Claas",
      ...CLEAR_ALL,
    });

    expect(await readLot(t, lotId)).not.toHaveProperty("powerKw");
  });

  it("adminUpdateLot removes a spec sent as null and keeps the rest", async () => {
    const t = createTestContext();
    const lotId = await seedLot(t);

    await asAdmin(t).mutation(api.auctions.adminUpdateLot, {
      lotId,
      updates: { drive: null, rearTyrePct: null },
    });

    const lot = await readLot(t, lotId);
    expect(lot).not.toHaveProperty("drive");
    expect(lot).not.toHaveProperty("rearTyrePct");
    expect(lot).toMatchObject({ powerKw: 90, serialNumber: "SN1" });
  });

  it("does not let a non-admin clear specs through the admin path", async () => {
    const t = createTestContext();
    const lotId = await seedLot(t);

    await expect(
      asSeller(t).mutation(api.auctions.adminUpdateLot, {
        lotId,
        updates: { powerKw: null },
      })
    ).rejects.toThrow();
    expect(await readLot(t, lotId)).toMatchObject({ powerKw: 90 });
  });
});

describe("an admin's angle fix and a seller's open tab", () => {
  it("keeps the admin's angle when the save sends none", async () => {
    const t = createTestContext();
    const lotId = await seedLot(t);
    await asAdmin(t).mutation(api.auctions.adminUpdateLot, {
      lotId,
      updates: { imageAngles: { "https://cdn.test/rear.jpg": "rear" } },
    });

    await asSeller(t).mutation(api.auctions.saveDraft, {
      lotId,
      make: "Claas",
    });

    expect((await readLot(t, lotId))?.imageAngles).toEqual({
      "https://cdn.test/rear.jpg": "rear",
    });
  });
});

describe("getLotEditDetails", () => {
  it("returns the saved specs and every photo with its angle", async () => {
    const t = createTestContext();
    const lotId = await seedLot(t);

    const details = await asAdmin(t).query(api.auctions.getLotEditDetails, {
      lotId,
    });

    expect(details).toMatchObject(SPECS);
    expect(details?.photos.map((p) => [p.ref, p.angle])).toEqual([
      ["https://cdn.test/front.jpg", "front"],
      ["https://cdn.test/rear.jpg", undefined],
    ]);
  });

  it("reloads the specs after they are edited", async () => {
    const t = createTestContext();
    const lotId = await seedLot(t);

    await asAdmin(t).mutation(api.auctions.adminUpdateLot, {
      lotId,
      updates: {
        powerKw: 150,
        transmission: null,
        imageAngles: { "https://cdn.test/rear.jpg": "rear" },
      },
    });

    const details = await asAdmin(t).query(api.auctions.getLotEditDetails, {
      lotId,
    });
    expect(details?.powerKw).toBe(150);
    expect(details?.transmission).toBeUndefined();
    expect(details?.photos.map((p) => p.angle)).toEqual([undefined, "rear"]);

    const draft = await asSeller(t).query(api.sell.getMyDraft, { lotId });
    expect(draft).toMatchObject({ powerKw: 150, transmission: null });
  });

  it("reads a legacy photo list once each and drops stale angle keys", async () => {
    const t = createTestContext();
    const lotId = await seedLot(t);
    await t.run(async (ctx) =>
      ctx.db.patch("lots", lotId, {
        images: ["https://cdn.test/a.jpg", "https://cdn.test/a.jpg"],
        imageAngles: { "https://cdn.test/gone.jpg": "rear" },
      })
    );

    const details = await asAdmin(t).query(api.auctions.getLotEditDetails, {
      lotId,
    });

    expect(details?.photos).toEqual([
      { ref: "https://cdn.test/a.jpg", url: "https://cdn.test/a.jpg" },
    ]);
  });

  it("is admin only", async () => {
    const t = createTestContext();
    const lotId = await seedLot(t);

    await expect(
      asSeller(t).query(api.auctions.getLotEditDetails, { lotId })
    ).rejects.toThrow();
    await expect(
      t.query(api.auctions.getLotEditDetails, { lotId })
    ).rejects.toThrow();
  });

  it("returns null for a lot that no longer exists", async () => {
    const t = createTestContext();
    const lotId = await seedLot(t);
    await t.run(async (ctx) => ctx.db.delete("lots", lotId));

    expect(
      await asAdmin(t).query(api.auctions.getLotEditDetails, { lotId })
    ).toBeNull();
  });
});
