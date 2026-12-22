/// <reference types="vite/client" />

/**
 * Integration coverage (real in-memory Convex backend) for lot specs, the
 * seller VAT profile, the public lot detail fields and the min-photos gate.
 */

import { describe, expect, it } from "vitest";
import { convexTest } from "convex-test";

import { api } from "./_generated/api";
import type { PhotoAngle } from "./lib/lotSpecs";
import schema from "./schema";
import { markUploadsChecked } from "./testUploads.helpers";
import type { Id } from "./_generated/dataModel";

const modules = import.meta.glob("./**/*.*s");

const ADMIN = "user_admin";
const SELLER = "user_seller";
const BUYER = "user_buyer";

const createTestContext = () => convexTest(schema, modules);
type TestContext = ReturnType<typeof createTestContext>;

const asAdmin = (t: TestContext) => t.withIdentity({ subject: ADMIN });
const asSeller = (t: TestContext) => t.withIdentity({ subject: SELLER });
const asBuyer = (t: TestContext) => t.withIdentity({ subject: BUYER });

/** Eight photo refs covering the required angles (the Sell wizard shot list). */
const FULL_PHOTOS: {
  images: {
    front: string;
    rear: string;
    cabin: string;
    engine: string;
    additional: string[];
  };
  imageAngles: Record<string, PhotoAngle>;
} = {
  images: {
    front: "img-front",
    rear: "img-rear",
    cabin: "img-cab",
    engine: "img-engine",
    additional: ["img-left", "img-right", "img-hours", "img-tyres"],
  },
  imageAngles: {
    "img-front": "front",
    "img-rear": "rear",
    "img-left": "left_side",
    "img-right": "right_side",
    "img-cab": "cab_interior",
    "img-hours": "hour_meter",
    "img-engine": "engine_bay",
    "img-tyres": "tyres",
  },
};

/**
 * Stores `count` image blobs, as the Sell wizard's uploads would.
 *
 * @param t - The convex-test context.
 * @param count - How many photos to store.
 * @returns The storage ids.
 */
async function storePhotos(
  t: TestContext,
  count: number
): Promise<Id<"_storage">[]> {
  return await t.run(async (ctx) => {
    const ids: Id<"_storage">[] = [];
    for (let i = 0; i < count; i++) {
      ids.push(await ctx.storage.store(new Blob([`photo-${String(i)}`])));
    }
    await markUploadsChecked(ctx, SELLER, ids);
    return ids;
  });
}

/**
 * Uploads the eight-angle shot list for real, keeping FULL_PHOTOS' layout.
 *
 * @param t - The convex-test context.
 * @returns Images and angles that reference stored files.
 */
async function uploadFullPhotos(t: TestContext): Promise<typeof FULL_PHOTOS> {
  const idOf = new Map<string, string>();
  await t.run(async (ctx) => {
    for (const ref of Object.keys(FULL_PHOTOS.imageAngles)) {
      idOf.set(ref, await ctx.storage.store(new Blob([ref])));
    }
    await markUploadsChecked(ctx, SELLER, [...idOf.values()]);
  });
  const swap = (ref: string) => idOf.get(ref) ?? ref;
  const { images } = FULL_PHOTOS;
  return {
    images: {
      front: swap(images.front),
      rear: swap(images.rear),
      cabin: swap(images.cabin),
      engine: swap(images.engine),
      additional: images.additional.map(swap),
    },
    imageAngles: Object.fromEntries(
      Object.entries(FULL_PHOTOS.imageAngles).map(([ref, angle]) => [
        swap(ref),
        angle,
      ])
    ),
  };
}

/** Where the test machine stands. */
const STANDS_AT = {
  line: "1 Church Street",
  town: "Pretoria",
  province: "gauteng",
} as const;

/**
 * Seeds profiles, a category and (optionally) the min-photos setting.
 *
 * @param t - The convex-test context.
 * @param minPhotos - Value for the `min_photos_per_lot` setting; omit for the default.
 * @returns The category id.
 */
async function seed(
  t: TestContext,
  minPhotos?: number
): Promise<Id<"equipmentCategories">> {
  return await t.run(async (ctx) => {
    const now = Date.now();
    for (const [userId, role] of [
      [ADMIN, "admin"],
      [SELLER, "seller"],
      [BUYER, "buyer"],
    ] as const) {
      await ctx.db.insert("profiles", {
        userId,
        name: userId,
        email: `${userId}@example.com`,
        role,
        isVerified: true,
        kycStatus: "verified",
        ...(role === "seller" && {
          sellerType: "farming_business" as const,
          vatRegistered: true,
        }),
        createdAt: now,
        updatedAt: now,
      });
    }
    if (minPhotos !== undefined) {
      await ctx.db.insert("settings", {
        key: "min_photos_per_lot",
        value: minPhotos,
        updatedAt: now,
      });
    }
    return await ctx.db.insert("equipmentCategories", {
      name: "Tractors",
      isActive: true,
    });
  });
}

/**
 * Builds createLot args.
 *
 * @param categoryId - Category of the lot.
 * @param extra - Extra/overriding args.
 * @returns Args for `api.auctions.createLot`.
 */
function lotArgs(
  categoryId: Id<"equipmentCategories">,
  extra: Record<string, unknown> = {}
) {
  return {
    title: "John Deere 8R",
    categoryId,
    make: "John Deere",
    model: "8R",
    year: 2020,
    operatingHours: 100,
    location: "Pretoria",
    province: "gauteng" as const,
    description: "A fine tractor",
    startingPrice: 1000,
    reservePrice: 2000,
    images: FULL_PHOTOS.images,
    imageAngles: FULL_PHOTOS.imageAngles,
    collectionAddress: STANDS_AT,
    conditionChecklist: {
      engine: true,
      hydraulics: true,
      tires: true,
      serviceHistory: true,
    },
    ...extra,
  };
}

/**
 * Inserts a lot directly.
 *
 * @param t - The convex-test context.
 * @param categoryId - Category id.
 * @param overrides - Field overrides.
 * @param overrides.status - Lot status.
 * @param overrides.images - Lot images.
 * @param overrides.images.front - Front image reference.
 * @param overrides.images.additional - Additional image references.
 * @returns The new lot id.
 */
async function insertLot(
  t: TestContext,
  categoryId: Id<"equipmentCategories">,
  overrides: {
    status?: "draft" | "pending_review" | "assigned";
    images?: { front?: string; additional: string[] };
  } = {}
): Promise<Id<"lots">> {
  return await t.run(async (ctx) => {
    const front = await ctx.storage.store(new Blob(["front"]));
    return await ctx.db.insert("lots", {
      title: "Tractor",
      make: "M",
      model: "X",
      year: 2020,
      operatingHours: 1,
      location: "Pretoria",
      province: "gauteng",
      categoryId,
      description: "Desc",
      reservePrice: 100,
      startingPrice: 100,
      currentPrice: 100,
      minIncrement: 10,
      sellerId: SELLER,
      status: overrides.status ?? "draft",
      images: overrides.images ?? { front, additional: [] },
      // Old enough to stay clear of the listing-creation cooldown.
      createdAt: Date.now() - 24 * 60 * 60 * 1000,
    });
  });
}

describe("lot specs on createLot", () => {
  it("stores specs and image angles", async () => {
    const t = createTestContext();
    const categoryId = await seed(t, 1);
    const photos = await uploadFullPhotos(t);
    const lotId = await asSeller(t).mutation(
      api.auctions.createLot,
      lotArgs(categoryId, {
        ...photos,
        powerKw: 150,
        drive: "4wd",
        transmission: "16x16",
        frontTyrePct: 80,
        rearTyrePct: 60,
        serialNumber: "SN-1",
      })
    );
    const lot = await t.run(async (ctx) => ctx.db.get("lots", lotId));
    expect(lot).toMatchObject({
      powerKw: 150,
      drive: "4wd",
      transmission: "16x16",
      frontTyrePct: 80,
      rearTyrePct: 60,
      serialNumber: "SN-1",
      imageAngles: photos.imageAngles,
    });
  });

  it("rejects out-of-range specs", async () => {
    const t = createTestContext();
    const categoryId = await seed(t, 1);
    await expect(
      asSeller(t).mutation(
        api.auctions.createLot,
        lotArgs(categoryId, { frontTyrePct: 150 })
      )
    ).rejects.toThrow("Front tyre % must be between 0 and 100");
  });

  it("rejects image angles that do not reference the lot's images", async () => {
    const t = createTestContext();
    const categoryId = await seed(t, 1);
    await expect(
      asSeller(t).mutation(
        api.auctions.createLot,
        lotArgs(categoryId, { imageAngles: { "other-img": "front" } })
      )
    ).rejects.toThrow("Image angles must reference the lot's own images");
  });

  it("rejects unauthenticated callers", async () => {
    const t = createTestContext();
    const categoryId = await seed(t, 1);
    await expect(
      t.mutation(api.auctions.createLot, lotArgs(categoryId))
    ).rejects.toThrow();
  });
});

describe("lot specs on saveDraft", () => {
  it("stores specs on a new draft and patches an existing one", async () => {
    const t = createTestContext();
    const categoryId = await seed(t);
    const [front] = await storePhotos(t, 1);
    const draftId = await asSeller(t).mutation(api.auctions.saveDraft, {
      title: "Draft",
      images: { front, additional: [] },
      categoryId,
      powerKw: 90,
      imageAngles: { [front as string]: "front" },
    });
    expect(
      (await t.run(async (ctx) => ctx.db.get("lots", draftId)))?.powerKw
    ).toBe(90);

    await asSeller(t).mutation(api.auctions.saveDraft, {
      lotId: draftId,
      rearTyrePct: 40,
      drive: "tracks",
    });
    const lot = await t.run(async (ctx) => ctx.db.get("lots", draftId));
    expect(lot).toMatchObject({
      powerKw: 90,
      rearTyrePct: 40,
      drive: "tracks",
    });
  });

  it("rejects invalid specs and mismatched angles on update", async () => {
    const t = createTestContext();
    const categoryId = await seed(t);
    const lotId = await insertLot(t, categoryId);
    await expect(
      asSeller(t).mutation(api.auctions.saveDraft, {
        lotId,
        powerKw: -5,
      })
    ).rejects.toThrow("Power must be between 0 and 2000 kW");
    await expect(
      asSeller(t).mutation(api.auctions.saveDraft, {
        lotId,
        imageAngles: { nope: "rear" },
      })
    ).rejects.toThrow("Image angles must reference the lot's own images");
  });
});

describe("adminUpdateLot specs", () => {
  it("lets an admin set specs without the min-photos gate", async () => {
    const t = createTestContext();
    const categoryId = await seed(t); // default minimum is 8 photos
    const lotId = await insertLot(t, categoryId, {
      status: "pending_review",
      images: { front: "img-front", additional: [] },
    });
    await asAdmin(t).mutation(api.auctions.adminUpdateLot, {
      lotId,
      updates: {
        powerKw: 200,
        serialNumber: "ABC",
        imageAngles: { "img-front": "front" },
      },
    });
    const lot = await t.run(async (ctx) => ctx.db.get("lots", lotId));
    expect(lot).toMatchObject({ powerKw: 200, serialNumber: "ABC" });
  });

  it("rejects non-admins and invalid specs", async () => {
    const t = createTestContext();
    const categoryId = await seed(t);
    const lotId = await insertLot(t, categoryId);
    await expect(
      asBuyer(t).mutation(api.auctions.adminUpdateLot, {
        lotId,
        updates: { powerKw: 10 },
      })
    ).rejects.toThrow();
    await expect(
      asAdmin(t).mutation(api.auctions.adminUpdateLot, {
        lotId,
        updates: { serialNumber: "x".repeat(101) },
      })
    ).rejects.toThrow("Serial number must be at most 100 characters");
    await expect(
      asAdmin(t).mutation(api.auctions.adminUpdateLot, {
        lotId,
        updates: { imageAngles: { nope: "front" } },
      })
    ).rejects.toThrow("Image angles must reference the lot's own images");
  });
});

describe("cold start video validation", () => {
  // convex-test does not record a stored file's content type, so the accept
  // path is covered by the helper unit tests in lib/lotSpecs.test.ts.
  it("rejects a non-video or missing file on every write path", async () => {
    const t = createTestContext();
    const categoryId = await seed(t, 1);
    const image = await t.run(async (ctx) =>
      ctx.storage.store(new Blob(["i"], { type: "image/png" }))
    );
    const missing = await t.run(async (ctx) => {
      const id = await ctx.storage.store(
        new Blob(["v"], { type: "video/mp4" })
      );
      await ctx.storage.delete(id);
      return id;
    });
    const lotId = await insertLot(t, categoryId);
    const photos = await uploadFullPhotos(t);

    await expect(
      asSeller(t).mutation(
        api.auctions.createLot,
        lotArgs(categoryId, { ...photos, coldStartVideo: image })
      )
    ).rejects.toThrow("Cold start video must be a video file");
    await expect(
      asSeller(t).mutation(api.auctions.saveDraft, {
        lotId,
        coldStartVideo: image,
      })
    ).rejects.toThrow("Cold start video must be a video file");
    await expect(
      asSeller(t).mutation(api.auctions.saveDraft, {
        title: "New draft",
        images: { front: photos.images.front, additional: [] },
        coldStartVideo: image,
      })
    ).rejects.toThrow("Cold start video must be a video file");
    await expect(
      asAdmin(t).mutation(api.auctions.adminUpdateLot, {
        lotId,
        updates: { coldStartVideo: missing },
      })
    ).rejects.toThrow("Cold start video file not found");
  });

  /**
   * Stores a file and attaches it to a lot as its cold start video.
   *
   * @param t - The convex-test context.
   * @param lotId - The lot.
   * @returns The storage id.
   */
  async function attachVideo(
    t: TestContext,
    lotId: Id<"lots">
  ): Promise<Id<"_storage">> {
    return await t.run(async (ctx) => {
      const id = await ctx.storage.store(new Blob(["video"]));
      await ctx.db.patch("lots", lotId, { coldStartVideo: id });
      // The seller's own upload, bound to this lot (the upload registry).
      await ctx.db.insert("uploads", {
        storageId: id,
        userId: SELLER,
        kind: "cold_start_video",
        lotId,
        createdAt: Date.now(),
      });
      return id;
    });
  }

  const fileExists = (t: TestContext, id: Id<"_storage">) =>
    t.run(async (ctx) => (await ctx.db.system.get("_storage", id)) !== null);

  it("saveDraft removes the video with null and deletes the file", async () => {
    const t = createTestContext();
    const categoryId = await seed(t);
    const lotId = await insertLot(t, categoryId);
    const videoId = await attachVideo(t, lotId);

    await asSeller(t).mutation(api.auctions.saveDraft, {
      lotId,
      coldStartVideo: null,
    });

    const lot = await t.run(async (ctx) => ctx.db.get("lots", lotId));
    expect(lot?.coldStartVideo).toBeUndefined();
    expect(await fileExists(t, videoId)).toBe(false);
  });

  it("adminUpdateLot removes the video with null and deletes the file", async () => {
    const t = createTestContext();
    const categoryId = await seed(t);
    const lotId = await insertLot(t, categoryId);
    const videoId = await attachVideo(t, lotId);

    await asAdmin(t).mutation(api.auctions.adminUpdateLot, {
      lotId,
      updates: { coldStartVideo: null },
    });

    const lot = await t.run(async (ctx) => ctx.db.get("lots", lotId));
    expect(lot?.coldStartVideo).toBeUndefined();
    expect(await fileExists(t, videoId)).toBe(false);
  });

  it("keeps the file when the same video is re-sent or the field is untouched", async () => {
    const t = createTestContext();
    const categoryId = await seed(t);
    const lotId = await insertLot(t, categoryId);
    const videoId = await attachVideo(t, lotId);

    await asSeller(t).mutation(api.auctions.saveDraft, {
      lotId,
      title: "Same video",
      coldStartVideo: videoId,
    });
    await asAdmin(t).mutation(api.auctions.adminUpdateLot, {
      lotId,
      updates: { coldStartVideo: videoId },
    });
    await asAdmin(t).mutation(api.auctions.adminUpdateLot, {
      lotId,
      updates: { serialNumber: "S1" },
    });

    const lot = await t.run(async (ctx) => ctx.db.get("lots", lotId));
    expect(lot?.coldStartVideo).toBe(videoId);
    expect(await fileExists(t, videoId)).toBe(true);
  });

  it("null on a lot without a video is a harmless no-op", async () => {
    const t = createTestContext();
    const categoryId = await seed(t);
    const lotId = await insertLot(t, categoryId);
    await asSeller(t).mutation(api.auctions.saveDraft, {
      lotId,
      coldStartVideo: null,
    });
    const lot = await t.run(async (ctx) => ctx.db.get("lots", lotId));
    expect(lot?.coldStartVideo).toBeUndefined();
  });

  it("a new draft ignores a null cold start video", async () => {
    const t = createTestContext();
    const categoryId = await seed(t);
    const [front] = await storePhotos(t, 1);
    const draftId = await asSeller(t).mutation(api.auctions.saveDraft, {
      title: "New draft",
      categoryId,
      images: { front, additional: [] },
      coldStartVideo: null,
    });
    const lot = await t.run(async (ctx) => ctx.db.get("lots", draftId));
    expect(lot?.coldStartVideo).toBeUndefined();
  });
});

describe("min photos gate", () => {
  it("rejects createLot submissions below the minimum but allows drafts", async () => {
    const t = createTestContext();
    const categoryId = await seed(t); // default 8
    const [front, a, b] = await storePhotos(t, 3);
    const threePhotos = {
      images: { front, additional: [a, b] },
      imageAngles: { [front as string]: "front" },
    };
    await expect(
      asSeller(t).mutation(
        api.auctions.createLot,
        lotArgs(categoryId, threePhotos)
      )
    ).rejects.toThrow("At least 8 photos are required (you have 3)");

    const draftId = await asSeller(t).mutation(
      api.auctions.createLot,
      lotArgs(categoryId, { ...threePhotos, isDraft: true })
    );
    expect(draftId).toBeDefined();
  });

  it("accepts createLot when the photo count meets the setting", async () => {
    const t = createTestContext();
    const categoryId = await seed(t, 3);
    const lotId = await asSeller(t).mutation(
      api.auctions.createLot,
      lotArgs(categoryId, await uploadFullPhotos(t))
    );
    expect(lotId).toBeDefined();
  });

  it("gates submitLotForReview", async () => {
    const t = createTestContext();
    const categoryId = await seed(t);
    const lotId = await insertLot(t, categoryId);
    await expect(
      asSeller(t).mutation(api.lots.mutations.lifecycle.submitLotForReview, {
        lotId,
      })
    ).rejects.toThrow("At least 8 photos are required (you have 1)");

    await t.run(async (ctx) =>
      ctx.db.insert("settings", {
        key: "min_photos_per_lot",
        value: 1,
        updatedAt: Date.now(),
      })
    );
    // The count passes; the wizard's eight required angles still apply.
    await expect(
      asSeller(t).mutation(api.lots.mutations.lifecycle.submitLotForReview, {
        lotId,
      })
    ).rejects.toThrow("Add the missing photos");
  });

  it("refuses photo edits of a lot waiting for approval", async () => {
    const t = createTestContext();
    const categoryId = await seed(t);
    const lotId = await insertLot(t, categoryId, { status: "pending_review" });
    await expect(
      asSeller(t).mutation(api.auctions.saveDraft, {
        lotId,
        images: { front: "img-front", additional: [] },
      })
    ).rejects.toThrow("Withdraw it to make changes");
    await expect(
      asSeller(t).mutation(api.auctions.updateLot, {
        lotId,
        updates: { images: { additional: [] } },
      })
    ).rejects.toThrow("Withdraw it to make changes");
  });

  describe("photo edits of a draft", () => {
    const photos = (n: number) => ({
      front: "p0",
      additional: Array.from({ length: n - 1 }, (_, i) => `p${String(i + 1)}`),
    });

    it("does not gate draft lots", async () => {
      const t = createTestContext();
      const categoryId = await seed(t);
      const lotId = await insertLot(t, categoryId, {
        status: "draft",
        images: photos(5),
      });
      await asSeller(t).mutation(api.auctions.saveDraft, {
        lotId,
        images: photos(1),
      });
      const lot = await t.run(async (ctx) => ctx.db.get("lots", lotId));
      expect(lot?.images).toEqual(photos(1));
    });
  });

  it("counts a photo reference used twice only once", async () => {
    const t = createTestContext();
    const categoryId = await seed(t, 3);
    const [a, b] = await storePhotos(t, 2);
    await expect(
      asSeller(t).mutation(
        api.auctions.createLot,
        lotArgs(categoryId, {
          images: { front: a, additional: [a, b] },
          imageAngles: { [a as string]: "front" },
        })
      )
    ).rejects.toThrow("At least 3 photos are required (you have 2)");
  });

  it("does not gate approval (grandfathered)", async () => {
    const t = createTestContext();
    const categoryId = await seed(t);
    const lotId = await insertLot(t, categoryId, { status: "pending_review" });
    const result = await asAdmin(t).mutation(
      api.lots.mutations.lifecycle.approveLot,
      { lotId, submittedAt: null }
    );
    expect(result.success).toBe(true);
  });
});

describe("seller VAT profile", () => {
  it("lets a user set their own VAT status and seller type", async () => {
    const t = createTestContext();
    await seed(t);
    await asSeller(t).mutation(api.users.updateMyProfile, {
      vatRegistered: false,
      sellerType: "private_farmer",
    });
    const me = await asSeller(t).query(api.users.getMyProfile, {});
    expect(me?.profile).toMatchObject({
      vatRegistered: false,
      sellerType: "private_farmer",
    });
  });

  it("lets an admin set a seller's profile, audits it and lists it", async () => {
    const t = createTestContext();
    await seed(t);
    await asAdmin(t).mutation(api.users.adminSetSellerVatProfile, {
      userId: SELLER,
      vatRegistered: true,
      sellerType: "dealer",
    });
    const audits = await t.run(async (ctx) =>
      (await ctx.db.query("auditLogs").collect()).filter(
        (row) => row.action === "UPDATE_SELLER_VAT_PROFILE"
      )
    );
    expect(audits).toHaveLength(1);

    const listed = await asAdmin(t).query(api.users.listAllProfiles, {
      paginationOpts: { numItems: 10, cursor: null },
    });
    expect(listed.page.find((p) => p.userId === SELLER)).toMatchObject({
      vatRegistered: true,
      sellerType: "dealer",
    });
  });

  it("rejects non-admins and unknown profiles", async () => {
    const t = createTestContext();
    await seed(t);
    await expect(
      asBuyer(t).mutation(api.users.adminSetSellerVatProfile, {
        userId: SELLER,
        vatRegistered: false,
      })
    ).rejects.toThrow();
    await expect(
      asAdmin(t).mutation(api.users.adminSetSellerVatProfile, {
        userId: "ghost",
        vatRegistered: false,
      })
    ).rejects.toThrow("Profile not found");
  });
});

describe("public lot detail", () => {
  it("exposes specs, cold start video url and the seller VAT kind", async () => {
    const t = createTestContext();
    const categoryId = await seed(t);
    // Start from a seller with no VAT status or type (unknown, legacy).
    await t.run(async (ctx) => {
      const seller = await ctx.db
        .query("profiles")
        .withIndex("by_userId", (q) => q.eq("userId", SELLER))
        .unique();
      if (seller) {
        await ctx.db.patch("profiles", seller._id, {
          sellerType: undefined,
          vatRegistered: undefined,
        });
      }
    });
    const lotId = await insertLot(t, categoryId, {
      status: "assigned",
      images: { front: "https://img.test/front.jpg", additional: [] },
    });
    const storageId = await t.run(async (ctx) =>
      ctx.storage.store(new Blob(["video"]))
    );
    await t.run(async (ctx) => {
      await ctx.db.patch("lots", lotId, {
        powerKw: 120,
        drive: "2wd",
        serialNumber: "SN9",
        imageAngles: { "https://img.test/front.jpg": "front" },
        coldStartVideo: storageId,
      });
    });

    // An unset seller type is labelled "Private seller".
    const detail = await t.query(api.auctions.getLotById, { lotId });
    expect(detail).toMatchObject({
      powerKw: 120,
      drive: "2wd",
      serialNumber: "SN9",
      imageAngles: { "https://img.test/front.jpg": "front" },
      sellerLabel: "Private seller",
    });
    expect(detail?.coldStartVideoUrl).toEqual(expect.any(String));

    await asAdmin(t).mutation(api.users.adminSetSellerVatProfile, {
      userId: SELLER,
      vatRegistered: false,
      sellerType: "dealer",
    });
    const after = await t.query(api.auctions.getLotById, { lotId });
    expect(after).toMatchObject({ sellerLabel: "Dealer" });
  });
});
