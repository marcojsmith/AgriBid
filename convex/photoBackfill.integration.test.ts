/// <reference types="vite/client" />

/**
 * The photo size backfill (P8b1): the internal functions in `photoBackfill.ts`
 * and the loop `scripts/backfill-photo-sizes.ts` runs over them.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";
import { makeFunctionReference } from "convex/server";

import {
  attachImportedSizes,
  runBackfill,
  type Backend,
  type SizeBytes,
} from "../scripts/lib/photoBackfill";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import {
  STORAGE_SWEEP_MIN_CANDIDATE_GAP_MS,
  UPLOAD_EXPIRY_MS,
} from "./constants";
import schema from "./schema";
import { markUploadsChecked } from "./testUploads.helpers";
import { MAX_LOTS_PER_CALL, upsertLotsHandler } from "./wbtImport";

const modules = import.meta.glob("./**/*.*s");

const SELLER = "user_seller";
const ADMIN = "user_admin";
const NOW = Date.UTC(2026, 11, 24, 6, 30);
const DAY = 24 * 60 * 60 * 1000;

const makeContext = () => convexTest(schema, modules);
type Ctx = ReturnType<typeof makeContext>;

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
 * Moves the clock forward.
 *
 * @param ms - How far
 */
function tick(ms = 10_000): void {
  vi.setSystemTime(Date.now() + ms);
}

/**
 * Stores one file that starts like a WebP image, with its own contents.
 *
 * @returns The storage id
 */
async function storeFile(): Promise<Id<"_storage">> {
  fileCount++;
  const content = new Blob([`RIFF0000WEBPfile-${fileCount.toString()}`]);
  return await t.run((ctx) => ctx.storage.store(content));
}

interface LotOptions {
  seedId?: string;
  sellerId?: string;
  images?: string[];
}

/**
 * Inserts a lot the way an old or imported one looks: its photos have no
 * upload rows.
 *
 * @param options - Overrides
 * @returns The lot id
 */
async function insertLot(options: LotOptions = {}): Promise<Id<"lots">> {
  const images = options.images ?? [];
  const front = images[0];
  const additional = images.slice(1);
  return await t.run((ctx) =>
    ctx.db.insert("lots", {
      title: "Tractor",
      make: "m",
      model: "x",
      year: 2020,
      operatingHours: 1,
      location: "l",
      reservePrice: 0,
      startingPrice: 1000,
      currentPrice: 1000,
      minIncrement: 100,
      sellerId: options.sellerId ?? SELLER,
      status: "draft",
      images: { front, additional },
      seedId: options.seedId,
      updatedAt: NOW,
    })
  );
}

const getLot = (lotId: Id<"lots">) => t.run((ctx) => ctx.db.get("lots", lotId));

const rows = () => t.run((ctx) => ctx.db.query("uploads").collect());

const rowOf = async (storageId: Id<"_storage">) =>
  (await rows()).find((row) => row.storageId === storageId) ?? null;

const fileIds = () =>
  t.run(async (ctx) =>
    (await ctx.db.system.query("_storage").collect()).map((file) => file._id)
  );

const exists = async (ids: Id<"_storage">[]) => {
  const all = new Set(await fileIds());
  return ids.map((id) => all.has(id));
};

interface Sizes {
  thumb: Id<"_storage">;
  small: Id<"_storage">;
  large: Id<"_storage">;
}

const ids = (sizes: Sizes) => [sizes.thumb, sizes.small, sizes.large];

const sizesOf = async (lotId: Id<"lots">, ref: string): Promise<Sizes> => {
  const sizes = (await getLot(lotId))?.photoSizes?.[ref];
  if (!sizes) throw new Error("no sizes");
  return sizes;
};

/**
 * The script's view of the deployment, served by the test backend.
 *
 * @returns A backend that records what was uploaded
 */
function testBackend(): Backend & { uploaded: Id<"_storage">[] } {
  const uploaded: Id<"_storage">[] = [];
  return {
    uploaded,
    query: <T>(path: string, args: Record<string, unknown>) =>
      t.query(makeFunctionReference<"query">(path), args) as Promise<T>,
    mutation: <T>(path: string, args: Record<string, unknown>) =>
      t.mutation(makeFunctionReference<"mutation">(path), args) as Promise<T>,
    upload: async (bytes) => {
      const id = await t.run((ctx) =>
        ctx.storage.store(new Blob([new Uint8Array(bytes)]))
      );
      uploaded.push(id);
      return id;
    },
  };
}

/**
 * Fake resizing: distinct bytes per call, ten in all.
 *
 * @returns The three versions
 */
function fakeSizes(): Promise<SizeBytes> {
  fileCount++;
  const bytes = (name: string, length: number) =>
    new TextEncoder().encode(
      `RIFF0000WEBP${name}${fileCount.toString()}`.padEnd(length, ".")
    );
  return Promise.resolve({
    thumb: bytes("t", 20),
    small: bytes("s", 30),
    large: bytes("l", 40),
  });
}

const download = () => Promise.resolve(new Uint8Array([1, 2, 3]));

const run = (
  apply: boolean,
  overrides: Partial<Parameters<typeof runBackfill>[0]> = {}
) =>
  runBackfill({
    backend: testBackend(),
    download,
    makeSizes: fakeSizes,
    apply,
    log: () => undefined,
    ...overrides,
  });

describe("backfill run", () => {
  it("writes nothing in a dry run", async () => {
    const lotId = await insertLot({ images: [await storeFile()] });
    const before = await fileIds();
    const backend = testBackend();

    const totals = await run(false, { backend });

    expect(totals).toMatchObject({
      lots: 1,
      photosToDo: 1,
      photosDone: 0,
      bytesAdded: 0,
    });
    expect(backend.uploaded).toEqual([]);
    expect(await fileIds()).toEqual(before);
    expect(await rows()).toEqual([]);
    expect((await getLot(lotId))?.photoSizes).toBeUndefined();
  });

  it("adds three versions to each photo, and rows only for the versions", async () => {
    const first = await storeFile();
    const second = await storeFile();
    const lotId = await insertLot({ images: [first, second] });

    const totals = await run(true);

    expect(totals).toMatchObject({
      lots: 1,
      photosDone: 2,
      photosFailed: 0,
      bytesAdded: 180,
    });
    const lot = await getLot(lotId);
    expect(Object.keys(lot?.photoSizes ?? {}).sort()).toEqual(
      [first, second].sort()
    );
    const all = await rows();
    expect(all).toHaveLength(6);
    for (const row of all) {
      expect(row).toMatchObject({ userId: SELLER, lotId, kind: "lot_photo" });
      expect(row.versionOf).toBeDefined();
      expect(row.checkedAs).toBeUndefined();
      expect([first, second]).not.toContain(row.storageId);
    }
    // Only photoSizes changed on the lot.
    expect(lot?.images).toEqual({ front: first, additional: [second] });
    expect(lot?.updatedAt).toBe(NOW);
    expect(await exists([first, second])).toEqual([true, true]);
  });

  it("points versions at the original's row when there is one, and leaves that row alone", async () => {
    const original = await storeFile();
    await t.run((ctx) => markUploadsChecked(ctx, SELLER, [original]));
    const before = await rowOf(original);
    const lotId = await insertLot({ images: [original] });

    await run(true);

    for (const id of ids(await sizesOf(lotId, original))) {
      expect((await rowOf(id))?.versionOf).toBe(before?._id);
    }
    expect(await rowOf(original)).toEqual(before);
  });

  it("does nothing the second time", async () => {
    const photo = await storeFile();
    const lotId = await insertLot({ images: [photo] });
    await run(true);
    const lot = await getLot(lotId);
    const files = await fileIds();
    const backend = testBackend();

    const totals = await run(true, { backend });

    expect(totals).toMatchObject({
      photosDone: 0,
      photosToDo: 0,
      photosAlreadySized: 1,
      bytesAdded: 0,
    });
    expect(backend.uploaded).toEqual([]);
    expect(await getLot(lotId)).toEqual(lot);
    expect(await fileIds()).toEqual(files);
  });

  it("counts and skips refs that aren't stored files", async () => {
    const gone = await storeFile();
    await t.run((ctx) => ctx.storage.delete(gone));
    await insertLot({ images: ["https://x.test/a.jpg", "legacy-ref", gone] });

    const totals = await run(true);

    expect(totals).toMatchObject({ photosSkipped: 3, photosToDo: 0 });
    expect(await rows()).toEqual([]);
  });

  it("leaves retired demo lots alone and counts them", async () => {
    const demo = await insertLot({
      seedId: "demo:1",
      images: [await storeFile()],
    });
    const imported = await insertLot({
      seedId: "wbt:lot:1",
      images: [await storeFile()],
    });

    const totals = await run(true);

    expect(totals).toMatchObject({ lots: 2, demoLots: 1, photosDone: 1 });
    expect((await getLot(demo))?.photoSizes).toBeUndefined();
    expect((await getLot(imported))?.photoSizes).toBeDefined();
  });

  it("goes through every page", async () => {
    for (let i = 0; i < 5; i++) {
      await insertLot({ images: [await storeFile()] });
    }

    const totals = await run(true, { pageSize: 2 });

    expect(totals).toMatchObject({ lots: 5, photosDone: 5 });
  });

  it("reports a failed photo and goes on", async () => {
    const bad = await storeFile();
    const good = await storeFile();
    const lotId = await insertLot({ images: [bad, good] });
    const log = vi.fn();
    let calls = 0;

    const totals = await run(true, {
      log,
      concurrency: 1,
      makeSizes: () => {
        calls++;
        return calls === 1
          ? Promise.reject(new Error("not an image"))
          : fakeSizes();
      },
    });

    expect(totals).toMatchObject({ photosDone: 1, photosFailed: 1 });
    expect(Object.keys((await getLot(lotId))?.photoSizes ?? {})).toEqual([
      good,
    ]);
    expect(log).toHaveBeenCalledWith(expect.stringContaining("not an image"));
  });

  it("removes what it uploaded when a later upload fails", async () => {
    const photo = await storeFile();
    await insertLot({ images: [photo] });
    const backend = testBackend();
    const upload = backend.upload;
    backend.upload = (bytes) =>
      backend.uploaded.length === 2
        ? Promise.reject(new Error("connection lost"))
        : upload(bytes);

    const totals = await run(true, { backend });

    expect(totals).toMatchObject({ photosDone: 0, photosFailed: 1 });
    expect(await exists(backend.uploaded)).toEqual([false, false]);
    expect(await rows()).toEqual([]);
    expect(await exists([photo])).toEqual([true]);
  });

  it("keeps attached versions when the attach answer is lost", async () => {
    const photo = await storeFile();
    const lotId = await insertLot({ images: [photo] });
    const backend = testBackend();
    const mutation = backend.mutation;
    backend.mutation = async <T>(
      path: string,
      args: Record<string, unknown>
    ) => {
      const result = await mutation<T>(path, args);
      if (path === "photoBackfill:attach") throw new Error("connection lost");
      return result;
    };

    await run(true, { backend });

    expect(await exists(ids(await sizesOf(lotId, photo)))).toEqual([
      true,
      true,
      true,
    ]);
    expect(await rows()).toHaveLength(3);
  });

  it("counts a photo removed mid-run as skipped and keeps nothing for it", async () => {
    const photo = await storeFile();
    const lotId = await insertLot({ images: [photo] });
    const backend = testBackend();

    const totals = await run(true, {
      backend,
      download: async () => {
        await t.run((ctx) =>
          ctx.db.patch("lots", lotId, { images: { additional: [] } })
        );
        return new Uint8Array([1]);
      },
    });

    expect(totals).toMatchObject({ photosDone: 0, photosSkipped: 1 });
    expect(await exists(backend.uploaded)).toEqual([false, false, false]);
    expect(await rows()).toEqual([]);
    expect(await exists([photo])).toEqual([true]);
  });
});

/**
 * Three fresh files registered as versions of one of a lot's photos.
 *
 * @param lotId - The lot
 * @param ref - The photo
 * @returns The files
 */
async function registerThree(lotId: Id<"lots">, ref: string): Promise<Sizes> {
  const sizes = {
    thumb: await storeFile(),
    small: await storeFile(),
    large: await storeFile(),
  };
  for (const storageId of ids(sizes)) {
    expect(
      await t.mutation(internal.photoBackfill.addVersion, {
        lotId,
        ref,
        storageId,
      })
    ).not.toBeNull();
  }
  return sizes;
}

const attach = (lotId: Id<"lots">, ref: string, sizes: Sizes) =>
  t.mutation(internal.photoBackfill.attach, { lotId, ref, sizes });

describe("adding a version row", () => {
  const add = (lotId: Id<"lots">, ref: string, storageId: Id<"_storage">) =>
    t.mutation(internal.photoBackfill.addVersion, { lotId, ref, storageId });

  it("never adds a row for a file already on the lot", async () => {
    const photo = await storeFile();
    const other = await storeFile();
    const lotId = await insertLot({ images: [photo, other] });

    expect(await add(lotId, photo, photo)).toBeNull();
    expect(await add(lotId, photo, other)).toBeNull();
    expect(await rows()).toEqual([]);
  });

  it("never patches a row that is already there", async () => {
    const photo = await storeFile();
    const lotId = await insertLot({ images: [photo] });
    const uploaded = await storeFile();
    await t.run((ctx) => markUploadsChecked(ctx, SELLER, [uploaded]));
    const before = await rows();

    expect(await add(lotId, photo, uploaded)).toBeNull();
    expect(await rows()).toEqual(before);
  });

  it("refuses a file that was not just uploaded, and a demo lot", async () => {
    const photo = await storeFile();
    const lotId = await insertLot({ images: [photo] });
    const demo = await insertLot({ seedId: "demo:1", images: [photo] });
    const old = await storeFile();
    tick(2 * 60 * 60 * 1000);

    expect(await add(lotId, photo, old)).toBeNull();
    expect(await add(demo, photo, await storeFile())).toBeNull();
    expect(await rows()).toEqual([]);
  });
});

describe("attaching versions", () => {
  it("accepts the same attach twice", async () => {
    const photo = await storeFile();
    const lotId = await insertLot({ images: [photo] });
    const sizes = await registerThree(lotId, photo);

    expect(await attach(lotId, photo, sizes)).toBe("attached");
    expect(await attach(lotId, photo, sizes)).toBe("attached");
    expect(await exists(ids(sizes))).toEqual([true, true, true]);
  });

  it("refuses a photo that already has versions, and deletes the new ones", async () => {
    const photo = await storeFile();
    const lotId = await insertLot({ images: [photo] });
    const first = await registerThree(lotId, photo);
    const second = await registerThree(lotId, photo);
    await attach(lotId, photo, first);

    expect(await attach(lotId, photo, second)).toBe("refused");

    expect(await sizesOf(lotId, photo)).toEqual(first);
    expect(await exists(ids(first))).toEqual([true, true, true]);
    expect(await exists(ids(second))).toEqual([false, false, false]);
    expect(await rowOf(second.thumb)).toBeNull();
  });

  it("refuses a photo no longer on the lot", async () => {
    const photo = await storeFile();
    const lotId = await insertLot({ images: [photo] });
    const sizes = await registerThree(lotId, photo);
    await t.run((ctx) =>
      ctx.db.patch("lots", lotId, { images: { additional: [] } })
    );

    expect(await attach(lotId, photo, sizes)).toBe("refused");

    expect((await getLot(lotId))?.photoSizes).toBeUndefined();
    expect(await exists([photo, ...ids(sizes)])).toEqual([
      true,
      false,
      false,
      false,
    ]);
  });

  it("refuses files that aren't this lot's new versions, without deleting them", async () => {
    const photo = await storeFile();
    const lotId = await insertLot({ images: [photo] });
    const elsewhere = await insertLot({ images: [photo] });
    const theirs = await registerThree(elsewhere, photo);
    const unknown = {
      thumb: await storeFile(),
      small: await storeFile(),
      large: await storeFile(),
    };

    expect(await attach(lotId, photo, theirs)).toBe("refused");
    expect(await attach(lotId, photo, unknown)).toBe("refused");

    expect((await getLot(lotId))?.photoSizes).toBeUndefined();
    expect(await exists([...ids(theirs), ...ids(unknown)])).toEqual(
      Array<boolean>(6).fill(true)
    );
  });

  it("refuses the same file twice", async () => {
    const photo = await storeFile();
    const lotId = await insertLot({ images: [photo] });
    const sizes = await registerThree(lotId, photo);

    expect(await attach(lotId, photo, { ...sizes, small: sizes.thumb })).toBe(
      "refused"
    );
  });

  it("does not discard versions that are attached or older than the run", async () => {
    const photo = await storeFile();
    const lotId = await insertLot({ images: [photo] });
    const attached = await registerThree(lotId, photo);
    await attach(lotId, photo, attached);
    const stale = await registerThree(lotId, photo);
    tick(2 * 60 * 60 * 1000);

    const deleted = await t.mutation(internal.photoBackfill.discard, {
      lotId,
      storageIds: [...ids(attached), ...ids(stale), photo],
    });

    expect(deleted).toBe(0);
    expect(await exists([photo, ...ids(attached), ...ids(stale)])).toEqual(
      Array<boolean>(7).fill(true)
    );
  });
});

describe("a backfilled version is never a photo or report", () => {
  it("even after the seller has it checked", async () => {
    const photo = await storeFile();
    const lotId = await insertLot({ images: [photo] });
    await run(true);
    const version = (await sizesOf(lotId, photo)).large;

    expect(
      await as(SELLER).action(api.uploadChecks.checkUpload, {
        storageId: version,
        kind: "lot_photo",
      })
    ).toBeNull();
    await expect(
      as(SELLER).mutation(api.auctions.mutations.create.saveDraft, {
        lotId,
        images: { front: photo, additional: [version] },
      })
    ).rejects.toThrow();
    tick();
    await expect(
      as(SELLER).mutation(api.auctions.mutations.update.uploadConditionReport, {
        lotId,
        storageId: version,
      })
    ).rejects.toThrow();

    const lot = await getLot(lotId);
    expect(lot?.images).toEqual({ front: photo, additional: [] });
    expect(lot?.conditionReportUrl).toBeUndefined();
  });

  it("nor another photo's version, nor a photo with versions of its own", async () => {
    const photo = await storeFile();
    const lotId = await insertLot({ images: [photo] });
    await run(true);
    const versions = await sizesOf(lotId, photo);
    const mine: Id<"_storage">[] = [];
    for (let i = 0; i < 4; i++) mine.push(await storeFile());
    await t.run((ctx) => markUploadsChecked(ctx, SELLER, mine));
    const [original, thumb, small, large] = mine;
    for (const storageId of ids(versions)) {
      await as(SELLER).action(api.uploadChecks.checkUpload, {
        storageId,
        kind: "lot_photo",
      });
    }

    const record = (storageId: Id<"_storage">, sizes: Sizes) =>
      as(SELLER).mutation(api.uploads.recordPhotoSizes, { storageId, sizes });

    expect(await record(original, versions)).toBe(false);
    expect(await record(versions.large, { thumb, small, large })).toBe(false);
    expect(await exists(ids(versions))).toEqual([true, true, true]);
  });
});

describe("backfilled versions live and die with their photo", () => {
  /**
   * An old draft with two backfilled photos.
   *
   * @returns The lot and both photos' files
   */
  async function backfilledDraft() {
    const first = await storeFile();
    const second = await storeFile();
    const lotId = await insertLot({ images: [first, second] });
    await run(true);
    return {
      lotId,
      first,
      second,
      firstSizes: await sizesOf(lotId, first),
      secondSizes: await sizesOf(lotId, second),
    };
  }

  it("deletes them when the photo is removed", async () => {
    const lot = await backfilledDraft();

    await as(SELLER).mutation(api.auctions.mutations.create.saveDraft, {
      lotId: lot.lotId,
      images: { front: lot.first, additional: [] },
    });

    expect(await exists(ids(lot.secondSizes))).toEqual([false, false, false]);
    expect(await exists(ids(lot.firstSizes))).toEqual([true, true, true]);
    expect(await exists([lot.second])).toEqual([true]);
    expect(await rows()).toHaveLength(3);
  });

  it("deletes them when the lot is deleted", async () => {
    const lot = await backfilledDraft();

    await as(SELLER).mutation(api.auctions.mutations.delete.deleteDraft, {
      lotId: lot.lotId,
    });

    expect(
      await exists([...ids(lot.firstSizes), ...ids(lot.secondSizes)])
    ).toEqual(Array<boolean>(6).fill(false));
    expect(await exists([lot.first, lot.second])).toEqual([true, true]);
    expect(await rows()).toEqual([]);
  });

  const sweep = async () => {
    await t.action(internal.storageCleanup.sweepOrphanedUploads, {});
    tick(STORAGE_SWEEP_MIN_CANDIDATE_GAP_MS + 60_000);
    await t.action(internal.storageCleanup.sweepOrphanedUploads, {});
  };

  it.each([
    ["while young", 2 * DAY],
    ["long after", 30 * DAY],
  ])("survive two sweep runs %s", async (_when, age) => {
    const lot = await backfilledDraft();
    tick(age);

    await sweep();

    expect(
      await exists([
        lot.first,
        lot.second,
        ...ids(lot.firstSizes),
        ...ids(lot.secondSizes),
      ])
    ).toEqual(Array<boolean>(8).fill(true));
  });

  it("are swept soon after when a run stopped before registering a file", async () => {
    const photo = await storeFile();
    await insertLot({ images: [photo] });
    const orphan = await storeFile();
    tick(2 * DAY);

    await sweep();

    expect(await exists([photo, orphan])).toEqual([true, false]);
  });

  it("are swept when a stopped run never attached them", async () => {
    const photo = await storeFile();
    const lotId = await insertLot({ images: [photo] });
    const sizes = await registerThree(lotId, photo);
    // Past the sweep's window for files without a row: only the rows find them.
    tick(UPLOAD_EXPIRY_MS + 23 * DAY);

    await sweep();

    expect(await exists([photo, ...ids(sizes)])).toEqual([
      true,
      false,
      false,
      false,
    ]);
    expect(await rows()).toEqual([]);
  });
});

describe("the importer", () => {
  it("attaches the versions it made to the lots it wrote", async () => {
    const photo = await storeFile();
    const unsized = await storeFile();
    const lotId = await insertLot({
      seedId: "wbt:lot:1",
      images: [photo, unsized],
    });
    const made = new Map([[photo, await fakeSizes()]]);

    const first = await attachImportedSizes(
      testBackend(),
      ["wbt:lot:1", "wbt:lot:missing"],
      made,
      () => undefined
    );
    const again = await attachImportedSizes(
      testBackend(),
      ["wbt:lot:1"],
      made,
      () => undefined
    );

    expect(first).toEqual({ done: 1, failed: 0, refused: 0 });
    expect(again).toEqual({ done: 0, failed: 0, refused: 0 });
    expect(Object.keys((await getLot(lotId))?.photoSizes ?? {})).toEqual([
      photo,
    ]);
    expect(await rows()).toHaveLength(3);
  });

  it("reports a photo it could not send", async () => {
    const photo = await storeFile();
    await insertLot({ seedId: "wbt:lot:1", images: [photo] });
    const backend = testBackend();
    backend.upload = () => Promise.reject(new Error("connection lost"));
    const log = vi.fn();

    const result = await attachImportedSizes(
      backend,
      ["wbt:lot:1"],
      new Map([[photo, await fakeSizes()]]),
      log
    );

    expect(result).toEqual({ done: 0, failed: 1, refused: 0 });
    expect(log).toHaveBeenCalledWith(
      expect.stringContaining("connection lost")
    );
  });

  it("counts and reports an attach the lot refuses", async () => {
    const photo = await storeFile();
    const lotId = await insertLot({ seedId: "wbt:lot:1", images: [photo] });
    const backend = testBackend();
    const upload = backend.upload.bind(backend);
    // The photo leaves the lot after it was listed.
    backend.upload = async (bytes) => {
      await t.run((ctx) => ctx.db.patch("lots", lotId, { images: [] }));
      return await upload(bytes);
    };
    const log = vi.fn();

    const result = await attachImportedSizes(
      backend,
      ["wbt:lot:1"],
      new Map([[photo, await fakeSizes()]]),
      log
    );

    expect(result).toEqual({ done: 0, failed: 0, refused: 1 });
    expect(log).toHaveBeenCalledWith(expect.stringContaining("refused"));
  });

  /** Convex's limit on index ranges read by one mutation. */
  const READ_LIMIT = 4096;

  it("replaces a full batch of sized photos within the read limit", async () => {
    await t.mutation(internal.wbtImport.ensureSeller, {});
    const auctionId = await t.mutation(internal.wbtImport.upsertSale, {
      seedId: "wbt:sale",
      role: "upcoming",
      closedOrder: 0,
      title: "Sale",
      description: "d",
    });
    const lots: Parameters<typeof upsertLotsHandler>[1]["lots"] = [];
    for (let i = 0; i < MAX_LOTS_PER_CALL; i++) {
      const images = [];
      for (let photo = 0; photo < 10; photo++) images.push(await storeFile());
      const seedId = `wbt:lot:${i.toString()}`;
      const lotId = await insertLot({ seedId, sellerId: "wbt-seller", images });
      await t.run(async (ctx) => {
        for (let bid = 0; bid < 20; bid++) {
          const bidderId = `mock-${bid.toString()}`;
          await ctx.db.insert("bids", {
            lotId,
            bidderId,
            amount: bid + 1,
            timestamp: bid,
            status: "valid",
          });
          await ctx.db.insert("lotBidders", {
            lotId,
            bidderId,
            number: bid + 1,
          });
        }
      });
      lots.push({
        seedId,
        title: "Tractor",
        make: "m",
        model: "x",
        year: 0,
        operatingHours: 0,
        location: "Pretoria",
        category: "Tractor",
        lotNumber: i + 1,
        photos: [await storeFile()],
        status: "sold",
        startingPrice: 1000,
        currentPrice: 1000,
        reservePrice: 0,
        minIncrement: 100,
        hasWinningBid: true,
        bidCount: 1,
        index: i,
        total: MAX_LOTS_PER_CALL,
      });
    }
    await run(true);
    const versions = (await rows()).map((row) => row.storageId);
    const count = { reads: 0 };

    // Each of these can add an index range (a repeat costs nothing, so this
    // only over-counts).
    await t.run((ctx) =>
      upsertLotsHandler(
        {
          ...ctx,
          db: counting(ctx.db, ["get", "query", "patch", "delete"], count),
          storage: counting(ctx.storage, ["delete"], count),
        },
        { auctionId, lots }
      )
    );

    expect(versions).toHaveLength(MAX_LOTS_PER_CALL * 30);
    expect(new Set(await exists(versions))).toEqual(new Set([false]));
    expect(count.reads).toBeGreaterThanOrEqual(3 * versions.length);
    expect(count.reads).toBeLessThan(READ_LIMIT / 2);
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
