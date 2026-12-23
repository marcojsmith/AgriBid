/// <reference types="vite/client" />

import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { deleteUploadHandler } from "./auctions/mutations/delete";
import { DELETE_UPLOAD_SCAN_CAP } from "./constants";
import { UNREGISTERED_UPLOAD_WINDOW_MS } from "./lib/uploads";
import schema from "./schema";

const modules = import.meta.glob("./**/*.*s");
const NOW = new Date("2026-03-20T00:00:00Z").getTime();
const ADMIN = "admin_1";

const makeTest = () => convexTest(schema, modules);
type Tester = ReturnType<typeof makeTest>;

let t: Tester;
let fileCount = 0;

beforeEach(async () => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  t = makeTest();
  await t.run(async (ctx) => {
    await ctx.db.insert("profiles", {
      userId: ADMIN,
      role: "admin",
      isVerified: true,
      createdAt: 1,
      updatedAt: 1,
    });
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/**
 * Stores a file, uploaded at NOW. convex-test never moves creation times
 * backwards, so tests make a file older by moving the clock on.
 *
 * @returns The storage id.
 */
async function storeFile(): Promise<Id<"_storage">> {
  // Distinct content: convex-test builds a file's URL from its hash.
  fileCount++;
  const content = new Blob([`delete-upload-${fileCount.toString()}`]);
  return await t.run((ctx) => ctx.storage.store(content));
}

/**
 * Registers a file as a sale banner upload.
 *
 * @param storageId - The file.
 * @param userId - Who uploaded it.
 * @param owner - The lot or ticket it is on, if any.
 * @param owner.lotId - The lot.
 * @param owner.ticketId - The ticket.
 */
async function register(
  storageId: Id<"_storage">,
  userId = ADMIN,
  owner: { lotId?: Id<"lots">; ticketId?: Id<"supportTickets"> } = {}
): Promise<void> {
  await t.run(async (ctx) => {
    await ctx.db.insert("uploads", {
      storageId,
      userId,
      kind: "sale_banner",
      createdAt: NOW,
      ...owner,
    });
  });
}

const insert = (fn: (ctx: MutationCtx) => Promise<void>) => t.run(fn);

const lotRow = (images: string[] = []) => ({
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
  sellerId: "s",
  status: "draft" as const,
  images: { additional: images },
});

const auctionRow = (bannerImage?: Id<"_storage">) => ({
  title: "a",
  startTime: 1,
  endTime: 2,
  status: "draft" as const,
  createdBy: ADMIN,
  createdAt: 1,
  updatedAt: 1,
  bannerImage,
});

const remove = (storageId: Id<"_storage">, subject = ADMIN) =>
  t
    .withIdentity({ subject })
    .mutation(api.auctions.mutations.delete.deleteUpload, { storageId });

const exists = (id: Id<"_storage">) =>
  t.run(async (ctx) => (await ctx.db.system.get("_storage", id)) !== null);

const rows = () => t.run((ctx) => ctx.db.query("uploads").collect());

/**
 * Asks for a delete that must be refused, and checks the file stayed and the
 * reason was logged.
 *
 * @param storageId - The file.
 */
async function expectKept(storageId: Id<"_storage">): Promise<void> {
  await expect(remove(storageId)).resolves.toBeNull();
  expect(await exists(storageId)).toBe(true);
  expect(console.warn).toHaveBeenCalledWith(
    expect.stringContaining(`Kept upload ${storageId}`)
  );
}

describe("deleteUpload", () => {
  it("deletes the caller's unattached upload and its registry row", async () => {
    const file = await storeFile();
    await register(file);

    await expect(remove(file)).resolves.toBeNull();

    expect(await exists(file)).toBe(false);
    expect(await rows()).toHaveLength(0);
  });

  it("deletes the caller's own upload however old it is", async () => {
    const file = await storeFile();
    await register(file);
    vi.setSystemTime(NOW + 3 * UNREGISTERED_UPLOAD_WINDOW_MS);

    await remove(file);

    expect(await exists(file)).toBe(false);
  });

  it("keeps another user's upload", async () => {
    const file = await storeFile();
    await register(file, "someone_else");

    await expectKept(file);
    expect(await rows()).toHaveLength(1);
  });

  it("keeps an upload that is on a lot", async () => {
    const file = await storeFile();
    let lotId: Id<"lots"> | undefined;
    await insert(async (ctx) => {
      lotId = await ctx.db.insert("lots", lotRow([file]));
    });
    await register(file, ADMIN, { lotId });

    await expectKept(file);
  });

  it("keeps an upload that is on a support ticket", async () => {
    const file = await storeFile();
    let ticketId: Id<"supportTickets"> | undefined;
    await insert(async (ctx) => {
      ticketId = await ctx.db.insert("supportTickets", {
        userId: ADMIN,
        subject: "s",
        message: "m",
        status: "open",
        createdAt: 1,
        updatedAt: 1,
      });
    });
    await register(file, ADMIN, { ticketId });

    await expectKept(file);
  });

  it("keeps a banner a sale is using", async () => {
    const file = await storeFile();
    await register(file);
    await insert(async (ctx) => {
      await ctx.db.insert("auctions", auctionRow(file));
    });

    await expectKept(file);
  });

  it("keeps a registration document", async () => {
    const file = await storeFile();
    await insert(async (ctx) => {
      await ctx.db.insert("registrationDocuments", {
        userId: "u",
        kind: "id_front",
        storageId: file,
        fileName: "id",
        fileSize: 1,
        status: "pending",
        uploadedAt: 1,
      });
    });

    await expectKept(file);
  });

  it("keeps a file queued for plain deletion", async () => {
    const file = await storeFile();
    await insert(async (ctx) => {
      await ctx.db.insert("pendingPlainDeletes", {
        storageId: file,
        source: "kyc",
        createdAt: 1,
      });
    });

    await expectKept(file);
  });

  it("keeps a fresh unregistered file that is on a lot", async () => {
    const file = await storeFile();
    await insert(async (ctx) => {
      await ctx.db.insert("lots", lotRow([file]));
    });

    await expectKept(file);
  });

  it("keeps a fresh unregistered file a profile lists as a KYC document", async () => {
    const file = await storeFile();
    await insert(async (ctx) => {
      await ctx.db.insert("profiles", {
        userId: "u",
        role: "buyer",
        isVerified: false,
        kycDocuments: [file],
        createdAt: 1,
        updatedAt: 1,
      });
    });

    await expectKept(file);
  });

  it("keeps a registered unattached file that a lot uses", async () => {
    // Any signed-in user can claim a fresh unregistered file, such as an
    // imported lot photo, so a registry row does not show that nothing uses it.
    const file = await storeFile();
    await insert(async (ctx) => {
      await ctx.db.insert("lots", lotRow([file]));
    });
    await register(file);

    await expectKept(file);
  });

  it("keeps a registered unattached file that a profile lists", async () => {
    const file = await storeFile();
    await register(file);
    await insert(async (ctx) => {
      await ctx.db.insert("profiles", {
        userId: "u",
        role: "buyer",
        isVerified: false,
        kycDocuments: [file],
        createdAt: 1,
        updatedAt: 1,
      });
    });

    await expectKept(file);
  });

  it.each([
    [
      "an FAQ",
      (ctx: MutationCtx, url: string) =>
        ctx.db.insert("faqItems", {
          question: "q",
          answer: `See ${url}.`,
          order: 1,
          isPublished: true,
        }),
    ],
    [
      "a legal page",
      (ctx: MutationCtx, url: string) =>
        ctx.db.insert("legalPages", {
          slug: "terms",
          title: "t",
          body: `![scan](${url})`,
          isPublished: true,
          updatedAt: 1,
          updatedBy: ADMIN,
        }),
    ],
    [
      "a setting",
      (ctx: MutationCtx, url: string) =>
        ctx.db.insert("settings", { key: "logo", value: url, updatedAt: 1 }),
    ],
  ])("keeps a file whose URL is in %s", async (_name, write) => {
    const file = await storeFile();
    await register(file);
    await insert(async (ctx) => {
      await write(ctx, String(await ctx.storage.getUrl(file)));
    });

    await expectKept(file);
  });

  it("still cleans up an upload when lots and profiles exceed the cap", async () => {
    // Real Convex read limits apply to this instance.
    t = convexTest({ schema, modules, transactionLimits: true });
    await insert(async (ctx) => {
      await ctx.db.insert("profiles", {
        userId: ADMIN,
        role: "admin",
        isVerified: true,
        createdAt: 1,
        updatedAt: 1,
      });
    });
    const file = await storeFile();
    await register(file);
    // In batches, to stay inside one transaction's write limits.
    for (let batch = 0; batch < 3; batch++) {
      await insert(async (ctx) => {
        for (let i = 0; i < 400; i++) {
          await ctx.db.insert("lots", lotRow());
          await ctx.db.insert("profiles", {
            userId: `u${batch.toString()}_${i.toString()}`,
            role: "buyer",
            isVerified: false,
            createdAt: 1,
            updatedAt: 1,
          });
        }
      });
    }

    await remove(file);

    expect(await exists(file)).toBe(false);
  }, 60_000);

  it("keeps a registered file that one of too many lots uses", async () => {
    const file = await storeFile();
    await register(file);
    await insert(async (ctx) => {
      for (let i = 0; i <= DELETE_UPLOAD_SCAN_CAP; i++) {
        await ctx.db.insert("lots", lotRow());
      }
      // The newest rows are read first.
      await ctx.db.insert("lots", lotRow([file]));
    });

    await expectKept(file);
  });

  it("keeps an unregistered file when there are too many lots to check", async () => {
    const file = await storeFile();
    await insert(async (ctx) => {
      for (let i = 0; i <= DELETE_UPLOAD_SCAN_CAP; i++) {
        await ctx.db.insert("lots", lotRow());
      }
    });

    await expectKept(file);
  });

  it("keeps the registry row when deleting the file fails", async () => {
    const file = await storeFile();
    await register(file);

    // Caught inside the transaction, so a row deleted first would stay deleted.
    await t.withIdentity({ subject: ADMIN }).run(async (ctx) => {
      const storage = {
        ...ctx.storage,
        getUrl(id: Id<"_storage">) {
          return ctx.storage.getUrl(id);
        },
        delete() {
          return Promise.reject(new Error("storage down"));
        },
      };
      const failing: MutationCtx = { ...ctx, storage };
      await expect(
        deleteUploadHandler(failing, { storageId: file })
      ).rejects.toThrow("storage down");
    });

    expect(await rows()).toHaveLength(1);
    expect(await exists(file)).toBe(true);
  });

  it("deletes a fresh unregistered file that nothing uses", async () => {
    const file = await storeFile();
    vi.setSystemTime(NOW + UNREGISTERED_UPLOAD_WINDOW_MS - 1000);

    await remove(file);

    expect(await exists(file)).toBe(false);
  });

  it("keeps an old unregistered file", async () => {
    const file = await storeFile();
    vi.setSystemTime(NOW + UNREGISTERED_UPLOAD_WINDOW_MS + 1000);

    await expectKept(file);
  });

  it("keeps the file when there are too many sales to check them all", async () => {
    const file = await storeFile();
    await register(file);
    await insert(async (ctx) => {
      for (let i = 0; i <= DELETE_UPLOAD_SCAN_CAP; i++) {
        await ctx.db.insert("auctions", auctionRow());
      }
    });

    await expectKept(file);
  });

  it("warns and returns null for a missing file", async () => {
    const file = await storeFile();
    await t.run((ctx) => ctx.storage.delete(file));

    await expect(remove(file)).resolves.toBeNull();

    expect(console.warn).toHaveBeenCalledWith(
      expect.stringContaining("non-existent storage item")
    );
  });

  it("refuses a caller who is not an admin", async () => {
    const file = await storeFile();
    await register(file, "buyer_1");

    await expect(remove(file, "buyer_1")).rejects.toThrow("Not authorized");

    expect(await exists(file)).toBe(true);
  });
});
