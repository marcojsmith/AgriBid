import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import {
  STORAGE_SWEEP_BATCH_SIZE,
  STORAGE_SWEEP_MIN_AGE_MS,
  STORAGE_SWEEP_MIN_CANDIDATE_GAP_MS,
} from "./constants";
import schema from "./schema";
import {
  applySweepResults,
  describeCandidate,
  REFERENCE_TABLES,
  runOrphanSweep,
  SWEEP_EXCLUDED_TABLES,
} from "./storageCleanup";

const modules = import.meta.glob("./**/*.*s");
const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date("2026-03-20T00:00:00Z").getTime();

type Tester = ReturnType<typeof convexTest>;

let fileCount = 0;

const lotFields = (images: {
  additional?: string[];
  front?: string;
}): {
  title: string;
  make: string;
  model: string;
  year: number;
  operatingHours: number;
  location: string;
  reservePrice: number;
  startingPrice: number;
  currentPrice: number;
  minIncrement: number;
  sellerId: string;
  status: "draft";
  images: { additional?: string[]; front?: string };
} => ({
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
  status: "draft",
  images,
});

/**
 * Stores a file with the given age.
 *
 * @param t - convex-test instance.
 * @param ageMs - Age in ms before NOW.
 * @returns The new storage ID.
 */
async function storeFile(t: Tester, ageMs: number): Promise<Id<"_storage">> {
  vi.setSystemTime(NOW - ageMs);
  // Distinct content: convex-test builds a file's URL from its hash.
  fileCount++;
  const content = new Blob([`file-${fileCount.toString()}`]);
  const id = await t.run((ctx) => ctx.storage.store(content));
  vi.setSystemTime(NOW);
  return id;
}

/**
 * Runs a db write as if it happened two hours ago, i.e. before any sweep
 * started in the test, so rows are not treated as created mid-scan.
 *
 * @param t - convex-test instance.
 * @param fn - Writes to perform.
 */
async function inPast(
  t: Tester,
  fn: (ctx: MutationCtx) => Promise<void>
): Promise<void> {
  vi.setSystemTime(NOW - 2 * 60 * 60 * 1000);
  await t.run(fn);
  vi.setSystemTime(NOW);
}

const profileRow = (userId: string, kycDocuments?: Id<"_storage">[]) => ({
  userId,
  name: "n",
  role: "buyer" as const,
  isVerified: false,
  kycDocuments,
  createdAt: 1,
  updatedAt: 1,
});

const auctionRow = (bannerImage?: Id<"_storage">) => ({
  title: "a",
  startTime: 1,
  endTime: 2,
  status: "draft" as const,
  createdBy: "admin",
  createdAt: 1,
  updatedAt: 1,
  bannerImage,
});

const candidate = (storageId: Id<"_storage">) => ({
  storageId,
  urlKey: null,
});

async function exists(t: Tester, id: Id<"_storage">): Promise<boolean> {
  return await t.run(
    async (ctx) => (await ctx.db.system.get("_storage", id)) !== null
  );
}

describe("orphaned-upload sweep", () => {
  let t: Tester;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    t = convexTest(schema, modules);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  const sweep = () =>
    t.action(internal.storageCleanup.sweepOrphanedUploads, {
      referencePageSize: 2,
    });

  /**
   * Records candidates, then runs again after the minimum gap.
   *
   * @returns Both runs' results.
   */
  const sweepTwice = async () => {
    const first = await sweep();
    vi.setSystemTime(Date.now() + STORAGE_SWEEP_MIN_CANDIDATE_GAP_MS);
    const second = await sweep();
    return { first, second };
  };

  const candidateRows = () =>
    t.run((ctx) => ctx.db.query("storageSweepCandidates").collect());

  const urlOf = async (id: Id<"_storage">): Promise<string> =>
    String(await t.run((ctx) => ctx.storage.getUrl(id)));

  it("deletes true orphans in the window and keeps referenced, young and out-of-window files", async () => {
    // Store oldest first: convex-test keeps creation times monotonic.
    const ancient = await storeFile(t, 30 * DAY);
    const orphan = await storeFile(t, 3 * DAY);
    const referenced = await storeFile(t, 3 * DAY);
    const young = await storeFile(t, STORAGE_SWEEP_MIN_AGE_MS / 2);
    await inPast(t, async (ctx) => {
      await ctx.db.insert("lots", lotFields({ front: referenced }));
    });

    const { first, second } = await sweepTwice();

    expect(first).toEqual({ scanned: 2, deleted: 0 });
    expect(second.deleted).toBe(1);
    expect(await exists(t, orphan)).toBe(false);
    expect(await exists(t, referenced)).toBe(true);
    expect(await exists(t, young)).toBe(true);
    expect(await exists(t, ancient)).toBe(true);
  });

  it("keeps a file referenced only by a lot past the first page", async () => {
    const late = await storeFile(t, 3 * DAY);
    const conditionReport = await storeFile(t, 3 * DAY);
    const coldStartVideo = await storeFile(t, 3 * DAY);
    await inPast(t, async (ctx) => {
      for (let i = 0; i < 5; i++) {
        await ctx.db.insert("lots", lotFields({}));
      }
      await ctx.db.insert("lots", {
        ...lotFields({ additional: [late] }),
        conditionReportUrl: conditionReport,
        coldStartVideo,
      });
    });

    const { second } = await sweepTwice();

    expect(second.deleted).toBe(0);
    expect(await exists(t, late)).toBe(true);
    expect(await exists(t, conditionReport)).toBe(true);
    expect(await exists(t, coldStartVideo)).toBe(true);
  });

  it("keeps a KYC document referenced only by a profile past the first page", async () => {
    const kyc = await storeFile(t, 3 * DAY);
    await inPast(t, async (ctx) => {
      for (let i = 0; i < 5; i++) {
        await ctx.db.insert("profiles", profileRow(`u${i.toString()}`));
      }
      await ctx.db.insert("profiles", profileRow("last", [kyc]));
    });

    await sweepTwice();

    expect(await exists(t, kyc)).toBe(true);
  });

  it("keeps a banner referenced only by an auction past the first page", async () => {
    const banner = await storeFile(t, 3 * DAY);
    await inPast(t, async (ctx) => {
      for (let i = 0; i < 5; i++) await ctx.db.insert("auctions", auctionRow());
      await ctx.db.insert("auctions", auctionRow(banner));
    });

    await sweepTwice();

    expect(await exists(t, banner)).toBe(true);
  });

  it.each(["lots", "profiles", "auctions"] as const)(
    "works with the production page size when %s exceeds it",
    async (table) => {
      const late = await storeFile(t, 3 * DAY);
      await inPast(t, async (ctx) => {
        for (let i = 0; i < 501; i++) {
          if (table === "lots") await ctx.db.insert("lots", lotFields({}));
          else if (table === "profiles")
            await ctx.db.insert("profiles", profileRow(`u${i.toString()}`));
          else await ctx.db.insert("auctions", auctionRow());
        }
        // The referencing row is last, i.e. past the first 500-row page.
        if (table === "lots") {
          await ctx.db.insert("lots", lotFields({ front: late }));
        } else if (table === "profiles") {
          await ctx.db.insert("profiles", profileRow("last", [late]));
        } else {
          await ctx.db.insert("auctions", auctionRow(late));
        }
      });

      await t.action(internal.storageCleanup.sweepOrphanedUploads, {});

      expect(await candidateRows()).toEqual([]);
      expect(await exists(t, late)).toBe(true);
    }
  );

  it("deletes nothing when the scan cannot finish within the page limit", async () => {
    const orphan = await storeFile(t, 3 * DAY);
    await t.run(async (ctx) => {
      for (let i = 0; i < 6; i++) await ctx.db.insert("lots", lotFields({}));
    });

    await expect(
      t.action(internal.storageCleanup.sweepOrphanedUploads, {
        referencePageSize: 2,
        maxPagesPerTable: 2,
      })
    ).rejects.toThrow(/nothing deleted/);
    expect(await exists(t, orphan)).toBe(true);
  });

  it("deletes nothing when a page query fails partway through the scan", async () => {
    const runQuery = vi
      .fn()
      .mockResolvedValueOnce([{ storageId: "a", urlKey: "k" }])
      .mockResolvedValueOnce({ found: [], continueCursor: "c", isDone: false })
      .mockRejectedValueOnce(new Error("boom"));
    const runMutation = vi.fn();

    await expect(runOrphanSweep({ runQuery, runMutation })).rejects.toThrow(
      "boom"
    );
    expect(runMutation).not.toHaveBeenCalled();
  });

  it("reads no reference table when there is nothing to check", async () => {
    const runQuery = vi.fn().mockResolvedValueOnce([]);
    const runMutation = vi.fn();

    await runOrphanSweep({ runQuery, runMutation });

    expect(runQuery).toHaveBeenCalledTimes(1);
    expect(runMutation).not.toHaveBeenCalled();
  });

  it("aborts when a file's URL cannot be recognised in references", async () => {
    const storageId = "a" as Id<"_storage">;
    const storage = {
      getUrl: vi.fn().mockResolvedValue("https://files.example/a"),
    };

    await expect(describeCandidate({ storage }, storageId)).rejects.toThrow(
      /unknown storage URL/
    );
  });

  it("records a candidate on the first run and deletes it only after the gap", async () => {
    const orphan = await storeFile(t, 3 * DAY);

    expect((await sweep()).deleted).toBe(0);
    expect(await candidateRows()).toMatchObject([
      { storageId: orphan, firstSeenAt: NOW },
    ]);

    vi.setSystemTime(NOW + STORAGE_SWEEP_MIN_CANDIDATE_GAP_MS - 1);
    expect((await sweep()).deleted).toBe(0);
    expect(await exists(t, orphan)).toBe(true);

    vi.setSystemTime(NOW + STORAGE_SWEEP_MIN_CANDIDATE_GAP_MS);
    expect((await sweep()).deleted).toBe(1);
    expect(await exists(t, orphan)).toBe(false);
    expect(await candidateRows()).toEqual([]);
  });

  it("saves a file referenced between the two runs", async () => {
    const file = await storeFile(t, 3 * DAY);
    const profileId = await t.run((ctx) =>
      ctx.db.insert("profiles", profileRow("u"))
    );
    await sweep();

    // An existing row is edited, so no "new row" check can catch it.
    await t.run((ctx) =>
      ctx.db.patch("profiles", profileId, { kycDocuments: [file] })
    );
    vi.setSystemTime(NOW + DAY);

    expect((await sweep()).deleted).toBe(0);
    expect(await exists(t, file)).toBe(true);
    expect(await candidateRows()).toEqual([]);
  });

  it("still deletes a recorded candidate that has since left the lookback window", async () => {
    const orphan = await storeFile(t, 6 * DAY);
    await sweep();

    vi.setSystemTime(NOW + 30 * DAY);

    expect((await sweep()).deleted).toBe(1);
    expect(await exists(t, orphan)).toBe(false);
  });

  it("forgets a candidate whose file is already gone", async () => {
    const orphan = await storeFile(t, 3 * DAY);
    await sweep();
    await t.run((ctx) => ctx.storage.delete(orphan));

    await sweep();

    expect(await candidateRows()).toEqual([]);
  });

  it("keeps a registered upload that is not attached to anything yet", async () => {
    const unattached = await storeFile(t, 3 * DAY);
    await t.run((ctx) =>
      ctx.db.insert("uploads", {
        storageId: unattached,
        userId: "s",
        kind: "lot_photo",
        createdAt: NOW - 3 * DAY,
      })
    );

    await sweepTwice();
    vi.setSystemTime(NOW + 6 * DAY);
    await sweep();

    expect(await exists(t, unattached)).toBe(true);
  });

  it("deletes a file its lot no longer uses, along with its registry row", async () => {
    const replaced = await storeFile(t, 3 * DAY);
    await inPast(t, async (ctx) => {
      const lotId = await ctx.db.insert("lots", lotFields({}));
      await ctx.db.insert("uploads", {
        storageId: replaced,
        userId: "s",
        kind: "lot_photo",
        lotId,
        createdAt: NOW - 3 * DAY,
      });
    });

    await sweepTwice();

    expect(await exists(t, replaced)).toBe(false);
    expect(await t.run((ctx) => ctx.db.query("uploads").collect())).toEqual([]);
  });

  it("keeps help-ticket photos, reply attachments, registration documents and queued plain files", async () => {
    const photo = await storeFile(t, 3 * DAY);
    const attachment = await storeFile(t, 3 * DAY);
    const document = await storeFile(t, 3 * DAY);
    const queued = await storeFile(t, 3 * DAY);
    await inPast(t, async (ctx) => {
      const ticketId = await ctx.db.insert("supportTickets", {
        userId: "u",
        subject: "s",
        message: "m",
        status: "open",
        photo: { storageId: photo, contentType: "image/png" },
        createdAt: 1,
        updatedAt: 1,
      });
      await ctx.db.insert("supportTicketMessages", {
        ticketId,
        authorId: "u",
        authorRole: "customer",
        body: "b",
        attachment,
        createdAt: 1,
      });
      await ctx.db.insert("registrationDocuments", {
        userId: "u",
        kind: "id_front",
        storageId: document,
        fileName: "id",
        fileSize: 1,
        status: "pending",
        uploadedAt: 1,
      });
      await ctx.db.insert("pendingPlainDeletes", {
        storageId: queued,
        source: "kyc",
        createdAt: 1,
      });
    });

    const { second } = await sweepTwice();

    expect(second.deleted).toBe(0);
    for (const id of [photo, attachment, document, queued]) {
      expect(await exists(t, id)).toBe(true);
    }
  });

  it("keeps files referenced by URL rather than by id", async () => {
    const onLot = await storeFile(t, 3 * DAY);
    const inText = await storeFile(t, 3 * DAY);
    const inSetting = await storeFile(t, 3 * DAY);
    const lotUrl = await urlOf(onLot);
    const textUrl = await urlOf(inText);
    const settingUrl = await urlOf(inSetting);
    expect(new Set([lotUrl, textUrl, settingUrl]).size).toBe(3);
    await inPast(t, async (ctx) => {
      await ctx.db.insert("lots", lotFields({ additional: [lotUrl] }));
      await ctx.db.insert("legalPages", {
        slug: "terms",
        title: "t",
        body: `See ![scan](${textUrl}).`,
        isPublished: true,
        updatedAt: 1,
        updatedBy: "admin",
      });
      await ctx.db.insert("settings", {
        key: "logo",
        value: settingUrl,
        updatedAt: 1,
      });
    });

    const { second } = await sweepTwice();

    expect(second.deleted).toBe(0);
    for (const id of [onLot, inText, inSetting]) {
      expect(await exists(t, id)).toBe(true);
    }
  });

  it("records nothing and deletes nothing when a later run's scan fails", async () => {
    const orphan = await storeFile(t, 3 * DAY);
    await inPast(t, async (ctx) => {
      for (let i = 0; i < 6; i++) await ctx.db.insert("lots", lotFields({}));
    });
    await sweep();
    const before = await candidateRows();
    vi.setSystemTime(NOW + DAY);

    await expect(
      t.action(internal.storageCleanup.sweepOrphanedUploads, {
        referencePageSize: 2,
        maxPagesPerTable: 2,
      })
    ).rejects.toThrow(/nothing deleted/);

    expect(await exists(t, orphan)).toBe(true);
    expect(await candidateRows()).toEqual(before);
  });

  it("delete mutation never records a file outside the lookback window", async () => {
    const ancient = await storeFile(t, 30 * DAY);
    const young = await storeFile(t, STORAGE_SWEEP_MIN_AGE_MS / 2);

    const deleted = await t.mutation(
      internal.storageCleanup.applySweepResults,
      {
        orphans: [candidate(ancient), candidate(young)],
        referencedIds: [],
        scanStartedAt: NOW,
      }
    );

    expect(deleted).toBe(0);
    expect(await candidateRows()).toEqual([]);
  });

  /**
   * Puts files on the candidate list as if a run two days ago found them.
   *
   * @param ids - The files.
   * @returns Resolves once recorded.
   */
  const recordLongAgo = (ids: Id<"_storage">[]) =>
    t.run(async (ctx) => {
      for (const storageId of ids) {
        await ctx.db.insert("storageSweepCandidates", {
          storageId,
          firstSeenAt: NOW - 2 * DAY,
        });
      }
    });

  it.each(["lot", "upload", "document"] as const)(
    "delete mutation spares a candidate with a fresh %s reference",
    async (kind) => {
      const used = await storeFile(t, 3 * DAY);
      const other = await storeFile(t, 3 * DAY);
      await recordLongAgo([used, other]);
      // The lot row is new since the scan; the others are found by index.
      if (kind !== "lot") vi.setSystemTime(NOW - DAY);
      await t.run(async (ctx) => {
        if (kind === "lot") {
          await ctx.db.insert("lots", lotFields({ front: used }));
        } else if (kind === "upload") {
          await ctx.db.insert("uploads", {
            storageId: used,
            userId: "s",
            kind: "lot_photo",
            createdAt: NOW - DAY,
          });
        } else {
          await ctx.db.insert("registrationDocuments", {
            userId: "u",
            kind: "id_front",
            storageId: used,
            fileName: "id",
            fileSize: 1,
            status: "pending",
            uploadedAt: 1,
          });
        }
      });
      vi.setSystemTime(NOW);

      const deleted = await t.mutation(
        internal.storageCleanup.applySweepResults,
        {
          orphans: [candidate(used), candidate(other)],
          referencedIds: [],
          scanStartedAt: NOW - 1000,
        }
      );

      expect(deleted).toBe(1);
      expect(await exists(t, used)).toBe(true);
      expect(await exists(t, other)).toBe(false);
    }
  );

  it("delete mutation spares a candidate a new row points at by URL", async () => {
    const used = await storeFile(t, 3 * DAY);
    const url = await urlOf(used);
    await recordLongAgo([used]);
    await t.run((ctx) =>
      ctx.db.insert("faqItems", {
        question: "q",
        answer: `![photo](${url})`,
        order: 1,
        isPublished: true,
      })
    );

    const deleted = await t.mutation(
      internal.storageCleanup.applySweepResults,
      {
        orphans: [{ storageId: used, urlKey: url.split("/api/storage/")[1] }],
        referencedIds: [],
        scanStartedAt: NOW - 1000,
      }
    );

    expect(deleted).toBe(0);
    expect(await exists(t, used)).toBe(true);
  });

  it("keeps a candidate listed when deleting its file fails", async () => {
    const orphan = await storeFile(t, 3 * DAY);
    await recordLongAgo([orphan]);

    // A mutation's own storage cannot be spied on, so run the handler with one
    // whose delete fails.
    const { _handler } = applySweepResults as unknown as {
      _handler: (ctx: unknown, args: object) => Promise<number>;
    };
    const deleted = await t.run((ctx) =>
      _handler(
        {
          ...ctx,
          storage: {
            ...ctx.storage,
            delete: () => Promise.reject(new Error("boom")),
          },
        },
        {
          orphans: [candidate(orphan)],
          referencedIds: [],
          scanStartedAt: NOW,
        }
      )
    );

    expect(deleted).toBe(0);
    expect(await candidateRows()).toHaveLength(1);
  });

  it("delete mutation deletes nothing when there are too many fresh rows to re-check", async () => {
    const old = await storeFile(t, 3 * DAY);
    await recordLongAgo([old]);
    await t.run(async (ctx) => {
      for (let i = 0; i < 501; i++) await ctx.db.insert("lots", lotFields({}));
    });

    const deleted = await t.mutation(
      internal.storageCleanup.applySweepResults,
      {
        orphans: [candidate(old)],
        referencedIds: [],
        scanStartedAt: NOW - 1000,
      }
    );

    expect(deleted).toBe(0);
    expect(await exists(t, old)).toBe(true);
  });

  it("rejects invalid page options before doing any work", async () => {
    const runQuery = vi.fn();
    await expect(
      runOrphanSweep(
        { runQuery, runMutation: vi.fn() },
        { referencePageSize: 0 }
      )
    ).rejects.toThrow(/referencePageSize/);
    await expect(
      runOrphanSweep(
        { runQuery, runMutation: vi.fn() },
        { maxPagesPerTable: 1.5 }
      )
    ).rejects.toThrow(/maxPagesPerTable/);
    expect(runQuery).not.toHaveBeenCalled();
  });

  it("caps candidates per run at the batch size", async () => {
    const ids = await t.run(async (ctx) => {
      vi.setSystemTime(NOW - 3 * DAY);
      const out: Id<"_storage">[] = [];
      for (let i = 0; i < STORAGE_SWEEP_BATCH_SIZE + 5; i++) {
        out.push(await ctx.storage.store(new Blob([String(i)])));
      }
      vi.setSystemTime(NOW);
      return out;
    });
    expect(ids.length).toBeGreaterThan(STORAGE_SWEEP_BATCH_SIZE);

    const candidates = await t.query(
      internal.storageCleanup.listSweepCandidates,
      {}
    );
    expect(candidates).toHaveLength(STORAGE_SWEEP_BATCH_SIZE);
  });
});

/**
 * Field names and `_storage` ids anywhere inside a schema validator's JSON.
 *
 * @param node - Validator JSON.
 * @param names - Collects field names.
 * @returns True when the validator holds a `_storage` id.
 */
function inspect(node: unknown, names: Set<string>): boolean {
  if (Array.isArray(node)) {
    return node.map((child) => inspect(child, names)).includes(true);
  }
  if (node === null || typeof node !== "object") return false;
  const record = node as Record<string, unknown>;
  if (record.type === "id") return record.tableName === "_storage";
  if (record.type === "object") {
    const fields = record.value as Record<string, { fieldType: unknown }>;
    return Object.entries(fields)
      .map(([name, field]) => {
        names.add(name);
        return inspect(field.fieldType, names);
      })
      .includes(true);
  }
  return Object.values(record)
    .map((child) => inspect(child, names))
    .includes(true);
}

describe("sweep coverage guard", () => {
  const tables = (
    schema as unknown as {
      tables: Record<string, { validator: { json: unknown } }>;
    }
  ).tables;
  const covered = new Set<string>([
    ...REFERENCE_TABLES,
    ...Object.keys(SWEEP_EXCLUDED_TABLES),
  ]);
  const looksLikeFileField =
    /storage|image|photo|video|file|document|attachment|banner|logo|avatar|media|url/i;

  it("covers every table with a _storage id or a file-like field", () => {
    const uncovered = Object.entries(tables)
      .filter(([, table]) => {
        const names = new Set<string>();
        const hasId = inspect(table.validator.json, names);
        return hasId || [...names].some((n) => looksLikeFileField.test(n));
      })
      .map(([name]) => name)
      .filter((name) => !covered.has(name));

    // A new table that can point at a stored file must be added to
    // REFERENCE_TABLES, or to SWEEP_EXCLUDED_TABLES with the reason.
    expect(uncovered).toEqual([]);
  });

  it("finds no _storage id on a table excluded for another reason", () => {
    const holdsId = Object.entries(tables)
      .filter(([, table]) => inspect(table.validator.json, new Set()))
      .map(([name]) => name);

    // Proves the detection works before relying on what it does not find.
    expect(holdsId).toEqual(
      expect.arrayContaining(["lots", "profiles", "uploads"])
    );
    expect(
      holdsId.filter((name) => name in SWEEP_EXCLUDED_TABLES).sort()
    ).toEqual(["storageSweepCandidates", "uploads"]);
  });

  it("lists only tables that exist", () => {
    for (const name of covered) expect(Object.keys(tables)).toContain(name);
  });
});
