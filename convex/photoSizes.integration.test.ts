/// <reference types="vite/client" />

/**
 * Small versions of lot photos (P8a): recording them on the original's upload
 * row, carrying them to the lot, and keeping or deleting their files.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";

import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { cleanupDraftsHandler } from "./auctions/settlement/draftCleanup";
import {
  CLEANUP_BATCH_SIZE,
  MAX_ADDITIONAL_IMAGES,
  STORAGE_SWEEP_MIN_CANDIDATE_GAP_MS,
  UPLOAD_EXPIRY_MS,
} from "./constants";
import { bindUploadsToLot, deleteOwnedLotFile } from "./lib/uploads";
import { RATE_LIMITS } from "./lib/rateLimit";
import { syncLotPhotoSizes } from "./lib/photoSizes";
import { clearLotsTableWithStorage } from "./seeding/clearTables";
import schema from "./schema";
import { markUploadsChecked } from "./testUploads.helpers";

const modules = import.meta.glob("./**/*.*s");

const SELLER = "user_seller";
const OTHER = "user_other";
const ADMIN = "user_admin";
const NOW = Date.UTC(2026, 10, 25, 6, 30);

const makeContext = () => convexTest(schema, modules);
type Ctx = ReturnType<typeof makeContext>;

interface Sizes {
  thumb: Id<"_storage">;
  small: Id<"_storage">;
  large: Id<"_storage">;
}

interface Photo {
  original: Id<"_storage">;
  sizes: Sizes;
}

let t: Ctx;
let fileCount = 0;

beforeEach(async () => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  t = makeContext();
  await t.run(async (ctx) => {
    for (const [userId, role] of [
      [SELLER, "seller"],
      [OTHER, "seller"],
      [ADMIN, "admin"],
    ] as const) {
      await ctx.db.insert("profiles", {
        userId,
        role,
        isVerified: true,
        createdAt: NOW,
        updatedAt: NOW,
      });
    }
    await ctx.db.insert("counters", {
      name: "lots",
      total: 0,
      active: 0,
      pending: 0,
      draft: 0,
      soldCount: 0,
      updatedAt: NOW,
    });
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const as = (subject: string) => t.withIdentity({ subject });

/**
 * Moves the clock forward, by default past the lot-creation cooldown.
 *
 * @param ms - How far to move it
 */
function tick(ms = 10_000): void {
  vi.setSystemTime(Date.now() + ms);
}

/**
 * Stores one file with its own contents.
 *
 * @returns The storage id
 */
async function storeFile(): Promise<Id<"_storage">> {
  fileCount++;
  const content = new Blob([`photo-size-${fileCount.toString()}`]);
  return await t.run((ctx) => ctx.storage.store(content));
}

/**
 * Stores an original and its three versions as `owner`'s checked uploads.
 *
 * @param owner - The uploader
 * @returns The four files
 */
async function uploadPhoto(owner = SELLER): Promise<Photo> {
  const photo: Photo = {
    original: await storeFile(),
    sizes: {
      thumb: await storeFile(),
      small: await storeFile(),
      large: await storeFile(),
    },
  };
  await t.run((ctx) =>
    markUploadsChecked(ctx, owner, [photo.original, ...ids(photo.sizes)])
  );
  return photo;
}

const ids = (sizes: Sizes): Id<"_storage">[] => [
  sizes.thumb,
  sizes.small,
  sizes.large,
];

const record = (photo: Photo, owner = SELLER) =>
  as(owner).mutation(api.uploads.recordPhotoSizes, {
    storageId: photo.original,
    sizes: photo.sizes,
  });

/**
 * A photo whose versions are recorded, as the wizard leaves it.
 *
 * @returns The four files
 */
async function recordedPhoto(): Promise<Photo> {
  const photo = await uploadPhoto();
  expect(await record(photo)).toBe(true);
  return photo;
}

const saveDraft = async (args: {
  lotId?: Id<"lots">;
  front?: string;
  additional?: string[];
}): Promise<Id<"lots">> => {
  const id = await as(SELLER).mutation(
    api.auctions.mutations.create.saveDraft,
    {
      lotId: args.lotId,
      images: { front: args.front, additional: args.additional ?? [] },
    }
  );
  tick();
  return id;
};

const getLot = (lotId: Id<"lots">) => t.run((ctx) => ctx.db.get("lots", lotId));

const rowOf = (storageId: Id<"_storage">) =>
  t.run((ctx) =>
    ctx.db
      .query("uploads")
      .withIndex("by_storageId", (q) => q.eq("storageId", storageId))
      .unique()
  );

/**
 * Which of the files still exist.
 *
 * @param files - Storage ids
 * @returns One flag per file
 */
const existing = (files: Id<"_storage">[]) =>
  t.run(async (ctx) => {
    const out: boolean[] = [];
    for (const id of files) {
      out.push((await ctx.db.system.get("_storage", id)) !== null);
    }
    return out;
  });

const ALL = [true, true, true];
const NONE = [false, false, false];

describe("recording photo versions", () => {
  it("records them on the original's upload row and marks each version", async () => {
    const photo = await uploadPhoto();

    expect(await record(photo)).toBe(true);

    const original = await rowOf(photo.original);
    expect(original?.photoSizes).toEqual(photo.sizes);
    for (const id of ids(photo.sizes)) {
      expect((await rowOf(id))?.versionOf).toBe(original?._id);
    }
  });

  it("says yes again to the same record, and keeps the files", async () => {
    const photo = await recordedPhoto();

    expect(await record(photo)).toBe(true);
    expect(await existing(ids(photo.sizes))).toEqual(ALL);
  });

  it("refuses a second, different record and deletes the new files", async () => {
    const photo = await recordedPhoto();
    const second = {
      original: photo.original,
      sizes: (await uploadPhoto()).sizes,
    };

    expect(await record(second)).toBe(false);

    expect((await rowOf(photo.original))?.photoSizes).toEqual(photo.sizes);
    expect(await existing(ids(photo.sizes))).toEqual(ALL);
    expect(await existing(ids(second.sizes))).toEqual(NONE);
    expect(await rowOf(second.sizes.thumb)).toBeNull();
  });

  it("needs a signed-in caller", async () => {
    const photo = await uploadPhoto();
    await expect(
      t.mutation(api.uploads.recordPhotoSizes, {
        storageId: photo.original,
        sizes: photo.sizes,
      })
    ).rejects.toThrow();
  });

  it("refuses another user's original or version", async () => {
    const mine = await uploadPhoto();
    const theirs = await uploadPhoto(OTHER);

    expect(await record(theirs)).toBe(false);
    expect(
      await record({
        original: mine.original,
        sizes: { ...mine.sizes, large: theirs.sizes.large },
      })
    ).toBe(false);

    expect((await rowOf(mine.original))?.photoSizes).toBeUndefined();
    expect(await existing(ids(theirs.sizes))).toEqual(ALL);
  });

  it("refuses an unchecked file", async () => {
    const photo = await uploadPhoto();
    const unchecked = await storeFile();
    await t.run((ctx) =>
      ctx.db.insert("uploads", {
        storageId: unchecked,
        userId: SELLER,
        kind: "lot_photo",
        createdAt: Date.now(),
      })
    );

    expect(
      await record({
        original: photo.original,
        sizes: { ...photo.sizes, small: unchecked },
      })
    ).toBe(false);
  });

  it("refuses a version already on a lot", async () => {
    const photo = await uploadPhoto();
    await saveDraft({ front: photo.sizes.large });

    expect(await record(photo)).toBe(false);
    expect(await existing(ids(photo.sizes))).toEqual(ALL);
  });

  it("refuses a file that is not a lot photo", async () => {
    const photo = await uploadPhoto();
    const video = await storeFile();
    await t.run((ctx) =>
      markUploadsChecked(ctx, SELLER, [video], "cold_start_video")
    );

    expect(
      await record({
        original: photo.original,
        sizes: { ...photo.sizes, thumb: video },
      })
    ).toBe(false);
    expect(await record({ original: video, sizes: photo.sizes })).toBe(false);
  });

  it("needs four different files", async () => {
    const photo = await uploadPhoto();

    expect(
      await record({
        original: photo.original,
        sizes: { ...photo.sizes, small: photo.sizes.thumb },
      })
    ).toBe(false);
    expect(
      await record({
        original: photo.original,
        sizes: { ...photo.sizes, large: photo.original },
      })
    ).toBe(false);
  });

  it("refuses an original that is itself a version, and another photo's version", async () => {
    const first = await recordedPhoto();
    const second = await uploadPhoto();

    expect(
      await record({ original: first.sizes.large, sizes: second.sizes })
    ).toBe(false);
    expect(
      await record({
        original: second.original,
        sizes: { ...second.sizes, thumb: first.sizes.thumb },
      })
    ).toBe(false);
  });

  it("has its own rate limit, and upload limits fit four files a photo", async () => {
    expect(RATE_LIMITS.upload_url.max).toBe(6000);
    expect(RATE_LIMITS.upload_register.max).toBe(6000);
    await recordedPhoto();
    const rows = await t.run((ctx) => ctx.db.query("rateLimits").collect());
    expect(rows.map((row) => row.action)).toEqual(["upload_sizes"]);
  });
});

describe("a version is never a photo, video or report", () => {
  it.each(["lot_photo", "cold_start_video", "condition_report"] as const)(
    "bindUploadsToLot refuses it as %s",
    async (kind) => {
      const photo = await recordedPhoto();
      const lotId = await saveDraft({});

      await expect(
        t.run((ctx) =>
          bindUploadsToLot(ctx, {
            userId: SELLER,
            lotId,
            refs: [photo.sizes.large],
            existingRefs: [],
            kind,
            notOwnedMessage: "not yours",
          })
        )
      ).rejects.toThrow("not yours");
    }
  );
});

describe("versions reach the lot", () => {
  it("on a new draft, binding the version rows to it", async () => {
    const photo = await recordedPhoto();

    const lotId = await saveDraft({ front: photo.original });

    expect((await getLot(lotId))?.photoSizes).toEqual({
      [photo.original]: photo.sizes,
    });
    for (const id of ids(photo.sizes)) {
      expect((await rowOf(id))?.lotId).toBe(lotId);
    }
  });

  it("on a later save of the same draft", async () => {
    const lotId = await saveDraft({});
    const photo = await recordedPhoto();

    await saveDraft({ lotId, additional: [photo.original] });

    expect((await getLot(lotId))?.photoSizes).toEqual({
      [photo.original]: photo.sizes,
    });
  });

  it("on createLot", async () => {
    const photo = await recordedPhoto();
    const categoryId = await t.run((ctx) =>
      ctx.db.insert("equipmentCategories", { name: "Tractors", isActive: true })
    );

    const lotId = await as(SELLER).mutation(
      api.auctions.mutations.create.createLot,
      {
        title: "Tractor",
        categoryId,
        make: "m",
        model: "x",
        year: 2020,
        operatingHours: 1,
        location: "l",
        description: "d",
        startingPrice: 1000,
        reservePrice: 0,
        images: { front: photo.original },
        conditionChecklist: {
          engine: true,
          hydraulics: true,
          tires: true,
          serviceHistory: true,
        },
        isDraft: true,
      }
    );

    expect((await getLot(lotId))?.photoSizes).toEqual({
      [photo.original]: photo.sizes,
    });
  });

  it("when recorded after the original is already on a draft", async () => {
    const photo = await uploadPhoto();
    const lotId = await saveDraft({ front: photo.original });

    expect(await record(photo)).toBe(true);

    expect((await getLot(lotId))?.photoSizes).toEqual({
      [photo.original]: photo.sizes,
    });
  });

  it("but not when the original has since left the lot", async () => {
    const photo = await uploadPhoto();
    const lotId = await saveDraft({ front: photo.original });
    // Still bound to the lot, no longer one of its photos.
    await t.run((ctx) =>
      ctx.db.patch("lots", lotId, { images: { additional: [] } })
    );

    expect(await record(photo)).toBe(false);

    expect((await getLot(lotId))?.photoSizes).toBeUndefined();
    expect(await existing(ids(photo.sizes))).toEqual(NONE);
    expect(await existing([photo.original])).toEqual([true]);
  });

  it("but not when the lot already has sizes for that photo", async () => {
    const photo = await uploadPhoto();
    const lotId = await saveDraft({ front: photo.original });
    // As a backfill writes them: on the lot, not on the upload row.
    const backfilled = (await uploadPhoto()).sizes;
    await t.run((ctx) =>
      ctx.db.patch("lots", lotId, {
        photoSizes: { [photo.original]: backfilled },
      })
    );

    expect(await record(photo)).toBe(false);

    expect((await getLot(lotId))?.photoSizes).toEqual({
      [photo.original]: backfilled,
    });
    expect(await existing(ids(photo.sizes))).toEqual(NONE);
    expect(await existing(ids(backfilled))).toEqual(ALL);
  });

  it("but not once the lot can no longer be edited", async () => {
    const photo = await uploadPhoto();
    const lotId = await saveDraft({ front: photo.original });
    await t.run((ctx) =>
      ctx.db.patch("lots", lotId, { status: "pending_review" })
    );

    expect(await record(photo)).toBe(false);

    expect((await getLot(lotId))?.photoSizes).toBeUndefined();
    expect(await existing(ids(photo.sizes))).toEqual(NONE);
  });

  it.each([
    [
      "is gone",
      (file: Id<"_storage">) => t.run((ctx) => ctx.storage.delete(file)),
    ],
    [
      "belongs to someone else",
      (file: Id<"_storage">) => patchRow(file, { userId: OTHER }),
    ],
    [
      "is on another lot",
      async (file: Id<"_storage">) => {
        const other = await saveDraft({});
        await patchRow(file, { lotId: other });
      },
    ],
    [
      "is no longer this photo's",
      (file: Id<"_storage">) => patchRow(file, { versionOf: undefined }),
    ],
  ])(
    "saves the photo without sizes when a version %s",
    async (_case, spoil) => {
      const photo = await recordedPhoto();
      await spoil(photo.sizes.small);

      const lotId = await saveDraft({ front: photo.original });

      const lot = await getLot(lotId);
      expect(lot?.images).toMatchObject({ front: photo.original });
      expect(lot?.photoSizes).toBeUndefined();
      expect((await rowOf(photo.original))?.photoSizes).toBeUndefined();
    }
  );

  it("never stores a key that is not a valid field name", async () => {
    const lotId = await saveDraft({});
    await t.run(async (ctx) => {
      await ctx.db.patch("lots", lotId, {
        images: ["$odd", "_odd", "", "https://x.test/é.jpg"],
      });
      await syncLotPhotoSizes(ctx, lotId);
    });

    expect((await getLot(lotId))?.photoSizes).toBeUndefined();
  });

  it("is not returned by the owner's queries", async () => {
    const photo = await recordedPhoto();
    const lotId = await saveDraft({ front: photo.original });

    const results = [
      await as(SELLER).query(api.sell.getMyDraft, { lotId }),
      await as(SELLER).query(api.myListings.listMyLots, {
        filter: "all",
        limit: 10,
      }),
      await as(SELLER).query(api.myListings.getMyLot, { lotId }),
      await as(ADMIN).query(api.auctions.queries.admin.getAllLots, {
        paginationOpts: { numItems: 5, cursor: null },
      }),
      await as(ADMIN).query(api.auctions.queries.admin.getLotEditDetails, {
        lotId,
      }),
    ];

    for (const result of results) {
      expect(result).not.toBeNull();
      expect(JSON.stringify(result)).not.toContain("photoSizes");
      for (const id of ids(photo.sizes)) {
        expect(JSON.stringify(result)).not.toContain(id);
      }
    }
  });
});

/**
 * Changes a file's registry row.
 *
 * @param storageId - The file
 * @param patch - Fields to change
 * @param patch.userId - A new owner
 * @param patch.lotId - A new lot
 * @param patch.versionOf - Unsets the original
 */
async function patchRow(
  storageId: Id<"_storage">,
  patch: { userId?: string; lotId?: Id<"lots">; versionOf?: undefined }
): Promise<void> {
  const row = await rowOf(storageId);
  if (!row) throw new Error("no row");
  await t.run((ctx) => ctx.db.patch("uploads", row._id, patch));
}

describe("versions are deleted with their photo", () => {
  /**
   * A draft with two photos that have versions.
   *
   * @returns The lot and both photos
   */
  async function twoPhotoDraft() {
    const first = await recordedPhoto();
    const second = await recordedPhoto();
    const lotId = await saveDraft({
      front: first.original,
      additional: [second.original],
    });
    return { lotId, first, second };
  }

  it("when a photo is replaced or removed in the wizard", async () => {
    const { lotId, first, second } = await twoPhotoDraft();

    await saveDraft({ lotId, front: first.original });

    expect((await getLot(lotId))?.photoSizes).toEqual({
      [first.original]: first.sizes,
    });
    expect(await existing(ids(second.sizes))).toEqual(NONE);
    expect(await rowOf(second.sizes.thumb)).toBeNull();
    expect(await existing(ids(first.sizes))).toEqual(ALL);
  });

  it("on updateLot, without deleting the original", async () => {
    const { lotId, first, second } = await twoPhotoDraft();

    await as(SELLER).mutation(api.auctions.mutations.update.updateLot, {
      lotId,
      updates: { images: { additional: [] } },
    });

    expect((await getLot(lotId))?.photoSizes).toEqual({
      [first.original]: first.sizes,
    });
    expect(await existing(ids(second.sizes))).toEqual(NONE);
    expect(await existing([second.original])).toEqual([true]);
  });

  it("on deleting a draft by hand", async () => {
    const { lotId, first, second } = await twoPhotoDraft();

    await as(SELLER).mutation(api.auctions.mutations.delete.deleteDraft, {
      lotId,
    });

    expect(await existing(ids(first.sizes))).toEqual(NONE);
    expect(await existing(ids(second.sizes))).toEqual(NONE);
    expect(await rowOf(first.sizes.large)).toBeNull();
  });

  it("on the old-draft cleanup", async () => {
    const { first, second } = await twoPhotoDraft();
    tick(400 * 24 * 60 * 60 * 1000);

    await t.mutation(internal.cronWork.cleanupDrafts, {});

    expect(await existing(ids(first.sizes))).toEqual(NONE);
    expect(await existing(ids(second.sizes))).toEqual(NONE);
  });

  it("keeps a version file that the lot also shows", async () => {
    const { lotId, first, second } = await twoPhotoDraft();
    await t.run(async (ctx) => {
      // Not reachable through any mutation: a second line of defence.
      await ctx.db.patch("lots", lotId, {
        images: { front: first.original, additional: [second.sizes.large] },
      });
      await syncLotPhotoSizes(ctx, lotId);
    });

    expect(await existing(ids(second.sizes))).toEqual([false, false, true]);
  });

  it("keeps the upload record when the file delete fails, so the sweep can retry", async () => {
    const { lotId, first } = await twoPhotoDraft();

    const deleted = await t.run(async (ctx) => {
      const lot = await ctx.db.get("lots", lotId);
      if (!lot) throw new Error("no lot");
      const failing = {
        ...ctx,
        storage: {
          ...ctx.storage,
          delete: () => Promise.reject(new Error("storage down")),
        },
      };
      return await deleteOwnedLotFile(failing, lot, first.sizes.thumb, "test");
    });

    expect(deleted).toBe(false);
    expect((await rowOf(first.sizes.thumb))?.lotId).toBe(lotId);
  });

  it("deleteUpload keeps a version a lot refers to", async () => {
    const photo = await uploadPhoto(ADMIN);
    expect(await record(photo, ADMIN)).toBe(true);
    const lotId = await saveDraft({});
    await t.run((ctx) =>
      ctx.db.patch("lots", lotId, {
        photoSizes: { [photo.original]: photo.sizes },
      })
    );

    await as(ADMIN).mutation(api.auctions.mutations.delete.deleteUpload, {
      storageId: photo.sizes.small,
    });

    expect(await existing([photo.sizes.small])).toEqual([true]);
  });
});

/**
 * Counts the calls to some of an object's methods.
 *
 * @param target - The object
 * @param methods - The methods to count
 * @param count - Where to add them up
 * @param count.reads - The total so far
 * @returns The object, counting
 */
function counting<T extends object>(
  target: T,
  methods: readonly string[],
  count: { reads: number }
): T {
  return new Proxy(target, {
    get(object, key) {
      const value: unknown = Reflect.get(object, key);
      if (typeof value !== "function") return value;
      return (...args: unknown[]): unknown => {
        if (typeof key === "string" && methods.includes(key)) count.reads++;
        return Reflect.apply(value, object, args) as unknown;
      };
    },
  });
}

describe("the old-draft cleanup fits in one transaction", () => {
  /** Convex's limit on index ranges read by one mutation. */
  const READ_LIMIT = 4096;
  const LONG_AFTER = 400 * 24 * 60 * 60 * 1000;

  /**
   * A draft holding all a draft can: every photo with its versions, a
   * condition report and a video.
   *
   * @returns Every file on it
   */
  async function fullDraft(): Promise<Id<"_storage">[]> {
    const photos: Photo[] = [];
    for (let i = 0; i < 4 + MAX_ADDITIONAL_IMAGES; i++) {
      photos.push(await recordedPhoto());
    }
    const [front, engine, cabin, rear, ...additional] = photos.map(
      (photo) => photo.original
    );
    const lotId = await as(SELLER).mutation(
      api.auctions.mutations.create.saveDraft,
      { images: { front, engine, cabin, rear, additional } }
    );
    const report = await storeFile();
    const video = await storeFile();
    await t.run(async (ctx) => {
      await markUploadsChecked(ctx, SELLER, [report], "condition_report");
      await markUploadsChecked(ctx, SELLER, [video], "cold_start_video");
      await ctx.db.patch("lots", lotId, {
        conditionReportUrl: report,
        coldStartVideo: video,
      });
    });
    for (const file of [report, video]) await patchRow(file, { lotId });
    return [
      ...photos.flatMap((photo) => [photo.original, ...ids(photo.sizes)]),
      report,
      video,
    ];
  }

  it("leaves a full batch of full drafts under the read limit", async () => {
    const files = await fullDraft();
    tick(LONG_AFTER);
    const count = { reads: 0 };

    // Each of these adds an index range for a new id (a repeat costs nothing,
    // so this can only over-count).
    await t.run((ctx) =>
      cleanupDraftsHandler({
        ...ctx,
        db: counting(ctx.db, ["get", "query", "patch", "delete"], count),
        storage: counting(ctx.storage, ["delete"], count),
      })
    );

    expect(await existing(files)).toEqual(files.map(() => false));
    // Three for each file: its registry row, that row's delete, the file's.
    expect(count.reads).toBeGreaterThanOrEqual(3 * files.length);
    expect(count.reads * CLEANUP_BATCH_SIZE).toBeLessThan(READ_LIMIT);
  });

  it("takes no more than the batch cap in one run", async () => {
    await t.run(async (ctx) => {
      for (let i = 0; i <= CLEANUP_BATCH_SIZE; i++) {
        await ctx.db.insert("lots", {
          title: "Old draft",
          make: "m",
          model: "x",
          year: 2020,
          operatingHours: 1,
          location: "l",
          reservePrice: 0,
          startingPrice: 0,
          currentPrice: 0,
          minIncrement: 1,
          sellerId: SELLER,
          status: "draft",
          images: { additional: [] },
          updatedAt: NOW,
        });
      }
    });
    tick(LONG_AFTER);

    const result = await t.mutation(internal.cronWork.cleanupDrafts, {});

    expect(result.deleted).toBe(CLEANUP_BATCH_SIZE);
    expect(
      await t.run(async (ctx) => (await ctx.db.query("lots").collect()).length)
    ).toBe(1);
  });
});

describe("imported lots and table clearing", () => {
  /**
   * A lot with versions written the way a backfill would: the original has no
   * upload row.
   *
   * @param seedId - The lot's seed key
   * @param sellerId - The lot's seller, who owns the version rows
   * @returns The lot, the original and the versions
   */
  async function backfilledLot(seedId: string, sellerId: string) {
    const photo = await uploadPhoto(sellerId);
    const lotId = await saveDraft({});
    await t.run(async (ctx) => {
      await ctx.db.patch("lots", lotId, {
        seedId,
        sellerId,
        images: { front: photo.original, additional: [] },
        photoSizes: { [photo.original]: photo.sizes },
      });
      for (const row of await ctx.db.query("uploads").collect()) {
        if (row.storageId === photo.original) {
          await ctx.db.delete("uploads", row._id);
        } else {
          await ctx.db.patch("uploads", row._id, { lotId });
        }
      }
    });
    return { lotId, ...photo };
  }

  it("keeps the entry of a photo that has no upload row", async () => {
    const lot = await backfilledLot("wbt:1", "wbt-seller");

    await t.run((ctx) => syncLotPhotoSizes(ctx, lot.lotId));

    expect((await getLot(lot.lotId))?.photoSizes).toEqual({
      [lot.original]: lot.sizes,
    });
    expect(await existing(ids(lot.sizes))).toEqual(ALL);
  });

  it("deletes versions when the importer replaces a lot's photos", async () => {
    await t.mutation(internal.wbtImport.ensureSeller, {});
    const auctionId = await t.mutation(internal.wbtImport.upsertSale, {
      seedId: "wbt:sale",
      role: "upcoming",
      closedOrder: 0,
      title: "Sale",
      description: "d",
    });
    const lot = await backfilledLot("wbt:lot-1", "wbt-seller");
    const replacement = await storeFile();

    await t.mutation(internal.wbtImport.upsertLots, {
      auctionId,
      lots: [
        {
          seedId: "wbt:lot-1",
          title: "Tractor",
          make: "m",
          model: "x",
          year: 0,
          operatingHours: 0,
          location: "Pretoria",
          category: "Tractor",
          lotNumber: 1,
          photos: [replacement],
          status: "assigned",
          startingPrice: 1000,
          currentPrice: 1000,
          reservePrice: 0,
          minIncrement: 100,
          hasWinningBid: false,
          bidCount: 0,
          index: 0,
          total: 1,
        },
      ],
    });

    expect((await getLot(lot.lotId))?.photoSizes).toBeUndefined();
    expect(await existing(ids(lot.sizes))).toEqual(NONE);
  });

  it("deletes versions when the importer retires a demo lot", async () => {
    const lot = await backfilledLot("demo:1", SELLER);

    await t.mutation(internal.wbtImport.retireOldDemo, { apply: true });

    expect(await getLot(lot.lotId)).toBeNull();
    expect(await existing(ids(lot.sizes))).toEqual(NONE);
    expect(await rowOf(lot.sizes.thumb)).toBeNull();
  });

  it("deletes versions when the lots table is cleared", async () => {
    const lot = await backfilledLot("demo:2", SELLER);

    await t.run((ctx) => clearLotsTableWithStorage(ctx));

    expect(await existing(ids(lot.sizes))).toEqual(NONE);
  });
});

describe("the orphan sweep and photo versions", () => {
  const sweep = () =>
    t.action(internal.storageCleanup.sweepOrphanedUploads, {});

  it("keeps versions a lot refers to only through photoSizes, then none survive the lot", async () => {
    const photo = await recordedPhoto();
    const lotId = await saveDraft({ front: photo.original });
    // No registry rows: nothing but the lot protects the files.
    await t.run(async (ctx) => {
      for (const row of await ctx.db.query("uploads").collect()) {
        await ctx.db.delete("uploads", row._id);
      }
    });
    tick(2 * 24 * 60 * 60 * 1000);
    await sweep();
    tick(STORAGE_SWEEP_MIN_CANDIDATE_GAP_MS + 60_000);
    await sweep();

    expect(await existing([photo.original, ...ids(photo.sizes)])).toEqual([
      true,
      true,
      true,
      true,
    ]);
    expect((await getLot(lotId))?.photoSizes).toBeDefined();
  });

  it("leaves no version behind once the lot is deleted", async () => {
    const photo = await recordedPhoto();
    const lotId = await saveDraft({ front: photo.original });
    tick(UPLOAD_EXPIRY_MS + 60_000);
    await sweep();
    tick(STORAGE_SWEEP_MIN_CANDIDATE_GAP_MS + 60_000);
    await sweep();
    expect(await existing(ids(photo.sizes))).toEqual(ALL);

    await as(SELLER).mutation(api.auctions.mutations.delete.deleteDraft, {
      lotId,
    });

    expect(await existing([photo.original, ...ids(photo.sizes)])).toEqual([
      false,
      false,
      false,
      false,
    ]);
  });

  it("removes versions that never reached a lot once they expire", async () => {
    const photo = await recordedPhoto();
    tick(UPLOAD_EXPIRY_MS + 60_000);
    await sweep();
    tick(STORAGE_SWEEP_MIN_CANDIDATE_GAP_MS + 60_000);
    await sweep();

    expect(await existing(ids(photo.sizes))).toEqual(NONE);
  });
});
