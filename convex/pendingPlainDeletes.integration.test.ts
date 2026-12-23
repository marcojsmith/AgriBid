/// <reference types="vite/client" />

import { convexTest } from "convex-test";
import type { FunctionReference } from "convex/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { deletePlainFileIfUnused } from "./migrations";
import schema from "./schema";
import type { SweepOptions } from "./storageCleanup";

const modules = import.meta.glob("./**/*.*s");
const NOW = new Date("2026-03-20T00:00:00Z").getTime();

const makeTest = () => convexTest(schema, modules);
type Tester = ReturnType<typeof makeTest>;
type CheckCtx = Parameters<typeof deletePlainFileIfUnused>[0];

let t: Tester;
let fileCount = 0;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  t = makeTest();
});

afterEach(() => {
  vi.useRealTimers();
});

/**
 * Stores a file, three hours before NOW: convex-test keeps creation times
 * monotonic, so a file stored "now" would make every later row look new.
 *
 * @returns The storage id.
 */
async function storeFile(): Promise<Id<"_storage">> {
  // Distinct content: convex-test builds a file's URL from its hash.
  fileCount++;
  const content = new Blob([`plain-${fileCount.toString()}`]);
  vi.setSystemTime(NOW - 3 * 60 * 60 * 1000);
  const id = await t.run((ctx) => ctx.storage.store(content));
  vi.setSystemTime(NOW);
  return id;
}

/**
 * Runs writes as if they happened before the check started, so the rows are
 * only visible to the table scan.
 *
 * @param fn - Writes to perform.
 */
async function inPast(fn: (ctx: MutationCtx) => Promise<void>): Promise<void> {
  vi.setSystemTime(NOW - 2 * 60 * 60 * 1000);
  await t.run(fn);
  vi.setSystemTime(NOW);
}

/**
 * An action context backed by the test instance.
 *
 * @param afterScan - Writes made after the scan, before the delete mutation.
 * @returns The context.
 */
function actionCtx(afterScan?: (ctx: MutationCtx) => Promise<void>): CheckCtx {
  const storage = {
    getUrl(id: Id<"_storage">) {
      return t.run((ctx) => ctx.storage.getUrl(id));
    },
  };
  return {
    runQuery: ((
      ref: FunctionReference<"query", "internal">,
      args: Record<string, unknown>
    ) => t.query(ref, args)) as CheckCtx["runQuery"],
    runMutation: (async (
      ref: FunctionReference<"mutation", "internal">,
      args: Record<string, unknown>
    ) => {
      if (afterScan) await t.run(afterScan);
      return await t.mutation(ref, args);
    }) as CheckCtx["runMutation"],
    storage,
  };
}

const check = (storageId: Id<"_storage">, options?: SweepOptions) =>
  deletePlainFileIfUnused(actionCtx(), storageId, options);

const exists = (id: Id<"_storage">) =>
  t.run(async (ctx) => (await ctx.db.system.get("_storage", id)) !== null);

const urlOf = async (id: Id<"_storage">): Promise<string> =>
  String(await t.run((ctx) => ctx.storage.getUrl(id)));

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

const profileRow = (kycDocuments: Id<"_storage">[]) => ({
  userId: "u",
  role: "buyer" as const,
  isVerified: false,
  kycDocuments,
  createdAt: 1,
  updatedAt: 1,
});

const ticketRow = (photo?: Id<"_storage">) => ({
  userId: "u",
  subject: "s",
  message: "m",
  status: "open" as const,
  photo: photo && { storageId: photo, contentType: "image/png" as const },
  createdAt: 1,
  updatedAt: 1,
});

// One case per way a row can point at a file.
const references: [
  string,
  (ctx: MutationCtx, file: Id<"_storage">, url: string) => Promise<unknown>,
][] = [
  ["a lot photo by id", (ctx, file) => ctx.db.insert("lots", lotRow([file]))],
  [
    "a lot photo by URL",
    (ctx, _file, url) => ctx.db.insert("lots", lotRow([url])),
  ],
  [
    "a condition report",
    (ctx, file) =>
      ctx.db.insert("lots", { ...lotRow(), conditionReportUrl: file }),
  ],
  [
    "a cold start video",
    (ctx, file) => ctx.db.insert("lots", { ...lotRow(), coldStartVideo: file }),
  ],
  [
    "a profile's KYC list",
    (ctx, file) => ctx.db.insert("profiles", profileRow([file])),
  ],
  [
    "a registration document",
    (ctx, file) =>
      ctx.db.insert("registrationDocuments", {
        userId: "u",
        kind: "id_front",
        storageId: file,
        fileName: "id",
        fileSize: 1,
        status: "pending",
        uploadedAt: 1,
      }),
  ],
  [
    "a sale banner",
    (ctx, file) =>
      ctx.db.insert("auctions", {
        title: "a",
        startTime: 1,
        endTime: 2,
        status: "draft",
        createdBy: "admin",
        createdAt: 1,
        updatedAt: 1,
        bannerImage: file,
      }),
  ],
  [
    "a support ticket photo",
    (ctx, file) => ctx.db.insert("supportTickets", ticketRow(file)),
  ],
  [
    "a ticket message attachment",
    async (ctx, file) => {
      const ticketId = await ctx.db.insert("supportTickets", ticketRow());
      await ctx.db.insert("supportTicketMessages", {
        ticketId,
        authorId: "u",
        authorRole: "customer",
        body: "b",
        attachment: file,
        createdAt: 1,
      });
    },
  ],
  [
    "an upload registry row",
    (ctx, file) =>
      ctx.db.insert("uploads", {
        storageId: file,
        userId: "u",
        kind: "lot_photo",
        createdAt: 1,
      }),
  ],
];

describe("deletePlainFileIfUnused", () => {
  it.each(references)("keeps a file used as %s", async (_name, insert) => {
    const file = await storeFile();
    const url = await urlOf(file);
    await inPast(async (ctx) => {
      await insert(ctx, file, url);
    });

    await expect(check(file)).resolves.toBe("referenced");
    expect(await exists(file)).toBe(true);
  });

  it("deletes a file nothing uses, though it is still queued", async () => {
    const file = await storeFile();
    await inPast(async (ctx) => {
      await ctx.db.insert("pendingPlainDeletes", {
        storageId: file,
        source: "kyc",
        createdAt: 1,
      });
      await ctx.db.insert("lots", lotRow(["another"]));
    });

    await expect(check(file)).resolves.toBe("deleted");
    expect(await exists(file)).toBe(false);
  });

  it("finds a reference past the first page", async () => {
    const file = await storeFile();
    await inPast(async (ctx) => {
      for (let i = 0; i < 4; i++) await ctx.db.insert("lots", lotRow());
      await ctx.db.insert("lots", lotRow([file]));
    });

    await expect(check(file, { referencePageSize: 2 })).resolves.toBe(
      "referenced"
    );
  });

  it("gives unknown when a table needs more pages than the cap", async () => {
    const file = await storeFile();
    await inPast(async (ctx) => {
      await ctx.db.insert("lots", lotRow());
      await ctx.db.insert("lots", lotRow());
    });

    await expect(
      check(file, { referencePageSize: 1, maxPagesPerTable: 1 })
    ).resolves.toBe("unknown");
    expect(await exists(file)).toBe(true);
  });

  it("reports a missing file", async () => {
    const file = await storeFile();
    await t.run((ctx) => ctx.storage.delete(file));

    await expect(check(file)).resolves.toBe("missing");
  });

  it.each(references)(
    "keeps a file saved as %s after the scan",
    async (_name, insert) => {
      const file = await storeFile();
      const url = await urlOf(file);
      const ctx = actionCtx(async (mutationCtx) => {
        await insert(mutationCtx, file, url);
      });

      await expect(deletePlainFileIfUnused(ctx, file)).resolves.toBe(
        "referenced"
      );
      expect(await exists(file)).toBe(true);
    }
  );

  it("gives unknown when there are too many new rows to re-check", async () => {
    const file = await storeFile();
    const ctx = actionCtx(async (mutationCtx) => {
      for (let i = 0; i < 501; i++) {
        await mutationCtx.db.insert("lots", lotRow());
      }
    });

    await expect(deletePlainFileIfUnused(ctx, file)).resolves.toBe("unknown");
    expect(await exists(file)).toBe(true);
  });
});

describe("the queue check in the migration", () => {
  it("drops the entry of a file used as a ticket photo and keeps the file", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const file = await storeFile();
    await inPast(async (ctx) => {
      await ctx.db.insert("supportTickets", ticketRow(file));
      await ctx.db.insert("pendingPlainDeletes", {
        storageId: file,
        source: "kyc",
        createdAt: 1,
      });
    });

    await t.action(internal.migrations.encryptLegacyKycDocuments, {});
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    expect(await exists(file)).toBe(true);
    expect(
      await t.run((ctx) => ctx.db.query("pendingPlainDeletes").collect())
    ).toHaveLength(0);
    vi.restoreAllMocks();
  });
});
