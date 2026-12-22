/// <reference types="vite/client" />

/**
 * Sell (listing wizard) backend, S1: per-lot encrypted collection address,
 * drafts, submit validation, withdraw, not approved with a reason, and the
 * settings the wizard reads.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";
import { ConvexError } from "convex/values";

import { api, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { encryptPII } from "./lib/encryption";
import { REQUIRED_PHOTO_ANGLES } from "./lib/lotSpecs";
import { MAX_MIN_PHOTOS_PER_LOT } from "./constants";
import schema from "./schema";
import { markUploadsChecked } from "./testUploads.helpers";

const modules = import.meta.glob("./**/*.*s");

const SELLER = "user_seller";
const NEW_SELLER = "user_new_seller";
const OTHER = "user_other";
/** Seller details set, but the ID check is not done yet. */
const UNVERIFIED = "user_unverified";
const ADMIN = "user_admin";
const NOW = Date.UTC(2026, 10, 25, 6, 30);

const makeContext = () => convexTest(schema, modules);
type Ctx = ReturnType<typeof makeContext>;

const as = (t: Ctx, subject: string) => t.withIdentity({ subject });

const MALMESBURY = {
  line: "14 Kerk Street",
  town: "Malmesbury",
  postalCode: "7300",
  province: "western_cape" as const,
};

const FICKSBURG = {
  line: "Farm Rietvlei",
  town: "Ficksburg",
  province: "free_state" as const,
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
});

afterEach(() => {
  vi.useRealTimers();
});

/**
 * Moves the clock forward (by default past the lot-creation cooldown).
 *
 * @param ms - How far to move it
 */
function tick(ms = 10_000): void {
  vi.setSystemTime(Date.now() + ms);
}

/**
 * Seeds the admin, a ready seller (type + VAT + Account address), a seller
 * with no seller details, another user, the lots counter and a category.
 *
 * @param t - Test context
 * @returns The category id
 */
async function seedWorld(t: Ctx): Promise<Id<"equipmentCategories">> {
  const accountAddress = await encryptPII("Plot 7, Bon Accord, Pretoria");
  return await t.run(async (ctx) => {
    const now = Date.now();
    const profiles: [string, "buyer" | "seller" | "admin", object][] = [
      [ADMIN, "admin", {}],
      [
        SELLER,
        "seller",
        {
          companyName: "Naidoo Landbou",
          sellerType: "farming_business",
          vatRegistered: true,
          collectionAddress: accountAddress,
        },
      ],
      [NEW_SELLER, "seller", {}],
      [OTHER, "seller", { sellerType: "dealer", vatRegistered: false }],
      [
        UNVERIFIED,
        "seller",
        {
          isVerified: false,
          sellerType: "private_farmer",
          vatRegistered: false,
        },
      ],
    ];
    for (const [userId, role, extra] of profiles) {
      await ctx.db.insert("profiles", {
        userId,
        role,
        isVerified: true,
        createdAt: now,
        updatedAt: now,
        ...extra,
      });
    }
    await ctx.db.insert("counters", {
      name: "lots",
      total: 0,
      active: 0,
      pending: 0,
      draft: 0,
      soldCount: 0,
      updatedAt: now,
    });
    return await ctx.db.insert("equipmentCategories", {
      name: "Tractors",
      isActive: true,
    });
  });
}

/**
 * Stores eight photos and maps them to the required angles.
 *
 * @param t - Test context
 * @param owner - Who uploaded them
 * @returns The images object and the angle map
 */
async function eightPhotos(t: Ctx, owner = SELLER) {
  const pairs = await t.run(async (ctx) => {
    const out: [string, (typeof REQUIRED_PHOTO_ANGLES)[number]][] = [];
    for (const angle of REQUIRED_PHOTO_ANGLES) {
      out.push([await ctx.storage.store(new Blob([`photo-${angle}`])), angle]);
    }
    await markUploadsChecked(
      ctx,
      owner,
      out.map(([id]) => id)
    );
    return out;
  });
  const [front, rear, left, right, cab, hours, engine, tyres] = pairs.map(
    ([id]) => id
  );
  return {
    images: {
      front,
      rear,
      cabin: cab,
      engine,
      additional: [left, right, hours, tyres],
    },
    imageAngles: Object.fromEntries(pairs),
  };
}

/**
 * Saves a complete draft (everything the submit check needs).
 *
 * @param t - Test context
 * @param categoryId - Category
 * @param subject - The seller
 * @param overrides - Extra saveDraft args
 * @returns The lot id
 */
async function completeDraft(
  t: Ctx,
  categoryId: Id<"equipmentCategories">,
  subject = SELLER,
  overrides: Record<string, unknown> = {}
): Promise<Id<"lots">> {
  const photos = await eightPhotos(t, subject);
  const id = await as(t, subject).mutation(
    api.auctions.mutations.create.saveDraft,
    {
      ...photos,
      categoryId,
      make: "New Holland",
      model: "T6070",
      year: 2016,
      operatingHours: 4850,
      startingPrice: 400_000,
      reservePrice: 450_000,
      collectionAddress: MALMESBURY,
      ...overrides,
    }
  );
  tick();
  return id;
}

const getLot = (t: Ctx, lotId: Id<"lots">) =>
  t.run(async (ctx) => await ctx.db.get("lots", lotId));

const submit = (t: Ctx, lotId: Id<"lots">, subject = SELLER) =>
  as(t, subject).mutation(api.lots.mutations.lifecycle.submitLotForReview, {
    lotId,
  });

/**
 * Runs a promise expected to fail and returns its ConvexError data.
 *
 * @param promise - The failing call
 * @returns The error data
 */
async function errorData(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (err) {
    if (err instanceof ConvexError) return err.data as unknown;
    throw err;
  }
  throw new Error("expected the call to fail");
}

describe("saveDraft (wizard drafts)", () => {
  it("creates a draft from photos alone and stamps updatedAt", async () => {
    const t = makeContext();
    await seedWorld(t);
    const photos = await eightPhotos(t);

    const lotId = (await as(t, SELLER).mutation(
      api.auctions.mutations.create.saveDraft,
      { images: photos.images, imageAngles: photos.imageAngles }
    )) as Id<"lots">;

    const lot = await getLot(t, lotId);
    expect(lot?.status).toBe("draft");
    expect(lot?.updatedAt).toBe(NOW);
    expect(lot?.title).toBe("");
  });

  it("builds the title from make and model when no title is sent", async () => {
    const t = makeContext();
    const categoryId = await seedWorld(t);
    const lotId = await completeDraft(t, categoryId);

    expect((await getLot(t, lotId))?.title).toBe("New Holland T6070");
  });

  it("stores the address encrypted and copies town and province to the lot", async () => {
    const t = makeContext();
    const categoryId = await seedWorld(t);
    const lotId = await completeDraft(t, categoryId);

    const lot = await getLot(t, lotId);
    expect(lot?.collectionAddress).toBeDefined();
    expect(lot?.collectionAddress).not.toContain("Kerk");
    expect(lot?.location).toBe("Malmesbury");
    expect(lot?.province).toBe("western_cape");
  });

  it("clears the lot address with null", async () => {
    const t = makeContext();
    const categoryId = await seedWorld(t);
    const lotId = await completeDraft(t, categoryId);

    await as(t, SELLER).mutation(api.auctions.mutations.create.saveDraft, {
      lotId,
      collectionAddress: null,
    });

    expect((await getLot(t, lotId))?.collectionAddress ?? undefined).toBe(
      undefined
    );
  });

  it("rejects a malformed address", async () => {
    const t = makeContext();
    const categoryId = await seedWorld(t);
    const lotId = await completeDraft(t, categoryId);

    await expect(
      as(t, SELLER).mutation(api.auctions.mutations.create.saveDraft, {
        lotId,
        collectionAddress: { ...MALMESBURY, postalCode: "73" },
      })
    ).rejects.toThrow("4 digits");
    await expect(
      as(t, SELLER).mutation(api.auctions.mutations.create.saveDraft, {
        lotId,
        collectionAddress: { ...MALMESBURY, town: "  " },
      })
    ).rejects.toThrow("Enter the town");
  });

  it("refreshes updatedAt on every save", async () => {
    const t = makeContext();
    const categoryId = await seedWorld(t);
    const lotId = await completeDraft(t, categoryId);
    tick(60_000);

    await as(t, SELLER).mutation(api.auctions.mutations.create.saveDraft, {
      lotId,
      operatingHours: 4900,
    });

    expect((await getLot(t, lotId))?.updatedAt).toBe(Date.now());
  });

  it("rebuilds the title when make or model change", async () => {
    const t = makeContext();
    const categoryId = await seedWorld(t);
    const lotId = await completeDraft(t, categoryId);

    await as(t, SELLER).mutation(api.auctions.mutations.create.saveDraft, {
      lotId,
      model: "T6080",
    });

    expect((await getLot(t, lotId))?.title).toBe("New Holland T6080");
  });

  it("does not let another seller save over a draft", async () => {
    const t = makeContext();
    const categoryId = await seedWorld(t);
    const lotId = await completeDraft(t, categoryId);

    await expect(
      as(t, OTHER).mutation(api.auctions.mutations.create.saveDraft, {
        lotId,
        collectionAddress: FICKSBURG,
      })
    ).rejects.toThrow("your own lots");
  });
});

describe("getMyDraft", () => {
  it("returns the latest draft with the decrypted address and photos", async () => {
    const t = makeContext();
    const categoryId = await seedWorld(t);
    await completeDraft(t, categoryId, SELLER, { model: "Older" });
    tick(60_000);
    const latest = await completeDraft(t, categoryId);

    const draft = await as(t, SELLER).query(api.sell.getMyDraft, {});

    expect(draft?.lotId).toBe(latest);
    expect(draft?.collectionAddress).toEqual(MALMESBURY);
    expect(draft?.photos).toHaveLength(8);
    expect(draft?.photos.every((p) => p.angle !== null)).toBe(true);
    expect(draft?.reservePrice).toBe(450_000);
    expect(draft?.status).toBe("draft");
  });

  it("returns a given draft, and null for someone else's lot", async () => {
    const t = makeContext();
    const categoryId = await seedWorld(t);
    const lotId = await completeDraft(t, categoryId);

    const mine = await as(t, SELLER).query(api.sell.getMyDraft, { lotId });
    expect(mine?.lotId).toBe(lotId);
    expect(await as(t, OTHER).query(api.sell.getMyDraft, { lotId })).toBe(null);
  });

  it("reads legacy image arrays, unlabelled photos and the cold-start video", async () => {
    const t = makeContext();
    const categoryId = await seedWorld(t);
    const lotId = await completeDraft(t, categoryId);
    const video = await t.run(async (ctx) =>
      ctx.storage.store(new Blob(["v"], { type: "video/mp4" }))
    );
    await t.run(async (ctx) => {
      await ctx.db.patch("lots", lotId, {
        images: ["https://img.test/a.jpg", ""],
        imageAngles: undefined,
        coldStartVideo: video,
        collectionAddress: "not-a-valid-ciphertext",
        updatedAt: undefined,
      });
    });

    const draft = await as(t, SELLER).query(api.sell.getMyDraft, { lotId });

    expect(draft?.images).toEqual({
      front: "https://img.test/a.jpg",
      additional: [],
    });
    expect(draft?.photos).toEqual([
      {
        ref: "https://img.test/a.jpg",
        url: "https://img.test/a.jpg",
        angle: null,
        uploaded: false,
      },
    ]);
    expect(draft?.coldStartVideoUrl).toEqual(expect.any(String));
    expect(draft?.collectionAddress).toBeNull();
    expect(draft?.updatedAt).toBeGreaterThan(0);
  });

  it("is null for an approved lot", async () => {
    const t = makeContext();
    const categoryId = await seedWorld(t);
    const lotId = await completeDraft(t, categoryId);
    await submit(t, lotId);
    await as(t, ADMIN).mutation(api.lots.mutations.lifecycle.approveLot, {
      lotId,
      submittedAt: Date.now(),
    });

    expect(
      await as(t, SELLER).query(api.sell.getMyDraft, { lotId })
    ).toBeNull();
  });

  it("is null for guests and sellers with no draft", async () => {
    const t = makeContext();
    await seedWorld(t);

    expect(await t.query(api.sell.getMyDraft, {})).toBeNull();
    expect(await as(t, OTHER).query(api.sell.getMyDraft, {})).toBeNull();
  });

  it("does not return a lot that is waiting for approval", async () => {
    const t = makeContext();
    const categoryId = await seedWorld(t);
    const lotId = await completeDraft(t, categoryId);
    await submit(t, lotId);

    expect(await as(t, SELLER).query(api.sell.getMyDraft, {})).toBeNull();
    expect(
      await as(t, SELLER).query(api.sell.getMyDraft, { lotId })
    ).toBeNull();
  });
});

describe("getMyCollectionAddresses", () => {
  it("lists distinct lot addresses newest first, then the Account address", async () => {
    const t = makeContext();
    const categoryId = await seedWorld(t);
    await completeDraft(t, categoryId, SELLER, {
      collectionAddress: FICKSBURG,
    });
    tick(60_000);
    await completeDraft(t, categoryId);
    tick(60_000);
    // Same address again with different spacing and case: one entry.
    await completeDraft(t, categoryId, SELLER, {
      collectionAddress: {
        ...MALMESBURY,
        line: "14  kerk street",
      },
    });

    const list = await as(t, SELLER).query(
      api.sell.getMyCollectionAddresses,
      {}
    );

    expect(list.map((a) => a.town)).toEqual(["Malmesbury", "Ficksburg", null]);
    expect(list[0]).toMatchObject({
      source: "lot",
      line: "14 kerk street",
      postalCode: "7300",
      province: "western_cape",
      formatted: "14 kerk street, Malmesbury 7300, Western Cape",
    });
    expect(list[2]).toMatchObject({
      source: "account",
      line: "Plot 7, Bon Accord, Pretoria",
      town: null,
      province: null,
    });
  });

  it("only ever shows the caller's own addresses", async () => {
    const t = makeContext();
    const categoryId = await seedWorld(t);
    await completeDraft(t, categoryId);

    const others = await as(t, OTHER).query(
      api.sell.getMyCollectionAddresses,
      {}
    );

    expect(others).toEqual([]);
    await expect(
      t.query(api.sell.getMyCollectionAddresses, {})
    ).rejects.toThrow();
  });

  it("drops the Account address when a lot already uses the same text", async () => {
    const t = makeContext();
    const categoryId = await seedWorld(t);
    const lotId = await completeDraft(t, categoryId);
    await t.run(async (ctx) => {
      const profile = await ctx.db
        .query("profiles")
        .withIndex("by_userId", (q) => q.eq("userId", SELLER))
        .unique();
      if (profile) {
        await ctx.db.patch("profiles", profile._id, {
          collectionAddress: await encryptPII(
            "14 Kerk Street, Malmesbury 7300, Western Cape"
          ),
        });
      }
    });

    const list = await as(t, SELLER).query(
      api.sell.getMyCollectionAddresses,
      {}
    );

    expect(list).toHaveLength(1);
    expect(list[0].lotId).toBe(lotId);
  });
});

describe("submitLotForReview (wizard rules)", () => {
  it("sends a complete draft for approval", async () => {
    const t = makeContext();
    const categoryId = await seedWorld(t);
    const lotId = await completeDraft(t, categoryId);

    await submit(t, lotId);

    const lot = await getLot(t, lotId);
    expect(lot?.status).toBe("pending_review");
    expect(lot?.location).toBe("Malmesbury");
    expect(lot?.province).toBe("western_cape");
  });

  it("accepts no reserve (0) and needs no description", async () => {
    const t = makeContext();
    const categoryId = await seedWorld(t);
    const lotId = await completeDraft(t, categoryId, SELLER, {
      reservePrice: 0,
    });

    await submit(t, lotId);

    expect((await getLot(t, lotId))?.status).toBe("pending_review");
  });

  it("returns a typed error when seller type or VAT is not set", async () => {
    const t = makeContext();
    const categoryId = await seedWorld(t);
    const lotId = await completeDraft(t, categoryId, NEW_SELLER);

    const data = await errorData(submit(t, lotId, NEW_SELLER));

    expect(data).toMatchObject({
      code: "SELLER_DETAILS_REQUIRED",
      missing: ["sellerType", "vatRegistered"],
    });
    expect((await getLot(t, lotId))?.status).toBe("draft");
  });

  it.each([
    ["make", { make: " " }, "Enter the make"],
    ["model", { model: "" }, "Enter the model"],
    ["year in the future", { year: 2027 }, "future"],
    ["year missing", { year: 0 }, "year"],
    ["negative hours", { operatingHours: -1 }, "hours"],
    ["opening bid", { startingPrice: 0 }, "opening bid"],
    [
      "reserve below opening bid",
      { reservePrice: 300_000 },
      "lower than the opening bid",
    ],
  ])("rejects a bad %s", async (_label, overrides, message) => {
    const t = makeContext();
    const categoryId = await seedWorld(t);
    const lotId = await completeDraft(t, categoryId, SELLER, overrides);

    await expect(submit(t, lotId)).rejects.toThrow(message);
  });

  it("needs a machine type", async () => {
    const t = makeContext();
    const categoryId = await seedWorld(t);
    const lotId = await completeDraft(t, categoryId);
    await t.run(async (ctx) => {
      await ctx.db.patch("lots", lotId, { categoryId: undefined });
    });

    await expect(submit(t, lotId)).rejects.toThrow("machine type");
  });

  it("needs all eight required angles", async () => {
    const t = makeContext();
    const categoryId = await seedWorld(t);
    const lotId = await completeDraft(t, categoryId);
    const lot = await getLot(t, lotId);
    // Relabel the Tyres photo as the (optional) Serial plate.
    const angles = Object.fromEntries(
      Object.entries(lot?.imageAngles ?? {}).map(([ref, angle]) => [
        ref,
        angle === "tyres" ? ("serial_plate" as const) : angle,
      ])
    );
    await t.run(async (ctx) => {
      await ctx.db.patch("lots", lotId, { imageAngles: angles });
    });

    await expect(submit(t, lotId)).rejects.toThrow("Tyres");
  });

  it("needs a collection address", async () => {
    const t = makeContext();
    const categoryId = await seedWorld(t);
    const lotId = await completeDraft(t, categoryId, OTHER, {
      collectionAddress: undefined,
    });

    await expect(submit(t, lotId, OTHER)).rejects.toThrow(
      "where the machine stands"
    );
  });

  it("snapshots the Account address for a lot without its own (old wizard)", async () => {
    const t = makeContext();
    const categoryId = await seedWorld(t);
    const lotId = await completeDraft(t, categoryId, SELLER, {
      collectionAddress: undefined,
      location: "Bon Accord",
      province: "gauteng",
    });

    await submit(t, lotId);

    const draft = await t.run(async (ctx) => {
      const lot = await ctx.db.get("lots", lotId);
      return lot?.collectionAddress ?? null;
    });
    expect(draft).not.toBeNull();
    const list = await as(t, SELLER).query(
      api.sell.getMyCollectionAddresses,
      {}
    );
    expect(list[0]).toMatchObject({
      line: "Plot 7, Bon Accord, Pretoria",
      town: "Bon Accord",
      province: "gauteng",
    });
  });

  it("needs a province for the Account-address fallback", async () => {
    const t = makeContext();
    const categoryId = await seedWorld(t);
    const lotId = await completeDraft(t, categoryId, SELLER, {
      collectionAddress: undefined,
      location: "Bon Accord",
    });

    await expect(submit(t, lotId)).rejects.toThrow("where the machine stands");
  });

  it("applies the same rules to createLot without a draft", async () => {
    const t = makeContext();
    const categoryId = await seedWorld(t);
    const photos = await eightPhotos(t);
    const args = {
      ...photos,
      title: "",
      categoryId,
      make: "Case",
      model: "JX45T",
      year: 2019,
      operatingHours: 1200,
      location: "",
      description: "",
      startingPrice: 100_000,
      reservePrice: 0,
      conditionChecklist: {
        engine: true,
        hydraulics: true,
        tires: true,
        serviceHistory: false,
      },
      collectionAddress: FICKSBURG,
      isDraft: false,
    };

    const data = await errorData(
      as(t, NEW_SELLER).mutation(api.auctions.mutations.create.createLot, {
        ...args,
        ...(await eightPhotos(t, NEW_SELLER)),
      })
    );
    expect(data).toMatchObject({ code: "SELLER_DETAILS_REQUIRED" });

    const lotId = await as(t, SELLER).mutation(
      api.auctions.mutations.create.createLot,
      args
    );
    const lot = await getLot(t, lotId);
    expect(lot).toMatchObject({
      status: "pending_review",
      title: "Case JX45T",
      location: "Ficksburg",
      province: "free_state",
    });
  });
});

describe("withdrawLot", () => {
  it("moves a lot waiting for approval back to draft, keeping its photos", async () => {
    const t = makeContext();
    const categoryId = await seedWorld(t);
    const lotId = await completeDraft(t, categoryId);
    await submit(t, lotId);
    const before = await getLot(t, lotId);

    await as(t, SELLER).mutation(api.lots.mutations.lifecycle.withdrawLot, {
      lotId,
    });

    const after = await getLot(t, lotId);
    expect(after?.status).toBe("draft");
    expect(after?.images).toEqual(before?.images);
    expect(after?.updatedAt).toBe(Date.now());
    const counter = await t.run(async (ctx) =>
      ctx.db
        .query("counters")
        .withIndex("by_name", (q) => q.eq("name", "lots"))
        .unique()
    );
    expect(counter?.pending).toBe(0);
    expect(counter?.draft).toBe(1);
  });

  it("is owner only and only from pending_review", async () => {
    const t = makeContext();
    const categoryId = await seedWorld(t);
    const lotId = await completeDraft(t, categoryId);

    await expect(
      as(t, SELLER).mutation(api.lots.mutations.lifecycle.withdrawLot, {
        lotId,
      })
    ).rejects.toThrow("waiting for approval");
    await submit(t, lotId);
    await expect(
      as(t, OTHER).mutation(api.lots.mutations.lifecycle.withdrawLot, {
        lotId,
      })
    ).rejects.toThrow("your own lots");
  });

  it("still does not allow deleting a pending lot", async () => {
    const t = makeContext();
    const categoryId = await seedWorld(t);
    const lotId = await completeDraft(t, categoryId);
    await submit(t, lotId);

    await expect(
      as(t, SELLER).mutation(api.auctions.mutations.delete.deleteDraft, {
        lotId,
      })
    ).rejects.toThrow();
  });
});

describe("not approved", () => {
  /**
   * A lot an admin has rejected with a reason.
   *
   * @param t - Test context
   * @returns The lot id
   */
  async function rejected(t: Ctx): Promise<Id<"lots">> {
    const categoryId = await seedWorld(t);
    const lotId = await completeDraft(t, categoryId);
    await submit(t, lotId);
    await as(t, ADMIN).mutation(api.lots.mutations.lifecycle.rejectLot, {
      lotId,
      reason: "  The hour meter photo is blurred.  ",
      submittedAt: Date.now(),
    });
    return lotId;
  }

  it("stores the reason and tells the seller", async () => {
    const t = makeContext();
    const lotId = await rejected(t);

    const lot = await getLot(t, lotId);
    expect(lot).toMatchObject({
      status: "rejected",
      rejectionReason: "The hour meter photo is blurred.",
      rejectedAt: Date.now(),
    });
    const notes = await t.run(async (ctx) =>
      ctx.db.query("notifications").collect()
    );
    expect(
      notes.find((n: Doc<"notifications">) => n.recipientId === SELLER)
    ).toMatchObject({ title: "Not approved" });
  });

  it("caps the reason length", async () => {
    const t = makeContext();
    const categoryId = await seedWorld(t);
    const lotId = await completeDraft(t, categoryId);
    await submit(t, lotId);

    await expect(
      as(t, ADMIN).mutation(api.lots.mutations.lifecycle.rejectLot, {
        lotId,
        reason: "x".repeat(501),
        submittedAt: Date.now(),
      })
    ).rejects.toThrow("500");
  });

  it("shows the seller the reason on My listings and in the draft", async () => {
    const t = makeContext();
    const lotId = await rejected(t);

    const listings = await as(t, SELLER).query(api.myListings.listMyLots, {
      filter: "all",
      limit: 10,
    });
    expect(listings.rows[0]).toMatchObject({
      rejectionReason: "The hour meter photo is blurred.",
      photoCount: 8,
    });
    const draft = await as(t, SELLER).query(api.sell.getMyDraft, { lotId });
    expect(draft?.rejectionReason).toBe("The hour meter photo is blurred.");
  });

  it("can be edited (back to draft) and sent again, clearing the reason", async () => {
    const t = makeContext();
    const lotId = await rejected(t);

    await as(t, SELLER).mutation(api.auctions.mutations.create.saveDraft, {
      lotId,
      operatingHours: 4851,
    });
    expect((await getLot(t, lotId))?.status).toBe("draft");

    await submit(t, lotId);

    const lot = await getLot(t, lotId);
    expect(lot?.status).toBe("pending_review");
    expect(lot?.rejectionReason ?? undefined).toBeUndefined();
    expect(lot?.rejectedAt ?? undefined).toBeUndefined();
  });

  it("can be sent again directly from rejected", async () => {
    const t = makeContext();
    const lotId = await rejected(t);

    await submit(t, lotId);

    expect((await getLot(t, lotId))?.status).toBe("pending_review");
  });
});

describe("getMySellerReadiness", () => {
  it("lists what is missing for the gate", async () => {
    const t = makeContext();
    await seedWorld(t);

    expect(
      await as(t, NEW_SELLER).query(api.sell.getMySellerReadiness, {})
    ).toMatchObject({
      ready: false,
      missing: ["sellerType", "vatRegistered"],
      sellerType: null,
      vatRegistered: null,
    });
    expect(
      await as(t, SELLER).query(api.sell.getMySellerReadiness, {})
    ).toMatchObject({
      ready: true,
      missing: [],
      sellerType: "farming_business",
      vatRegistered: true,
      sellingAs: "Naidoo Landbou",
    });
    expect(await t.query(api.sell.getMySellerReadiness, {})).toBeNull();
  });
});

describe("getSellSettings and approvalBusinessDays", () => {
  it("returns the defaults the estimate needs", async () => {
    const t = makeContext();
    await seedWorld(t);

    expect(await t.query(api.sell.getSellSettings, {})).toEqual({
      commissionPct: 8,
      vatRatePct: 15,
      approvalBusinessDays: 2,
      minPhotosPerLot: 8,
      requiredPhotoAngles: [...REQUIRED_PHOTO_ANGLES],
    });
  });

  it("lets only an admin change the approval days", async () => {
    const t = makeContext();
    await seedWorld(t);

    await expect(
      as(t, SELLER).mutation(api.admin.platformSettings.updateLotApprovalDays, {
        days: 3,
      })
    ).rejects.toThrow();
    await expect(
      as(t, ADMIN).mutation(api.admin.platformSettings.updateLotApprovalDays, {
        days: 0,
      })
    ).rejects.toThrow("between 1 and 30");
    await as(t, ADMIN).mutation(
      api.admin.platformSettings.updateLotApprovalDays,
      { days: 3 }
    );

    expect(
      (await t.query(api.sell.getSellSettings, {})).approvalBusinessDays
    ).toBe(3);
    expect(
      (await t.query(api.admin.platformSettings.getPlatformSettings, {}))
        .approvalBusinessDays
    ).toBe(3);
  });
});

describe("abandoned-draft cleanup", () => {
  it("keeps an old lot that was withdrawn or saved recently", async () => {
    const t = makeContext();
    const categoryId = await seedWorld(t);
    const recent = await completeDraft(t, categoryId);
    const abandoned = await completeDraft(t, categoryId);
    await t.run(async (ctx) => {
      await ctx.db.patch("lots", abandoned, { updatedAt: undefined });
    });
    // 40 days on: both were created before the 30-day cutoff, but `recent`
    // is saved again (e.g. withdrawn back to draft) just before the run.
    tick(40 * 24 * 60 * 60 * 1000);
    await as(t, SELLER).mutation(api.auctions.mutations.create.saveDraft, {
      lotId: recent,
      operatingHours: 4900,
    });

    await t.mutation(internal.auctions.cleanupDrafts, {});

    expect(await getLot(t, recent)).not.toBeNull();
    expect(await getLot(t, abandoned)).toBeNull();
  });
});

describe("reopening a rejected lot", () => {
  /**
   * A lot an admin set to rejected outside review (e.g. after it was put in a
   * sale), via a direct status write.
   *
   * @param t - Test context
   * @param extra - Fields the lot keeps from the sale
   * @returns The lot id
   */
  async function adminRejected(
    t: Ctx,
    extra: Partial<Doc<"lots">>
  ): Promise<Id<"lots">> {
    const categoryId = await seedWorld(t);
    const lotId = await completeDraft(t, categoryId);
    await t.run(async (ctx) => {
      await ctx.db.patch("lots", lotId, { status: "rejected", ...extra });
    });
    return lotId;
  }

  it("refuses a lot rejected outside review (no rejectedAt)", async () => {
    const t = makeContext();
    const lotId = await adminRejected(t, {});

    await expect(submit(t, lotId)).rejects.toThrow("can't be sent again");
    await expect(
      as(t, SELLER).mutation(api.auctions.mutations.create.saveDraft, {
        lotId,
        operatingHours: 1,
      })
    ).rejects.toThrow("can't be sent again");
    expect(
      await as(t, SELLER).query(api.sell.getMyDraft, { lotId })
    ).toBeNull();
  });

  it("refuses a rejected lot that was in a sale or has a winner", async () => {
    const t = makeContext();
    const auctionId = await t.run(async (ctx) =>
      ctx.db.insert("auctions", {
        title: "Sale",
        status: "published",
        startTime: NOW,
        endTime: NOW + 1,
        createdBy: ADMIN,
        createdAt: NOW,
        updatedAt: NOW,
      })
    );
    const lotId = await adminRejected(t, { rejectedAt: NOW, auctionId });

    await expect(submit(t, lotId)).rejects.toThrow("can't be sent again");

    const t2 = makeContext();
    const won = await adminRejected(t2, { rejectedAt: NOW, winnerId: OTHER });
    await expect(submit(t2, won)).rejects.toThrow("can't be sent again");
  });
});

describe("coordinator review fixes", () => {
  it("1. refuses every seller edit while the lot waits for approval", async () => {
    const t = makeContext();
    const categoryId = await seedWorld(t);
    const lotId = await completeDraft(t, categoryId);
    await submit(t, lotId);

    await expect(
      as(t, SELLER).mutation(api.auctions.mutations.create.saveDraft, {
        lotId,
        collectionAddress: FICKSBURG,
      })
    ).rejects.toThrow("Withdraw it to make changes");
    await expect(
      as(t, SELLER).mutation(api.auctions.mutations.create.saveDraft, {
        lotId,
        collectionAddress: null,
      })
    ).rejects.toThrow("Withdraw it to make changes");
    await expect(
      as(t, SELLER).mutation(api.auctions.mutations.update.updateLot, {
        lotId,
        updates: { operatingHours: 1 },
      })
    ).rejects.toThrow("Withdraw it to make changes");
    expect(await getLot(t, lotId)).toMatchObject({
      status: "pending_review",
      location: "Malmesbury",
      operatingHours: 4850,
    });
  });

  it("2. takes location and province only from the address", async () => {
    const t = makeContext();
    const categoryId = await seedWorld(t);
    const lotId = await completeDraft(t, categoryId, SELLER, {
      location: "Elsewhere",
      province: "gauteng",
    });
    expect(await getLot(t, lotId)).toMatchObject({
      location: "Malmesbury",
      province: "western_cape",
    });

    await as(t, SELLER).mutation(api.auctions.mutations.create.saveDraft, {
      lotId,
      location: "Elsewhere",
      province: "gauteng",
    });
    expect(await getLot(t, lotId)).toMatchObject({
      location: "Malmesbury",
      province: "western_cape",
    });

    await as(t, SELLER).mutation(api.auctions.mutations.update.updateLot, {
      lotId,
      updates: { location: "Elsewhere", province: "gauteng" },
    });
    expect(await getLot(t, lotId)).toMatchObject({
      location: "Malmesbury",
      province: "western_cape",
    });
  });

  it("4. stamps submittedAt and refuses approving or rejecting a changed lot", async () => {
    const t = makeContext();
    const categoryId = await seedWorld(t);
    const lotId = await completeDraft(t, categoryId);
    await submit(t, lotId);
    const seen = (await getLot(t, lotId))?.submittedAt;
    expect(seen).toBe(Date.now());
    const pending = await as(t, ADMIN).query(api.auctions.getPendingLots, {});
    expect(pending.items.find((lot) => lot._id === lotId)?.submittedAt).toBe(
      seen
    );

    // The seller withdraws and sends it again while the admin is reading.
    tick();
    await as(t, SELLER).mutation(api.lots.mutations.lifecycle.withdrawLot, {
      lotId,
    });
    await submit(t, lotId);
    await expect(
      as(t, ADMIN).mutation(api.lots.mutations.lifecycle.approveLot, {
        lotId,
        submittedAt: seen ?? 0,
      })
    ).rejects.toThrow("changed since you opened it");
    await expect(
      as(t, ADMIN).mutation(api.lots.mutations.lifecycle.rejectLot, {
        lotId,
        reason: "Please retake the front photo.",
        submittedAt: seen ?? 0,
      })
    ).rejects.toThrow("changed since you opened it");

    await as(t, ADMIN).mutation(api.lots.mutations.lifecycle.approveLot, {
      lotId,
      submittedAt: Date.now(),
    });
    expect((await getLot(t, lotId))?.status).toBe("approved");
  });

  it("lists current submissions oldest first, leaving old submissions without dates in their own page", async () => {
    const t = makeContext();
    const categoryId = await seedWorld(t);
    const first = await completeDraft(t, categoryId);
    await submit(t, first);
    tick();
    const second = await completeDraft(t, categoryId);
    await submit(t, second);
    await t.run(async (ctx) => {
      await ctx.db.patch("lots", second, { submittedAt: NOW - 1 });
    });
    const args = {
      view: "pending" as const,
      paginationOpts: { cursor: null, numItems: 1 },
    };
    const admin = as(t, ADMIN);
    const page = await admin.query(api.admin.lots.listReviewLots, args);
    expect(page.page.map((lot) => lot._id)).toEqual([second]);
    const next = await admin.query(api.admin.lots.listReviewLots, {
      ...args,
      paginationOpts: { cursor: page.continueCursor, numItems: 1 },
    });
    expect(next.page.map((lot) => lot._id)).toEqual([first]);
    expect(
      await admin.query(api.admin.lots.getReviewLot, { lotId: second })
    ).toMatchObject({
      startingPrice: expect.any(Number),
      submittedAt: NOW - 1,
      seller: { name: "Naidoo Landbou", vatRegistered: true, earlierLots: 1 },
    });
    await expect(
      as(t, SELLER).query(api.admin.lots.getReviewLot, { lotId: first })
    ).rejects.toThrow();
    await expect(
      as(t, SELLER).query(api.admin.lots.listReviewLots, args)
    ).rejects.toThrow();
    await t.run(async (ctx) => {
      await ctx.db.patch("lots", second, { submittedAt: undefined });
    });
    const legacy = await admin.query(api.admin.lots.listReviewLots, {
      ...args,
      view: "legacy",
    });
    expect(legacy.page).toMatchObject([{ _id: second, date: null }]);
  });

  it("approves and assigns atomically to a draft sale, excluding published sales", async () => {
    const t = makeContext();
    const categoryId = await seedWorld(t);
    const lotId = await completeDraft(t, categoryId);
    await submit(t, lotId);
    const sale = {
      title: "December sale",
      startTime: NOW + 100_000,
      endTime: NOW + 200_000,
      createdAt: NOW,
      updatedAt: NOW,
      createdBy: ADMIN,
    };
    const [draft, published] = await t.run(async (ctx) => [
      await ctx.db.insert("auctions", { ...sale, status: "draft" }),
      await ctx.db.insert("auctions", { ...sale, status: "published" }),
    ]);
    const admin = as(t, ADMIN);
    const args = { lotId, submittedAt: Date.now() };
    const sales = await admin.query(api.admin.lots.listDraftSales, {
      paginationOpts: { cursor: null, numItems: 10 },
    });
    expect(sales.page.map((item) => item._id)).toEqual([draft]);
    await expect(
      admin.mutation(api.lots.mutations.lifecycle.approveLot, {
        ...args,
        draftAuctionId: published,
      })
    ).rejects.toThrow("draft sale");
    expect(await getLot(t, lotId)).toMatchObject({ status: "pending_review" });
    await expect(
      admin.mutation(api.lots.mutations.lifecycle.rejectLot, {
        ...args,
        reason: "   ",
      })
    ).rejects.toThrow("reason");
    await admin.mutation(api.lots.mutations.lifecycle.approveLot, {
      ...args,
      draftAuctionId: draft,
    });
    expect(await getLot(t, lotId)).toMatchObject({
      status: "assigned",
      auctionId: draft,
      lotNumber: 1,
      reviewedBy: ADMIN,
      reviewedAt: Date.now(),
    });
    const entries = await t.run((ctx) =>
      ctx.db
        .query("auditLogs")
        .withIndex("by_adminId", (q) => q.eq("adminId", ADMIN))
        .collect()
    );
    const approval = entries.find((entry) => entry.action === "LOT_APPROVED");
    expect(approval).toMatchObject({
      targetId: lotId,
      details: JSON.stringify({ draftAuctionId: draft }),
    });
    const history = await admin.query(api.admin.lots.listReviewLots, {
      view: "approved",
      paginationOpts: { cursor: null, numItems: 10 },
    });
    expect(history.page).toMatchObject([
      { _id: lotId, date: Date.now(), reviewer: "Unknown User" },
    ]);
    expect(
      await admin.query(api.admin.lots.getReviewLot, { lotId })
    ).toBeNull();
  });

  it("lists returned reasons and draft progress only for admins", async () => {
    const t = makeContext();
    const categoryId = await seedWorld(t);
    const returned = await completeDraft(t, categoryId);
    await submit(t, returned);
    const submittedAt = Date.now();
    tick();
    const draft = await completeDraft(t, categoryId);
    const admin = as(t, ADMIN);
    await expect(
      admin.mutation(api.lots.mutations.lifecycle.rejectLot, {
        lotId: returned,
        submittedAt,
        reason: "Retake the serial plate photo.",
        flaggedPhotoAngles: ["serial_plate"],
      })
    ).rejects.toThrow("no longer on this lot");
    await admin.mutation(api.lots.mutations.lifecycle.rejectLot, {
      lotId: returned,
      submittedAt,
      reason: "Retake the front photo.",
      flaggedPhotoAngles: ["front", "front"],
    });
    expect(await getLot(t, returned)).toMatchObject({
      reviewedBy: ADMIN,
      reviewedAt: Date.now(),
      flaggedPhotoAngles: ["front"],
    });
    expect(
      await as(t, SELLER).query(api.sell.getMyDraft, { lotId: returned })
    ).toMatchObject({ flaggedPhotoAngles: ["front"] });
    const entries = await t.run((ctx) =>
      ctx.db
        .query("auditLogs")
        .withIndex("by_adminId", (q) => q.eq("adminId", ADMIN))
        .collect()
    );
    expect(
      entries.find((entry) => entry.action === "LOT_RETURNED")
    ).toMatchObject({
      targetId: returned,
      details: JSON.stringify({
        reason: "Retake the front photo.",
        flaggedPhotoAngles: ["front"],
      }),
    });
    const paginationOpts = { cursor: null, numItems: 10 };
    const returnedPage = await admin.query(api.admin.lots.listReviewLots, {
      view: "returned",
      paginationOpts,
    });
    expect(returnedPage.page).toMatchObject([
      { _id: returned, date: Date.now(), reason: "Retake the front photo." },
    ]);
    const draftPage = await admin.query(api.admin.lots.listReviewLots, {
      view: "drafts",
      paginationOpts,
    });
    expect(draftPage.page).toMatchObject([{ _id: draft, photoCount: 8 }]);
    expect(draftPage.page[0]).not.toHaveProperty("collectionAddress");
    await admin.mutation(api.admin.platformSettings.addProclaimedHoliday, {
      date: "2026-11-04",
    });
    expect(
      await admin.query(api.admin.lots.getReviewSettings, {})
    ).toMatchObject({
      proclaimedHolidays: ["2026-11-04"],
      pending: 0,
      returned: 1,
      drafts: 1,
      approvalBusinessDays: 2,
      minPhotos: 8,
    });
    await expect(
      as(t, SELLER).query(api.admin.lots.getReviewSettings, {})
    ).rejects.toThrow();
  });

  it("separates report-hidden lots and dates them from the hide", async () => {
    const t = makeContext();
    const categoryId = await seedWorld(t);
    const lotId = await completeDraft(t, categoryId);
    await submit(t, lotId);
    const submittedAt = Date.now();
    tick(21 * 86_400_000);
    const hiddenAt = Date.now();
    await t.run(async (ctx) => {
      await ctx.db.patch("lots", lotId, {
        hiddenByFlags: true,
        hiddenByFlagsAt: hiddenAt,
      });
      for (const reason of ["misleading", "suspicious"] as const) {
        await ctx.db.insert("lotFlags", {
          lotId,
          reason,
          reporterId: reason,
          status: "pending",
          createdAt: hiddenAt,
        });
      }
    });
    const admin = as(t, ADMIN);
    const paginationOpts = { cursor: null, numItems: 10 };
    const reports = { count: 2, reasons: ["misleading", "suspicious"] };
    expect(
      await admin.query(api.admin.lots.getReviewLot, { lotId })
    ).toMatchObject({ submittedAt, hiddenAt, reports });
    expect(
      (
        await admin.query(api.admin.lots.listReviewLots, {
          view: "hidden",
          paginationOpts,
        })
      ).page
    ).toMatchObject([{ _id: lotId, date: hiddenAt, reports }]);
    expect(
      (
        await admin.query(api.admin.lots.listReviewLots, {
          view: "pending",
          paginationOpts,
        })
      ).page
    ).toEqual([]);
  });

  it("indexes submission and return timestamps with the agreed names", async () => {
    const t = makeContext();
    await t.run(async (ctx) => {
      expect(
        await ctx.db
          .query("lots")
          .withIndex("by_status_and_submittedAt")
          .first()
      ).toBeNull();
      expect(
        await ctx.db.query("lots").withIndex("by_status_and_rejectedAt").first()
      ).toBeNull();
    });
  });

  it("5. accepts only uploaded photos, keeping refs already on the lot", async () => {
    const t = makeContext();
    const categoryId = await seedWorld(t);

    await expect(
      as(t, SELLER).mutation(api.auctions.mutations.create.saveDraft, {
        images: { front: "https://evil.example/x.jpg" },
      })
    ).rejects.toThrow("Photos must be uploaded");
    // A storage id that no longer exists (convex-test records no content
    // type, so the non-image case is covered in helpers.test.ts).
    const deleted = await t.run(async (ctx) => {
      const id = await ctx.storage.store(new Blob(["x"]));
      await ctx.storage.delete(id);
      return id;
    });
    await expect(
      as(t, SELLER).mutation(api.auctions.mutations.create.saveDraft, {
        images: { front: deleted },
      })
    ).rejects.toThrow("A photo is no longer available");

    // A legacy lot with external refs keeps them, but they don't count.
    const urls = REQUIRED_PHOTO_ANGLES.map(
      (angle) => `https://img.test/${angle}.jpg`
    );
    const lotId = await completeDraft(t, categoryId);
    await t.run(async (ctx) => {
      await ctx.db.patch("lots", lotId, {
        images: urls,
        imageAngles: Object.fromEntries(
          REQUIRED_PHOTO_ANGLES.map((angle) => [
            `https://img.test/${angle}.jpg`,
            angle,
          ])
        ),
      });
    });
    await as(t, SELLER).mutation(api.auctions.mutations.create.saveDraft, {
      lotId,
      images: { additional: urls.slice(0, 4), front: urls[4] },
    });
    await expect(submit(t, lotId)).rejects.toThrow("(you have 0)");
  });

  it("6. keeps No reserve at 0 on a new draft", async () => {
    const t = makeContext();
    await seedWorld(t);

    const lotId = await as(t, SELLER).mutation(
      api.auctions.mutations.create.saveDraft,
      { startingPrice: 100_000 }
    );

    expect((await getLot(t, lotId))?.reservePrice).toBe(0);
  });

  it("7. never drops photos of a legacy array draft when it is re-saved", async () => {
    const t = makeContext();
    const categoryId = await seedWorld(t);
    const lotId = await completeDraft(t, categoryId);
    const refs = await t.run(async (ctx) => {
      const out: string[] = [];
      for (let i = 0; i < 12; i++) {
        out.push(await ctx.storage.store(new Blob([`legacy-${String(i)}`])));
      }
      await ctx.db.patch("lots", lotId, {
        images: out,
        imageAngles: undefined,
      });
      return out;
    });

    const draft = await as(t, SELLER).query(api.sell.getMyDraft, { lotId });
    expect(draft?.photoCount).toBe(12);
    await as(t, SELLER).mutation(api.auctions.mutations.create.saveDraft, {
      lotId,
      images: draft?.images,
    });

    const after = await as(t, SELLER).query(api.sell.getMyDraft, { lotId });
    expect(after?.photos.map((p) => p.ref).sort()).toEqual([...refs].sort());
  });

  it("8. needs an active machine type on submit", async () => {
    const t = makeContext();
    const categoryId = await seedWorld(t);
    const lotId = await completeDraft(t, categoryId);
    await t.run(async (ctx) => {
      await ctx.db.patch("equipmentCategories", categoryId, {
        isActive: false,
      });
    });

    await expect(submit(t, lotId)).rejects.toThrow("machine type");
  });

  it("9. keeps a recently created legacy draft without updatedAt", async () => {
    const t = makeContext();
    const categoryId = await seedWorld(t);
    tick(40 * 24 * 60 * 60 * 1000);
    const fresh = await completeDraft(t, categoryId);
    await t.run(async (ctx) => {
      await ctx.db.patch("lots", fresh, { updatedAt: undefined });
    });

    await t.mutation(internal.auctions.cleanupDrafts, {});

    expect(await getLot(t, fresh)).not.toBeNull();
  });

  it("9. finds abandoned drafts by index, not by scanning recent ones", async () => {
    // Read limit well below the number of old-but-recently-saved drafts, so a
    // scan of every draft created before the cutoff would throw.
    const t = convexTest({
      schema,
      modules,
      transactionLimits: { documentsRead: 100 },
    });
    await t.run(async (ctx) => {
      for (let i = 0; i < 300; i++) {
        await ctx.db.insert("lots", {
          title: `Draft ${String(i)}`,
          make: "",
          model: "",
          year: 0,
          operatingHours: 0,
          location: "",
          reservePrice: 0,
          startingPrice: 0,
          currentPrice: 0,
          minIncrement: 100,
          sellerId: SELLER,
          status: "draft",
          images: { additional: [] },
          createdAt: NOW,
          // Saved again (e.g. withdrawn) 40 days later.
          updatedAt: NOW + 40 * 24 * 60 * 60 * 1000,
        });
      }
    });
    tick(40 * 24 * 60 * 60 * 1000);

    const result = await t.mutation(internal.auctions.cleanupDrafts, {});

    expect(result.deleted).toBe(0);
  });

  it("10. lets an admin read a lot's address, and audits it", async () => {
    const t = makeContext();
    const categoryId = await seedWorld(t);
    const lotId = await completeDraft(t, categoryId);

    await expect(
      as(t, SELLER).mutation(api.admin.lotAddress.getLotCollectionAddress, {
        lotId,
      })
    ).rejects.toThrow();
    const result = await as(t, ADMIN).mutation(
      api.admin.lotAddress.getLotCollectionAddress,
      { lotId }
    );

    expect(result).toEqual({
      address: MALMESBURY,
      formatted: "14 Kerk Street, Malmesbury 7300, Western Cape",
      source: "lot",
    });
    const audit = await t.run(async (ctx) =>
      ctx.db.query("auditLogs").collect()
    );
    expect(audit).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          action: "VIEW_LOT_COLLECTION_ADDRESS",
          targetId: lotId,
          adminId: ADMIN,
        }) as unknown,
      ])
    );
  });

  it("10. returns the Account address for an older lot, or null", async () => {
    const t = makeContext();
    const categoryId = await seedWorld(t);
    const lotId = await completeDraft(t, categoryId, SELLER, {
      collectionAddress: undefined,
    });
    const other = await completeDraft(t, categoryId, OTHER, {
      collectionAddress: undefined,
    });

    expect(
      await as(t, ADMIN).mutation(
        api.admin.lotAddress.getLotCollectionAddress,
        { lotId }
      )
    ).toEqual({
      address: null,
      formatted: "Plot 7, Bon Accord, Pretoria",
      source: "account",
    });
    expect(
      await as(t, ADMIN).mutation(
        api.admin.lotAddress.getLotCollectionAddress,
        { lotId: other }
      )
    ).toBeNull();
  });
});

describe("ID check (owner decision 2026-11-29)", () => {
  it("lets an unverified seller save a draft but not send it", async () => {
    const t = makeContext();
    const categoryId = await seedWorld(t);

    const lotId = await completeDraft(t, categoryId, UNVERIFIED);
    expect((await getLot(t, lotId))?.status).toBe("draft");

    const data = await errorData(submit(t, lotId, UNVERIFIED));
    expect(data).toMatchObject({
      code: "SELLER_DETAILS_REQUIRED",
      message: "Verify your ID before you send a lot.",
      missing: ["idVerified"],
    });
    expect((await getLot(t, lotId))?.status).toBe("draft");
  });

  it("lists the ID check first, before seller type and VAT", async () => {
    const t = makeContext();
    const categoryId = await seedWorld(t);
    await t.run(async (ctx) => {
      const profile = await ctx.db
        .query("profiles")
        .withIndex("by_userId", (q) => q.eq("userId", NEW_SELLER))
        .unique();
      if (profile) {
        await ctx.db.patch("profiles", profile._id, { isVerified: false });
      }
    });
    const lotId = await completeDraft(t, categoryId, NEW_SELLER);

    expect(await errorData(submit(t, lotId, NEW_SELLER))).toMatchObject({
      missing: ["idVerified", "sellerType", "vatRegistered"],
    });
    expect(
      await as(t, NEW_SELLER).query(api.sell.getMySellerReadiness, {})
    ).toMatchObject({
      ready: false,
      idVerified: false,
      missing: ["idVerified", "sellerType", "vatRegistered"],
    });
  });

  it("lets a verified seller send it", async () => {
    const t = makeContext();
    const categoryId = await seedWorld(t);
    const lotId = await completeDraft(t, categoryId, UNVERIFIED);
    await t.run(async (ctx) => {
      const profile = await ctx.db
        .query("profiles")
        .withIndex("by_userId", (q) => q.eq("userId", UNVERIFIED))
        .unique();
      if (profile) {
        await ctx.db.patch("profiles", profile._id, { isVerified: true });
      }
    });

    expect(
      await as(t, UNVERIFIED).query(api.sell.getMySellerReadiness, {})
    ).toMatchObject({ ready: true, idVerified: true, missing: [] });
    await submit(t, lotId, UNVERIFIED);
    expect((await getLot(t, lotId))?.status).toBe("pending_review");
  });

  it("still needs a profile to save a draft", async () => {
    const t = makeContext();
    await seedWorld(t);

    await expect(
      as(t, "user_no_profile").mutation(
        api.auctions.mutations.create.saveDraft,
        {}
      )
    ).rejects.toThrow("profile not found");
  });
});

/**
 * Stores a file in convex-test storage.
 *
 * @param t - Test context
 * @param label - File contents (keeps files distinct)
 * @returns The storage id
 */
const storeFile = (t: Ctx, label: string) =>
  t.run(async (ctx) => await ctx.storage.store(new Blob([label])));

/**
 * A new upload that passed the content check.
 *
 * @param t - Test context
 * @param label - File contents
 * @param userId - Who uploaded it
 * @param kind - What it was checked as
 * @returns The storage id
 */
const storeChecked = (
  t: Ctx,
  label: string,
  userId = SELLER,
  kind: Parameters<typeof markUploadsChecked>[3] = "lot_photo"
) =>
  t.run(async (ctx) => {
    const id = await ctx.storage.store(new Blob([label]));
    await markUploadsChecked(ctx, userId, [id], kind);
    return id;
  });

const fileExists = (t: Ctx, id: Id<"_storage">) =>
  t.run(async (ctx) => (await ctx.db.system.get("_storage", id)) !== null);

const DAY = 24 * 60 * 60 * 1000;

describe("round 3: upload ownership (A)", () => {
  it("refuses another seller's upload, registered or claimed on attach", async () => {
    const t = makeContext();
    const categoryId = await seedWorld(t);
    const registered = await storeFile(t, "other-registered");
    await as(t, OTHER).mutation(api.uploads.registerUpload, {
      storageId: registered,
      kind: "lot_photo",
    });
    // OTHER attaches a fresh unregistered upload: it becomes theirs.
    const attached = await storeChecked(t, "other-attached", OTHER);
    await as(t, OTHER).mutation(api.auctions.mutations.create.saveDraft, {
      categoryId,
      images: { front: attached },
    });
    tick();

    for (const ref of [registered, attached]) {
      await expect(
        as(t, SELLER).mutation(api.auctions.mutations.create.saveDraft, {
          categoryId,
          images: { front: ref },
        })
      ).rejects.toThrow("Photos must be uploaded through AgriBid.");
      tick();
    }
  });

  it("registerUpload is idempotent for the uploader and refuses others and old files", async () => {
    const t = makeContext();
    await seedWorld(t);
    const id = await storeFile(t, "mine");
    const register = (subject: string, storageId: Id<"_storage">) =>
      as(t, subject).mutation(api.uploads.registerUpload, {
        storageId,
        kind: "lot_photo",
      });
    await register(SELLER, id);
    await register(SELLER, id);
    await expect(register(OTHER, id)).rejects.toThrow("can't be used");

    const old = await storeFile(t, "legacy");
    tick(2 * DAY);
    await expect(register(SELLER, old)).rejects.toThrow("can't be used");
  });

  it("refuses an old unregistered file that is not on the lot", async () => {
    const t = makeContext();
    const categoryId = await seedWorld(t);
    const old = await storeFile(t, "legacy");
    tick(2 * DAY);
    await expect(
      as(t, SELLER).mutation(api.auctions.mutations.create.saveDraft, {
        categoryId,
        images: { front: old },
      })
    ).rejects.toThrow("Photos must be uploaded through AgriBid.");
  });

  it("does not let one upload go on two lots", async () => {
    const t = makeContext();
    const categoryId = await seedWorld(t);
    const photo = await storeChecked(t, "shared");
    await as(t, SELLER).mutation(api.auctions.mutations.create.saveDraft, {
      categoryId,
      images: { front: photo },
    });
    tick();
    await expect(
      as(t, SELLER).mutation(api.auctions.mutations.create.saveDraft, {
        categoryId,
        images: { front: photo },
      })
    ).rejects.toThrow("already on another listing");
  });

  it("deleting a draft deletes only the files it owns", async () => {
    const t = makeContext();
    const categoryId = await seedWorld(t);
    const legacy = await storeFile(t, "legacy");
    tick(2 * DAY);
    const own = await storeChecked(t, "own");
    const lotId = await as(t, SELLER).mutation(
      api.auctions.mutations.create.saveDraft,
      { categoryId, images: { front: own } }
    );
    // A legacy file (no registry row) that is also on this lot.
    await t.run(async (ctx) => {
      await ctx.db.patch("lots", lotId, {
        images: { front: own, additional: [legacy] },
      });
    });

    await as(t, SELLER).mutation(api.auctions.mutations.delete.deleteDraft, {
      lotId,
    });

    expect(await fileExists(t, own)).toBe(false);
    expect(await fileExists(t, legacy)).toBe(true);
    const rows = await t.run(async (ctx) => ctx.db.query("uploads").collect());
    expect(rows).toHaveLength(0);
  });

  it("the draft cleanup never deletes another seller's photo", async () => {
    const t = makeContext();
    const categoryId = await seedWorld(t);
    const theirs = await storeChecked(t, "theirs", OTHER);
    const theirLot = await as(t, OTHER).mutation(
      api.auctions.mutations.create.saveDraft,
      { categoryId, images: { front: theirs } }
    );
    tick();
    // A draft that got the other seller's id before this fix.
    const mine = await as(t, SELLER).mutation(
      api.auctions.mutations.create.saveDraft,
      { categoryId }
    );
    await t.run(async (ctx) => {
      await ctx.db.patch("lots", mine, {
        images: { front: theirs, additional: [] },
      });
      await ctx.db.patch("lots", theirLot, {
        updatedAt: Date.now() + 40 * DAY,
      });
    });
    tick(40 * DAY);

    await t.mutation(internal.auctions.cleanupDrafts, {});

    expect(await getLot(t, mine)).toBeNull();
    expect(await fileExists(t, theirs)).toBe(true);
  });

  it("a condition report must be the seller's own; replacing it deletes only an owned file", async () => {
    const t = makeContext();
    const categoryId = await seedWorld(t);
    const lotId = await as(t, SELLER).mutation(
      api.auctions.mutations.create.saveDraft,
      { categoryId }
    );
    const theirs = await storeFile(t, "their-report");
    await as(t, OTHER).mutation(api.uploads.registerUpload, {
      storageId: theirs,
      kind: "condition_report",
    });
    const upload = (storageId: Id<"_storage">) =>
      as(t, SELLER).mutation(
        api.auctions.mutations.update.uploadConditionReport,
        { lotId, storageId }
      );
    await expect(upload(theirs)).rejects.toThrow("can't be used");

    // A legacy report already on the lot is kept when replaced.
    const legacy = await storeFile(t, "legacy-report");
    tick(2 * DAY);
    await t.run(async (ctx) => {
      await ctx.db.patch("lots", lotId, { conditionReportUrl: legacy });
    });
    const first = await storeChecked(t, "report-1", SELLER, "condition_report");
    await upload(first);
    expect(await fileExists(t, legacy)).toBe(true);

    const second = await storeChecked(
      t,
      "report-2",
      SELLER,
      "condition_report"
    );
    await upload(second);
    expect(await fileExists(t, first)).toBe(false);

    await as(t, SELLER).mutation(
      api.auctions.mutations.delete.deleteConditionReport,
      { lotId }
    );
    expect(await fileExists(t, second)).toBe(false);
    expect((await getLot(t, lotId))?.conditionReportUrl).toBeUndefined();
  });
});

describe("round 3: unreadable address on submit (B)", () => {
  it("refuses to send, logs, and never overwrites the address", async () => {
    const t = makeContext();
    const categoryId = await seedWorld(t);
    const lotId = await completeDraft(t, categoryId);
    await t.run(async (ctx) => {
      await ctx.db.patch("lots", lotId, {
        collectionAddress: "not-ciphertext",
      });
    });
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);

    await expect(submit(t, lotId)).rejects.toThrow(
      "We couldn't read where this machine stands"
    );

    expect(spy).toHaveBeenCalledWith(
      "Could not read the collection address of lot",
      lotId
    );
    spy.mockRestore();
    const lot = await getLot(t, lotId);
    expect(lot?.collectionAddress).toBe("not-ciphertext");
    expect(lot?.status).toBe("draft");
  });
});

describe("round 3: flags never approve a revised lot (C)", () => {
  /**
   * Puts a sent lot into the flag-hidden state with one pending flag.
   *
   * @param t - Test context
   * @param lotId - The lot
   * @returns The id of the pending flag
   */
  async function hideByFlags(
    t: Ctx,
    lotId: Id<"lots">
  ): Promise<Id<"lotFlags">> {
    return await t.run(async (ctx) => {
      await ctx.db.patch("lots", lotId, {
        status: "pending_review",
        hiddenByFlags: true,
        hiddenByFlagsAt: Date.now(),
      });
      return await ctx.db.insert("lotFlags", {
        lotId,
        reporterId: OTHER,
        reason: "misleading",
        status: "pending",
        createdAt: Date.now(),
      });
    });
  }

  const dismiss = (t: Ctx, flagId: Id<"lotFlags">) =>
    as(t, ADMIN).mutation(api.auctions.mutations.publish.dismissFlag, {
      flagId,
    });

  it("withdraw clears the flag hide, and the resubmitted lot waits for approval", async () => {
    const t = makeContext();
    const categoryId = await seedWorld(t);
    const lotId = await completeDraft(t, categoryId);
    await submit(t, lotId);
    tick();
    const flagId = await hideByFlags(t, lotId);
    tick();

    await as(t, SELLER).mutation(api.lots.mutations.lifecycle.withdrawLot, {
      lotId,
    });
    expect(await getLot(t, lotId)).toMatchObject({
      status: "draft",
      hiddenByFlags: false,
    });
    tick();
    await submit(t, lotId);
    await dismiss(t, flagId);

    expect((await getLot(t, lotId))?.status).toBe("pending_review");
  });

  it("dismissal restores only a lot not sent again since it was hidden", async () => {
    const t = makeContext();
    const categoryId = await seedWorld(t);
    const lotId = await completeDraft(t, categoryId);
    await submit(t, lotId);
    tick();
    const flagId = await hideByFlags(t, lotId);
    // Sent again after the hide while the flag state stayed on.
    await t.run(async (ctx) => {
      await ctx.db.patch("lots", lotId, { submittedAt: Date.now() + 1 });
    });
    await dismiss(t, flagId);
    expect((await getLot(t, lotId))?.status).toBe("pending_review");

    const other = await completeDraft(t, categoryId);
    await submit(t, other);
    tick();
    const otherFlag = await hideByFlags(t, other);
    await dismiss(t, otherFlag);
    expect(await getLot(t, other)).toMatchObject({
      status: "approved",
      hiddenByFlags: false,
    });
  });
});

describe("round 3: admin edits (D)", () => {
  it("ignores location and province edits on a lot with an address", async () => {
    const t = makeContext();
    const categoryId = await seedWorld(t);
    const lotId = await completeDraft(t, categoryId);
    await as(t, ADMIN).mutation(api.auctions.mutations.update.adminUpdateLot, {
      lotId,
      updates: { location: "Elsewhere", province: "limpopo", title: "Fixed" },
    });
    await as(t, ADMIN).mutation(api.auctions.mutations.update.adminUpdateLot, {
      lotId,
      updates: { clearProvince: true },
    });
    expect(await getLot(t, lotId)).toMatchObject({
      title: "Fixed",
      location: "Malmesbury",
      province: "western_cape",
    });
  });

  it("can't move a draft or not-approved lot into review or approval", async () => {
    const t = makeContext();
    const categoryId = await seedWorld(t);
    const lotId = await completeDraft(t, categoryId);
    for (const status of ["pending_review", "approved"] as const) {
      await expect(
        as(t, ADMIN).mutation(api.auctions.mutations.update.adminUpdateLot, {
          lotId,
          updates: { status },
        })
      ).rejects.toThrow("goes to review only when the seller sends it");
    }
    const result = await as(t, ADMIN).mutation(
      api.auctions.mutations.update.bulkUpdateLots,
      { lotIds: [lotId], updates: { status: "approved" } }
    );
    expect(result.skipped).toEqual([lotId]);
    expect((await getLot(t, lotId))?.status).toBe("draft");
  });
});

describe("round 3: current Sell flow (F)", () => {
  /**
   * Inserts a legacy lot whose photos are an array of stored files.
   *
   * @param t - Test context
   * @param categoryId - Category
   * @param count - Number of photos
   * @returns The lot id and its photo refs
   */
  async function legacyArrayLot(
    t: Ctx,
    categoryId: Id<"equipmentCategories">,
    count: number
  ): Promise<{ lotId: Id<"lots">; refs: string[] }> {
    const refs: string[] = [];
    for (let i = 0; i < count; i++) {
      refs.push(await storeFile(t, `legacy-${String(i)}`));
    }
    tick(2 * DAY);
    const lotId = await t.run(async (ctx) =>
      ctx.db.insert("lots", {
        title: "Old tractor",
        categoryId,
        make: "Ford",
        model: "5000",
        year: 1975,
        operatingHours: 9000,
        location: "Bethlehem",
        description: "",
        startingPrice: 50_000,
        reservePrice: 0,
        currentPrice: 50_000,
        minIncrement: 500,
        images: refs,
        sellerId: SELLER,
        status: "draft",
        createdAt: Date.now(),
      })
    );
    return { lotId, refs };
  }

  /**
   * Every photo ref of a lot, whatever its images shape.
   *
   * @param images - The lot's images
   * @returns The refs
   */
  function allRefs(images: Doc<"lots">["images"] | undefined): string[] {
    if (images === undefined) return [];
    if (Array.isArray(images)) return images;
    return [
      images.front,
      images.engine,
      images.cabin,
      images.rear,
      ...(images.additional ?? []),
    ].filter((ref): ref is string => ref !== undefined);
  }

  it("legacy array photos survive open-and-save through getMyDraft", async () => {
    const t = makeContext();
    const categoryId = await seedWorld(t);
    const { lotId, refs } = await legacyArrayLot(t, categoryId, 11);
    const draft = await as(t, SELLER).query(api.sell.getMyDraft, { lotId });
    expect(draft).not.toBeNull();

    await as(t, SELLER).mutation(api.auctions.mutations.create.saveDraft, {
      lotId,
      images: draft?.images,
      operatingHours: 9100,
    });

    const lot = await getLot(t, lotId);
    expect(new Set(allRefs(lot?.images))).toEqual(new Set(refs));
  });

  it("updateLot keeps a legacy lot's extra photos over the usual cap", async () => {
    const t = makeContext();
    const categoryId = await seedWorld(t);
    const { lotId, refs } = await legacyArrayLot(t, categoryId, 10);
    await as(t, SELLER).mutation(api.auctions.mutations.update.updateLot, {
      lotId,
      updates: { images: { rear: refs[1] } },
    });
    const lot = await getLot(t, lotId);
    expect(new Set(allRefs(lot?.images))).toEqual(new Set(refs));
  });
});

describe("round 3: draft cap and latest draft (G)", () => {
  it("getMyDraft() returns the most recently saved draft, not the newest", async () => {
    const t = makeContext();
    const categoryId = await seedWorld(t);
    const older = await completeDraft(t, categoryId);
    const newer = await completeDraft(t, categoryId);
    expect((await as(t, SELLER).query(api.sell.getMyDraft, {}))?.lotId).toBe(
      newer
    );
    await as(t, SELLER).mutation(api.auctions.mutations.create.saveDraft, {
      lotId: older,
      operatingHours: 5000,
    });
    expect((await as(t, SELLER).query(api.sell.getMyDraft, {}))?.lotId).toBe(
      older
    );
  });

  it("withdrawing may go over the cap; only new drafts are capped", async () => {
    const t = makeContext();
    const categoryId = await seedWorld(t);
    const sent = await completeDraft(t, categoryId);
    await submit(t, sent);
    await t.run(async (ctx) => {
      for (let i = 0; i < 20; i++) {
        await ctx.db.insert("lots", {
          title: `Draft ${String(i)}`,
          make: "",
          model: "",
          year: 0,
          operatingHours: 0,
          location: "",
          description: "",
          startingPrice: 0,
          reservePrice: 0,
          currentPrice: 0,
          minIncrement: 500,
          images: { additional: [] },
          sellerId: SELLER,
          status: "draft",
          createdAt: 0,
        });
      }
    });
    tick();
    await expect(
      as(t, SELLER).mutation(api.auctions.mutations.create.saveDraft, {
        categoryId,
      })
    ).rejects.toThrow("maximum of 20 drafts");
    await as(t, SELLER).mutation(api.lots.mutations.lifecycle.withdrawLot, {
      lotId: sent,
    });
    expect((await getLot(t, sent))?.status).toBe("draft");
  });
});

describe("PR #453 round 2", () => {
  it("P1-2. keeps 'Set a reserve' with no amount apart from No reserve", async () => {
    const t = makeContext();
    const categoryId = await seedWorld(t);
    const lotId = await completeDraft(t, categoryId, SELLER, {
      reservePrice: 0,
      reserveChoice: "set",
    });

    const draft = await as(t, SELLER).query(api.sell.getMyDraft, { lotId });
    expect(draft).toMatchObject({ reservePrice: 0, reserveChoice: "set" });
    // Sending stays blocked until the reserve has an amount.
    await expect(submit(t, lotId)).rejects.toThrow(
      "Enter the reserve, or choose No reserve."
    );

    await as(t, SELLER).mutation(api.auctions.mutations.create.saveDraft, {
      lotId,
      reserveChoice: "none",
    });
    await submit(t, lotId);
    expect((await getLot(t, lotId))?.status).toBe("pending_review");
  });

  it("P1-2. a draft saved before the choice existed has none", async () => {
    const t = makeContext();
    const categoryId = await seedWorld(t);
    const lotId = await completeDraft(t, categoryId);

    const draft = await as(t, SELLER).query(api.sell.getMyDraft, { lotId });
    expect(draft?.reserveChoice).toBeNull();
  });

  it("P2-3. caps the photo minimum at the required shots", () => {
    expect(MAX_MIN_PHOTOS_PER_LOT).toBe(REQUIRED_PHOTO_ANGLES.length);
  });

  it("P2-6. clearing the address also clears its town and province, so submit never falls back", async () => {
    const t = makeContext();
    const categoryId = await seedWorld(t);
    const lotId = await completeDraft(t, categoryId);

    await as(t, SELLER).mutation(api.auctions.mutations.create.saveDraft, {
      lotId,
      collectionAddress: null,
    });

    const lot = await getLot(t, lotId);
    expect(lot?.collectionAddress).toBeUndefined();
    expect(lot?.location).toBe("");
    expect(lot?.province).toBeUndefined();
    await expect(submit(t, lotId)).rejects.toThrow(
      "Add where the machine stands."
    );
  });

  it("P2-6. null on a lot that never had an address leaves its town alone", async () => {
    const t = makeContext();
    const categoryId = await seedWorld(t);
    const lotId = await completeDraft(t, categoryId, SELLER, {
      collectionAddress: undefined,
      location: "Bethlehem",
      province: "free_state",
    });

    await as(t, SELLER).mutation(api.auctions.mutations.create.saveDraft, {
      lotId,
      collectionAddress: null,
    });

    expect(await getLot(t, lotId)).toMatchObject({
      location: "Bethlehem",
      province: "free_state",
    });
  });

  it("P2-7. tells the wizard which photos are uploads", async () => {
    const t = makeContext();
    const categoryId = await seedWorld(t);
    const lotId = await completeDraft(t, categoryId);
    const lot = await getLot(t, lotId);
    const legacyUrl = "https://example.com/old-front.jpg";
    await t.run(async (ctx) => {
      if (lot === null || Array.isArray(lot.images)) throw new Error("lot");
      await ctx.db.patch("lots", lotId, {
        images: {
          ...lot.images,
          additional: [...(lot.images.additional ?? []), legacyUrl],
        },
      });
    });

    const draft = await as(t, SELLER).query(api.sell.getMyDraft, { lotId });
    const byRef = new Map(draft?.photos.map((p) => [p.ref, p.uploaded]));
    expect(byRef.get(legacyUrl)).toBe(false);
    const front =
      lot && !Array.isArray(lot.images) ? lot.images.front : undefined;
    expect(byRef.get(front ?? "")).toBe(true);
  });

  it("P2-8. deletes the seller's own photos that a save replaces or removes", async () => {
    const t = makeContext();
    const categoryId = await seedWorld(t);
    const photos = await eightPhotos(t);
    const lotId = await as(t, SELLER).mutation(
      api.auctions.mutations.create.saveDraft,
      { ...photos, categoryId }
    );
    tick();
    const oldFront = photos.images.front;
    const [left, ...otherExtras] = photos.images.additional;
    const newFront = await storeChecked(t, "new-front");
    const angles = Object.fromEntries(
      Object.entries(photos.imageAngles).filter(
        ([ref]) => ref !== oldFront && ref !== left
      )
    );

    await as(t, SELLER).mutation(api.auctions.mutations.create.saveDraft, {
      lotId,
      images: { ...photos.images, front: newFront, additional: otherExtras },
      imageAngles: { ...angles, [newFront]: "front" },
    });

    expect(await fileExists(t, oldFront as Id<"_storage">)).toBe(false);
    expect(await fileExists(t, left as Id<"_storage">)).toBe(false);
    expect(await fileExists(t, newFront)).toBe(true);
    expect(await fileExists(t, photos.images.rear as Id<"_storage">)).toBe(
      true
    );
    const rows = await t.run(async (ctx) => ctx.db.query("uploads").collect());
    expect(rows.map((r) => r.storageId)).not.toContain(oldFront);
    expect(rows.map((r) => r.storageId)).not.toContain(left);
  });

  it("P2-8. keeps a photo that only moves slot, and never deletes legacy files", async () => {
    const t = makeContext();
    const categoryId = await seedWorld(t);
    const legacy = await storeFile(t, "legacy");
    tick(2 * DAY);
    const own = await storeChecked(t, "own");
    const lotId = await as(t, SELLER).mutation(
      api.auctions.mutations.create.saveDraft,
      { categoryId, images: { front: own } }
    );
    await t.run(async (ctx) => {
      await ctx.db.patch("lots", lotId, {
        images: { front: own, additional: [legacy] },
      });
    });
    tick();

    await as(t, SELLER).mutation(api.auctions.mutations.create.saveDraft, {
      lotId,
      images: { additional: [own] },
    });

    expect(await fileExists(t, own)).toBe(true);
    expect(await fileExists(t, legacy)).toBe(true);
  });

  it("P2-9. My listings says which lots can be sent again", async () => {
    const t = makeContext();
    const categoryId = await seedWorld(t);
    const lotId = await completeDraft(t, categoryId);
    const draftId = await completeDraft(t, categoryId, SELLER, {
      model: "Draft",
    });
    await submit(t, lotId);
    await as(t, ADMIN).mutation(api.lots.mutations.lifecycle.rejectLot, {
      lotId,
      reason: "Blurred photo.",
      submittedAt: Date.now(),
    });

    const list = async () =>
      (
        await as(t, SELLER).query(api.myListings.listMyLots, {
          filter: "all",
          limit: 10,
        })
      ).rows;
    const flag = (page: Awaited<ReturnType<typeof list>>, id: string) =>
      page.find((lot) => lot.lotId === id)?.canResubmit;
    let page = await list();
    expect(flag(page, lotId)).toBe(true);
    expect(flag(page, draftId)).toBe(false);

    // Rejected outside review (no rejectedAt): not editable here.
    await t.run(async (ctx) => {
      await ctx.db.patch("lots", lotId, { rejectedAt: undefined });
    });
    page = await list();
    expect(flag(page, lotId)).toBe(false);
  });
});
