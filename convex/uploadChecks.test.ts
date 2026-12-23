/// <reference types="vite/client" />

import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";

import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { MAX_LOT_IMAGE_BYTES, UPLOAD_CANT_BE_USED } from "./constants";
import { contentRefusal, metadataRefusal } from "./lib/mediaSniff";
import { UPLOAD_NOT_CHECKED } from "./lib/uploads";
import schema from "./schema";

const modules = import.meta.glob("./**/*.*s");

const SELLER = "seller";

const makeTest = () => convexTest(schema, modules);
type Tester = ReturnType<typeof makeTest>;

/**
 * Builds file bytes from leading values (numbers or ASCII) plus padding.
 *
 * @param parts - The leading bytes
 * @returns The bytes
 */
function bytes(...parts: (number | string)[]): Uint8Array<ArrayBuffer> {
  const head = parts.flatMap((part) =>
    typeof part === "string" ? Array.from(part, (c) => c.charCodeAt(0)) : [part]
  );
  const out = new Uint8Array(Math.max(32, head.length));
  out.set(head);
  return out;
}

const JPEG = bytes(0xff, 0xd8, 0xff, 0xe0);
const PNG = bytes(0x89, "PNG");
const WEBP = bytes("RIFF", 0, 0, 0, 0, "WEBP");
const HEIC = bytes(0, 0, 0, 24, "ftypheic");
const MP4 = bytes(0, 0, 0, 24, "ftypisom");
const MOV = bytes(0, 0, 0, 20, "ftypqt  ");
const OLD_MOV = bytes(0, 0, 0, 8, "wide");
const WEBM = bytes(0x1a, 0x45, 0xdf, 0xa3);
const PDF = bytes("%PDF-1.7");
const HTML = bytes("<!doctype html><script>");

/**
 * Stores a file the way the upload URL does: the client names the type.
 *
 * @param t - convex-test instance
 * @param content - The bytes
 * @param type - The client's Content-Type
 * @returns The storage id
 */
async function store(
  t: Tester,
  content: Uint8Array<ArrayBuffer>,
  type: string
): Promise<Id<"_storage">> {
  return await t.run(async (ctx) => {
    const id = await ctx.storage.store(new Blob([content], { type }));
    // convex-test does not record the blob's type.
    await ctx.db.patch(
      "_storage" as never,
      id as never,
      { contentType: type } as never
    );
    return id;
  });
}

const as = (t: Tester, subject: string) => t.withIdentity({ subject });

const check = (
  t: Tester,
  storageId: Id<"_storage">,
  kind: "lot_photo" | "cold_start_video" | "condition_report" | "sale_banner",
  subject = SELLER
) => as(t, subject).action(api.uploadChecks.checkUpload, { storageId, kind });

const rowOf = (t: Tester, storageId: Id<"_storage">) =>
  t.run(async (ctx) =>
    ctx.db
      .query("uploads")
      .withIndex("by_storageId", (q) => q.eq("storageId", storageId))
      .unique()
  );

describe("mediaSniff", () => {
  it.each([
    ["lot_photo", JPEG],
    ["lot_photo", PNG],
    ["lot_photo", WEBP],
    ["lot_photo", HEIC],
    ["sale_banner", JPEG],
    ["cold_start_video", MP4],
    ["cold_start_video", MOV],
    ["cold_start_video", OLD_MOV],
    ["cold_start_video", WEBM],
    ["condition_report", PDF],
  ] as const)("accepts %s content", (kind, content) => {
    expect(contentRefusal(kind, content.subarray(0, 12))).toBeNull();
  });

  it.each([
    ["lot_photo", HTML],
    ["lot_photo", PDF],
    ["lot_photo", MP4],
    ["sale_banner", HTML],
    ["sale_banner", HEIC],
    ["cold_start_video", HEIC],
    ["cold_start_video", JPEG],
    ["cold_start_video", HTML],
    ["condition_report", JPEG],
  ] as const)("refuses the wrong content for %s", (kind, content) => {
    expect(contentRefusal(kind, content.subarray(0, 12))).not.toBeNull();
  });

  it("refuses a truncated ftyp box", () => {
    expect(
      contentRefusal("cold_start_video", bytes(0, 0, 0, 8, "ftyp").slice(0, 8))
    ).not.toBeNull();
  });

  it("requires the stored type to agree and the size to fit", () => {
    expect(metadataRefusal("lot_photo", 1, "text/html")).not.toBeNull();
    expect(metadataRefusal("lot_photo", 1, "image/svg+xml")).not.toBeNull();
    expect(metadataRefusal("lot_photo", 1, undefined)).toBeNull();
    expect(metadataRefusal("lot_photo", 1, "image/heif")).toBeNull();
    expect(metadataRefusal("cold_start_video", 1, undefined)).not.toBeNull();
    expect(metadataRefusal("cold_start_video", 1, "video/3gpp")).toBeNull();
    expect(metadataRefusal("condition_report", 1, "text/html")).not.toBeNull();
    expect(
      metadataRefusal("lot_photo", MAX_LOT_IMAGE_BYTES + 1, "image/jpeg")
    ).toBe("That file is too large. The limit is 20 MB.");
  });
});

describe("checkUpload", () => {
  it("marks a file whose contents match and is idempotent", async () => {
    const t = makeTest();
    const id = await store(t, JPEG, "image/jpeg");

    expect(await check(t, id, "lot_photo")).toBeNull();
    expect(await check(t, id, "lot_photo")).toBeNull();

    expect(await rowOf(t, id)).toMatchObject({
      userId: SELLER,
      checkedAs: "lot_photo",
    });
  });

  // The Sell wizard's "Try again" checks the same stored file again.
  it("checks a file again after a call that claimed it but never marked it", async () => {
    const t = makeTest();
    const id = await store(t, MP4, "video/mp4");
    await as(t, SELLER).mutation(api.uploads.registerUpload, {
      storageId: id,
      kind: "cold_start_video",
    });

    expect(await check(t, id, "cold_start_video")).toBeNull();
    expect(await check(t, id, "cold_start_video")).toBeNull();
  });

  it("says a stored file that was removed can't be used", async () => {
    const t = makeTest();
    const id = await store(t, JPEG, "image/jpeg");
    await check(t, id, "lot_photo");
    await t.run(async (ctx) => {
      await ctx.storage.delete(id);
    });

    // The client matches this data to upload the file afresh.
    await expect(check(t, id, "lot_photo")).rejects.toMatchObject({
      data: UPLOAD_CANT_BE_USED,
    });
  });

  it("leaves a disguised file unmarked and says why", async () => {
    const t = makeTest();
    const id = await store(t, HTML, "image/jpeg");

    expect(await check(t, id, "lot_photo")).toContain("isn't a photo");

    expect((await rowOf(t, id))?.checkedAs).toBeUndefined();
  });

  it("refuses on the stored type before reading", async () => {
    const t = makeTest();
    const id = await store(t, JPEG, "text/html");

    expect(await check(t, id, "lot_photo")).not.toBeNull();
  });

  it("refuses someone else's file and signed-out callers", async () => {
    const t = makeTest();
    const id = await store(t, JPEG, "image/jpeg");
    await check(t, id, "lot_photo");

    await expect(check(t, id, "lot_photo", "other")).rejects.toThrow(
      "can't be used"
    );
    await expect(
      t.action(api.uploadChecks.checkUpload, {
        storageId: id,
        kind: "lot_photo",
      })
    ).rejects.toThrow();
  });
});

describe("attaching without the check", () => {
  /**
   * Seeds a category so a draft can be saved.
   *
   * @param t - convex-test instance
   * @returns The category id
   */
  const seedCategory = (t: Tester) =>
    t.run(async (ctx) => {
      await ctx.db.insert("profiles", {
        userId: SELLER,
        role: "seller",
        isVerified: true,
        createdAt: 1,
        updatedAt: 1,
      });
      return await ctx.db.insert("equipmentCategories", {
        name: "Tractors",
        isActive: true,
      });
    });

  const save = (
    t: Tester,
    args: Record<string, unknown>
  ): Promise<Id<"lots">> =>
    as(t, SELLER).mutation(api.auctions.mutations.create.saveDraft, args);

  it("refuses an unchecked photo or video, registered or not", async () => {
    const t = makeTest();
    const categoryId = await seedCategory(t);
    const direct = await store(t, HTML, "image/jpeg");
    const registered = await store(t, HTML, "image/jpeg");
    await as(t, SELLER).mutation(api.uploads.registerUpload, {
      storageId: registered,
      kind: "lot_photo",
    });
    const video = await store(t, HTML, "video/mp4");

    for (const front of [direct, registered]) {
      await expect(save(t, { categoryId, images: { front } })).rejects.toThrow(
        UPLOAD_NOT_CHECKED
      );
    }
    await expect(
      save(t, { categoryId, coldStartVideo: video })
    ).rejects.toThrow(UPLOAD_NOT_CHECKED);
  });

  it("refuses a file checked as another kind", async () => {
    const t = makeTest();
    const categoryId = await seedCategory(t);
    const report = await store(t, PDF, "application/pdf");
    await check(t, report, "condition_report");
    const lotId = await save(t, { categoryId });
    const photo = await store(t, JPEG, "image/jpeg");
    await check(t, photo, "lot_photo");

    await expect(
      as(t, SELLER).mutation(
        api.auctions.mutations.update.uploadConditionReport,
        { lotId, storageId: photo }
      )
    ).rejects.toThrow(UPLOAD_NOT_CHECKED);
  });

  it("refuses a lot's own photo as its condition report", async () => {
    const t = makeTest();
    const categoryId = await seedCategory(t);
    const photo = await store(t, JPEG, "image/jpeg");
    await check(t, photo, "lot_photo");
    const lotId = await save(t, { categoryId, images: { front: photo } });

    await expect(
      as(t, SELLER).mutation(
        api.auctions.mutations.update.uploadConditionReport,
        { lotId, storageId: photo }
      )
    ).rejects.toThrow(UPLOAD_NOT_CHECKED);
  });

  it("keeps files already on the lot, checked or not", async () => {
    const t = makeTest();
    const categoryId = await seedCategory(t);
    const old = await store(t, HTML, "image/jpeg");
    const lotId = await save(t, { categoryId });
    await t.run(async (ctx) => {
      await ctx.db.patch("lots", lotId, {
        images: { front: old, additional: ["https://old.example/a.jpg"] },
      });
    });
    const added = await store(t, JPEG, "image/jpeg");
    await check(t, added, "lot_photo");

    await save(t, {
      lotId,
      images: {
        front: old,
        rear: added,
        additional: ["https://old.example/a.jpg"],
      },
    });

    const lot = await t.run(async (ctx) => ctx.db.get("lots", lotId));
    expect(lot?.images).toMatchObject({ front: old, rear: added });
  });
});

describe("admin attach paths", () => {
  const ADMIN = "admin";

  /**
   * Seeds an admin, a draft lot and a draft sale.
   *
   * @param t - convex-test instance
   * @returns Their ids
   */
  const seed = (t: Tester) =>
    t.run(async (ctx) => {
      await ctx.db.insert("profiles", {
        userId: ADMIN,
        role: "admin",
        isVerified: true,
        createdAt: 1,
        updatedAt: 1,
      });
      const lotId = await ctx.db.insert("lots", {
        title: "Lot",
        make: "m",
        model: "x",
        year: 2020,
        operatingHours: 1,
        location: "l",
        reservePrice: 1,
        startingPrice: 1,
        currentPrice: 1,
        minIncrement: 1,
        sellerId: SELLER,
        status: "draft",
        images: {},
      });
      const auctionId = await ctx.db.insert("auctions", {
        title: "Sale",
        status: "draft",
        startTime: Date.now() + 100_000,
        endTime: Date.now() + 200_000,
        createdBy: ADMIN,
        createdAt: 1,
        updatedAt: 1,
      });
      return { lotId, auctionId };
    });

  it("takes only a checked cold start video", async () => {
    const t = makeTest();
    const { lotId } = await seed(t);
    const video = await store(t, MP4, "video/mp4");
    const attach = () =>
      as(t, ADMIN).mutation(api.auctions.mutations.update.adminUpdateLot, {
        lotId,
        updates: { coldStartVideo: video },
      });

    await expect(attach()).rejects.toThrow(UPLOAD_NOT_CHECKED);
    expect(await check(t, video, "cold_start_video", ADMIN)).toBeNull();
    await attach();
    expect((await rowOf(t, video))?.lotId).toBe(lotId);
  });

  it("refuses a video that is on another lot", async () => {
    const t = makeTest();
    const first = await seed(t);
    const video = await store(t, MP4, "video/mp4");
    await check(t, video, "cold_start_video", ADMIN);
    const attach = (lotId: Id<"lots">) =>
      as(t, ADMIN).mutation(api.auctions.mutations.update.adminUpdateLot, {
        lotId,
        updates: { coldStartVideo: video },
      });
    await attach(first.lotId);
    const other = await t.run(async (ctx) => {
      const lot = await ctx.db.get("lots", first.lotId);
      if (!lot) throw new Error("No lot");
      const { title, make, model, year, operatingHours, location } = lot;
      return await ctx.db.insert("lots", {
        title,
        make,
        model,
        year,
        operatingHours,
        location,
        reservePrice: 1,
        startingPrice: 1,
        currentPrice: 1,
        minIncrement: 1,
        sellerId: SELLER,
        status: "draft",
        images: {},
      });
    });

    await expect(attach(other)).rejects.toThrow("already on another listing");
  });

  it("takes only a checked banner and keeps the current one", async () => {
    const t = makeTest();
    const { auctionId } = await seed(t);
    const banner = await store(t, PNG, "image/png");
    const save = (bannerImage: Id<"_storage">) =>
      as(t, ADMIN).mutation(api.auctions.mutations.adminCrud.updateAuction, {
        auctionId,
        bannerImage,
      });

    await expect(save(banner)).rejects.toThrow(UPLOAD_NOT_CHECKED);
    expect(await check(t, banner, "sale_banner", ADMIN)).toBeNull();
    await save(banner);

    const old = await store(t, HTML, "image/png");
    await t.run(async (ctx) => {
      await ctx.db.patch("auctions", auctionId, { bannerImage: old });
    });
    await save(old);
  });
});
