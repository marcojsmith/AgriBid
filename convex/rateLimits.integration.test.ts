/// <reference types="vite/client" />

/**
 * Per-user limits on public writes: refused past the limit, open again when
 * the window ends, one user's use never counts against another, admins are
 * not limited, and a dealer listing 60 lots in one sitting is never refused.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";
import { ConvexError } from "convex/values";

import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { RATE_LIMITED_CODE } from "./constants";
import { encryptPII } from "./lib/encryption";
import { REQUIRED_PHOTO_ANGLES } from "./lib/lotSpecs";
import { RATE_LIMITS, type RateLimitAction } from "./lib/rateLimit";
import schema from "./schema";
import { markUploadsChecked } from "./testUploads.helpers";

const modules = import.meta.glob("./**/*.*s");

const ADMIN = "user_admin";
const SELLER = "user_seller";
const OTHER = "user_other";
const NOW = Date.UTC(2026, 11, 22, 8, 0);

const makeContext = () => convexTest(schema, modules);
type Ctx = ReturnType<typeof makeContext>;

const as = (t: Ctx, subject: string) => t.withIdentity({ subject });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
});

afterEach(() => {
  vi.useRealTimers();
});

const tick = (ms: number): void => {
  vi.setSystemTime(Date.now() + ms);
};

/**
 * Seeds an admin, two ready sellers, a category and one open lot.
 *
 * @param t - Test context
 * @returns The category and the open lot
 */
async function seed(
  t: Ctx
): Promise<{ categoryId: Id<"equipmentCategories">; lotId: Id<"lots"> }> {
  const address = await encryptPII("Plot 7, Bon Accord, Pretoria");
  return await t.run(async (ctx) => {
    const now = Date.now();
    for (const [userId, role] of [
      [ADMIN, "admin"],
      [SELLER, "seller"],
      [OTHER, "seller"],
    ] as const) {
      await ctx.db.insert("profiles", {
        userId,
        role,
        isVerified: true,
        companyName: `${userId} Landbou`,
        sellerType: "farming_business",
        vatRegistered: true,
        collectionAddress: address,
        createdAt: now,
        updatedAt: now,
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
    const categoryId = await ctx.db.insert("equipmentCategories", {
      name: "Tractors",
      isActive: true,
    });
    const lotId = await ctx.db.insert("lots", {
      title: "Open lot",
      make: "John Deere",
      model: "8R",
      year: 2020,
      operatingHours: 100,
      location: "Malmesbury",
      reservePrice: 50,
      startingPrice: 100,
      currentPrice: 100,
      minIncrement: 10,
      sellerId: "user_third",
      status: "assigned",
      images: [],
    });
    return { categoryId, lotId };
  });
}

/**
 * Fills a user's window for an action, as `max` earlier calls would have.
 *
 * @param t - Test context
 * @param userId - The user
 * @param action - The limited action
 * @param count - Calls already made (default: the whole limit)
 */
async function fill(
  t: Ctx,
  userId: string,
  action: RateLimitAction,
  count: number = RATE_LIMITS[action].max
): Promise<void> {
  await t.run(async (ctx) => {
    await ctx.db.insert("rateLimits", {
      userId,
      action,
      windowStart: Date.now(),
      count,
    });
  });
}

/**
 * The data of the ConvexError a call was refused with.
 *
 * @param call - The refused call
 * @returns The error data
 */
async function refusal(call: Promise<unknown>): Promise<unknown> {
  try {
    await call;
  } catch (error) {
    if (!(error instanceof ConvexError)) throw error;
    const data: unknown = error.data;
    return typeof data === "string" ? (JSON.parse(data) as unknown) : data;
  }
  throw new Error("Expected the call to be refused");
}

const limited = expect.objectContaining({ code: RATE_LIMITED_CODE });

const generate = (t: Ctx, userId: string) =>
  as(t, userId).mutation(api.auctions.mutations.create.generateUploadUrl, {});

const toggle = (t: Ctx, userId: string, lotId: Id<"lots">) =>
  as(t, userId).mutation(api.watchlist.toggleWatchlist, { lotId });

describe("limit hit, reset and isolation", () => {
  it("allows exactly the limit, then refuses with a retry time", async () => {
    const t = makeContext();
    const { lotId } = await seed(t);
    const { max, windowMs } = RATE_LIMITS.watch_toggle;

    for (let i = 0; i < max; i += 1) await toggle(t, SELLER, lotId);
    tick(15_000);

    expect(await refusal(toggle(t, SELLER, lotId))).toEqual({
      code: RATE_LIMITED_CODE,
      message: expect.stringContaining("Try again in 45 seconds"),
      retryAfterMs: windowMs - 15_000,
    });
  });

  it("does not count refused calls, and opens again in the next window", async () => {
    const t = makeContext();
    await seed(t);
    await fill(t, SELLER, "upload_url");

    await expect(generate(t, SELLER)).rejects.toThrow(RATE_LIMITED_CODE);
    await expect(generate(t, SELLER)).rejects.toThrow(RATE_LIMITED_CODE);
    tick(RATE_LIMITS.upload_url.windowMs);

    await expect(generate(t, SELLER)).resolves.toEqual(expect.any(String));
    const rows = await t.run((ctx) => ctx.db.query("rateLimits").collect());
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ count: 1, windowStart: Date.now() });
  });

  it("keeps each user's and each action's count apart", async () => {
    const t = makeContext();
    const { lotId } = await seed(t);
    await fill(t, SELLER, "upload_url");

    await expect(generate(t, SELLER)).rejects.toThrow(RATE_LIMITED_CODE);
    await expect(generate(t, OTHER)).resolves.toEqual(expect.any(String));
    await expect(toggle(t, SELLER, lotId)).resolves.toBe(true);
  });

  it("does not limit admins", async () => {
    const t = makeContext();
    await seed(t);
    await fill(t, ADMIN, "upload_url");

    await expect(generate(t, ADMIN)).resolves.toEqual(expect.any(String));
  });

  it("leaves the sign-in error to the mutation", async () => {
    const t = makeContext();
    await seed(t);

    await expect(
      t.mutation(api.auctions.mutations.create.generateUploadUrl, {})
    ).rejects.toThrow("Not authenticated");
  });
});

describe("every gap is limited", () => {
  const cases: {
    name: string;
    action: RateLimitAction;
    call: (t: Ctx, lotId: Id<"lots">) => Promise<unknown>;
  }[] = [
    {
      name: "registerUpload",
      action: "upload_register",
      call: async (t) => {
        const storageId = await t.run((ctx) =>
          ctx.storage.store(new Blob(["x"]))
        );
        return await as(t, SELLER).mutation(api.uploads.registerUpload, {
          storageId,
          kind: "lot_photo",
        });
      },
    },
    {
      name: "saveDraft",
      action: "lot_edit",
      call: (t) =>
        as(t, SELLER).mutation(api.auctions.mutations.create.saveDraft, {
          make: "Case",
        }),
    },
    {
      name: "updateLot",
      action: "lot_edit",
      call: (t, lotId) =>
        as(t, SELLER).mutation(api.auctions.mutations.update.updateLot, {
          lotId,
          updates: { make: "Case" },
        }),
    },
    {
      name: "uploadConditionReport",
      action: "lot_edit",
      call: async (t, lotId) => {
        const storageId = await t.run(async (ctx) => {
          const id = await ctx.storage.store(new Blob(["x"]));
          await markUploadsChecked(ctx, SELLER, [id], "condition_report");
          return id;
        });
        return await as(t, SELLER).mutation(
          api.auctions.mutations.update.uploadConditionReport,
          { lotId, storageId }
        );
      },
    },
    {
      name: "deleteConditionReport",
      action: "lot_edit",
      call: (t, lotId) =>
        as(t, SELLER).mutation(
          api.auctions.mutations.delete.deleteConditionReport,
          { lotId }
        ),
    },
    {
      name: "deleteDraft",
      action: "draft_delete",
      call: (t, lotId) =>
        as(t, SELLER).mutation(api.auctions.mutations.delete.deleteDraft, {
          lotId,
        }),
    },
    {
      name: "submitLotForReview",
      action: "lot_submit",
      call: (t, lotId) =>
        as(t, SELLER).mutation(
          api.lots.mutations.lifecycle.submitLotForReview,
          { lotId }
        ),
    },
    {
      name: "withdrawLot",
      action: "lot_withdraw",
      call: (t, lotId) =>
        as(t, SELLER).mutation(api.lots.mutations.lifecycle.withdrawLot, {
          lotId,
        }),
    },
    {
      name: "flagLot",
      action: "lot_flag",
      call: (t, lotId) =>
        as(t, SELLER).mutation(api.auctions.mutations.publish.flagLot, {
          lotId,
          reason: "other",
        }),
    },
    {
      name: "updateMyProfile",
      action: "profile_edit",
      call: (t) =>
        as(t, SELLER).mutation(api.users.updateMyProfile, {
          companyName: "New name",
        }),
    },
    {
      name: "updateMyCollectionAddress",
      action: "profile_edit",
      call: (t) =>
        as(t, SELLER).mutation(api.lotPayments.updateMyCollectionAddress, {
          address: "1 Kerk Street",
        }),
    },
    {
      name: "saveMyDetails",
      action: "profile_edit",
      call: (t) =>
        as(t, SELLER).mutation(api.registration.saveMyDetails, {
          idType: "sa_id",
          fullName: "Thandi Naidoo",
          phoneNumber: "+27825550147",
          streetAddress: "1 Kerk Street",
          town: "Malmesbury",
          postalCode: "7300",
        }),
    },
    {
      name: "submitMyDocuments",
      action: "registration_submit",
      call: (t) =>
        as(t, SELLER).mutation(api.registration.submitMyDocuments, {}),
    },
    {
      name: "requestDepositRefund",
      action: "deposit_refund",
      call: (t) =>
        as(t, SELLER).mutation(api.registration.requestDepositRefund, {}),
    },
    {
      name: "attachEncryptedDocument (document upload)",
      action: "document_upload",
      call: async (t) => {
        const storageId = await t.run((ctx) =>
          ctx.storage.store(new Blob(["x"]))
        );
        return await as(t, SELLER).mutation(
          internal.documents.attachEncryptedDocument,
          {
            userId: SELLER,
            kind: "id_front",
            storageId,
            fileName: "id.jpg",
            fileSize: 1,
            contentType: "image/jpeg",
          }
        );
      },
    },
  ];

  it.each(cases)("$name", async ({ action, call }) => {
    const t = makeContext();
    const { lotId } = await seed(t);
    await fill(t, SELLER, action);

    expect(await refusal(call(t, lotId))).toEqual(limited);
  });
});

describe("steps that notify admins", () => {
  it("counts a lot sent straight from createLot, but not a new draft", async () => {
    const t = makeContext();
    const { categoryId } = await seed(t);
    await fill(t, SELLER, "lot_submit");
    const lot = {
      categoryId,
      title: "Lot",
      make: "Case",
      model: "JX",
      year: 2012,
      operatingHours: 1,
      location: "Malmesbury",
      description: "",
      startingPrice: 100,
      reservePrice: 0,
      images: {},
      conditionChecklist: {
        engine: true,
        hydraulics: true,
        tires: true,
        serviceHistory: true,
      },
    };
    const create = (isDraft: boolean) =>
      as(t, SELLER).mutation(api.auctions.mutations.create.createLot, {
        ...lot,
        isDraft,
      });

    expect(await refusal(create(false))).toEqual(limited);
    await expect(create(true)).resolves.toEqual(expect.any(String));
  });

  it("limits new About texts for review, not other profile changes", async () => {
    const t = makeContext();
    await seed(t);
    await fill(t, SELLER, "bio_review");
    const update = (args: { bio?: string; location?: string }) =>
      as(t, SELLER).mutation(api.users.updateMyProfile, args);

    expect(await refusal(update({ bio: "A new text" }))).toEqual(limited);
    await expect(update({ location: "Paarl" })).resolves.toBeNull();
  });
});

describe("document upload over HTTP", () => {
  it("answers 429 before reading the file, and keeps none", async () => {
    process.env.ENCRYPTION_KEY ??= "0".repeat(64);
    const t = makeContext();
    await seed(t);
    await t.run(async (ctx) => {
      const profile = await ctx.db
        .query("profiles")
        .withIndex("by_userId", (q) => q.eq("userId", SELLER))
        .unique();
      if (profile) {
        await ctx.db.patch("profiles", profile._id, { idType: "sa_id" });
      }
    });
    await fill(t, SELLER, "document_upload");

    const response = await as(t, SELLER).fetch(
      "/documents/upload?kind=id_front",
      {
        method: "POST",
        headers: { "X-File-Name": "id.jpg" },
        // Not a document: a 415 would mean the file was read first.
        body: new Uint8Array([0, 0, 0, 0]),
      }
    );

    expect(response.status).toBe(429);
    expect(await response.json()).toEqual({
      error: expect.stringContaining("Too many uploads"),
    });
    const files = await t.run((ctx) =>
      ctx.db.system.query("_storage").collect()
    );
    expect(files).toHaveLength(0);
  });
});

describe("real use is never refused", () => {
  it("lets a dealer list 60 lots in one sitting", async () => {
    const t = makeContext();
    const { categoryId } = await seed(t);
    const seller = as(t, SELLER);

    for (let lot = 0; lot < 60; lot += 1) {
      const pairs = await t.run(async (ctx) => {
        const out: [Id<"_storage">, string][] = [];
        for (const angle of REQUIRED_PHOTO_ANGLES) {
          out.push([
            await ctx.storage.store(new Blob([`${String(lot)}-${angle}`])),
            angle,
          ]);
        }
        await markUploadsChecked(
          ctx,
          SELLER,
          out.map(([id]) => id)
        );
        return out;
      });
      const [front, rear, left, right, cab, hours, engine, tyres] = pairs.map(
        ([id]) => id
      );

      const lotId = await seller.mutation(
        api.auctions.mutations.create.saveDraft,
        { categoryId, make: "New Holland", model: "T6070" }
      );
      // 20 photos a lot, retakes included.
      for (let photo = 0; photo < 20; photo += 1) await generate(t, SELLER);
      for (const [storageId] of pairs) {
        await seller.mutation(api.uploads.registerUpload, {
          storageId,
          kind: "lot_photo",
        });
      }
      // The wizard autosaves as the seller types: 40 saves over two minutes.
      for (let save = 0; save < 40; save += 1) {
        tick(3_000);
        await seller.mutation(api.auctions.mutations.create.saveDraft, {
          lotId,
          description: `Draft ${String(save)}`,
        });
      }
      await seller.mutation(api.auctions.mutations.create.saveDraft, {
        lotId,
        year: 2016,
        operatingHours: 4850,
        startingPrice: 400_000,
        reservePrice: 450_000,
        images: {
          front,
          rear,
          cabin: cab,
          engine,
          additional: [left, right, hours, tyres],
        },
        imageAngles: Object.fromEntries(pairs) as Record<
          string,
          (typeof REQUIRED_PHOTO_ANGLES)[number]
        >,
        collectionAddress: {
          line: "14 Kerk Street",
          town: "Malmesbury",
          postalCode: "7300",
          province: "western_cape",
        },
      });
      await seller.mutation(api.lots.mutations.lifecycle.submitLotForReview, {
        lotId,
      });
    }

    const sent = await t.run((ctx) =>
      ctx.db
        .query("lots")
        .withIndex("by_seller_status", (q) =>
          q.eq("sellerId", SELLER).eq("status", "pending_review")
        )
        .collect()
    );
    expect(sent).toHaveLength(60);
  }, 60_000);

  it("lets a bidder watch 100 lots in a minute", async () => {
    const t = makeContext();
    const { lotId } = await seed(t);

    for (let i = 0; i < 100; i += 1) await toggle(t, SELLER, lotId);

    await expect(toggle(t, SELLER, lotId)).resolves.toBe(true);
  });
});
