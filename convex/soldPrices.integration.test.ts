/// <reference types="vite/client" />
import { describe, expect, it } from "vitest";
import { convexTest } from "convex-test";

import { api } from "./_generated/api";
import { BROWSE_MAX_ROWS_READ } from "./constants";
import schema from "./schema";
import { SOLD_PRICE_PAGE_MAX } from "./soldPrices";
import type { Doc, Id } from "./_generated/dataModel";

const modules = import.meta.glob("./**/*.*s");

const PAGE = { numItems: 10, cursor: null };
const DEERE = { make: "John Deere", paginationOpts: PAGE };
const SIGN_IN = "SIGN_IN_REQUIRED";

/**
 * Builds a backend with an admin and a plain user.
 *
 * @returns The test context
 */
async function setup() {
  const t = convexTest(schema, modules);
  await t.run(async (ctx) => {
    for (const [userId, role] of [
      ["admin_1", "admin"],
      ["user_1", "buyer"],
    ] as const) {
      await ctx.db.insert("profiles", {
        userId,
        role,
        isVerified: true,
        createdAt: 1,
        updatedAt: 1,
      });
    }
  });
  return t;
}

type TestContext = Awaited<ReturnType<typeof setup>>;

/**
 * Inserts a sold John Deere lot.
 *
 * @param t - Test context
 * @param o - Field overrides
 * @returns The lot id
 */
async function makeLot(
  t: TestContext,
  o: Partial<Doc<"lots">> = {}
): Promise<Id<"lots">> {
  return await t.run((ctx) =>
    ctx.db.insert("lots", {
      title: "John Deere 6120",
      make: "John Deere",
      model: "6120",
      year: 2019,
      operatingHours: 10,
      location: "Malmesbury",
      reservePrice: 777_001,
      startingPrice: 1,
      currentPrice: 250_000,
      minIncrement: 1,
      sellerId: "seller_secret",
      winnerId: "buyer_secret",
      status: "sold",
      settledAt: 1_000,
      images: {},
      ...o,
    })
  );
}

/**
 * Inserts more lots than a list of choices may read, all alike.
 *
 * @param t - Test context
 * @param o - Fields that set them apart
 */
async function makeManyLots(t: TestContext, o: Partial<Doc<"lots">>) {
  await t.run(async (ctx) => {
    for (let i = 0; i <= BROWSE_MAX_ROWS_READ; i++) {
      await ctx.db.insert("lots", {
        title: "Tractor",
        make: "John Deere",
        model: "A",
        year: 0,
        operatingHours: 0,
        location: "",
        reservePrice: 0,
        startingPrice: 1,
        currentPrice: 1,
        minIncrement: 1,
        sellerId: "seller",
        status: "sold",
        images: {},
        ...o,
      });
    }
  });
}

/**
 * Inserts a sale.
 *
 * @param t - Test context
 * @param status - Sale status
 * @returns The sale id
 */
async function makeSale(
  t: TestContext,
  status: Doc<"auctions">["status"]
): Promise<Id<"auctions">> {
  return await t.run((ctx) =>
    ctx.db.insert("auctions", {
      title: "Sale",
      startTime: 1,
      endTime: 2,
      status,
      createdBy: "admin_1",
      createdAt: 1,
      updatedAt: 1,
    })
  );
}

/**
 * Makes sold prices public.
 *
 * @param t - Test context
 */
async function openToEveryone(t: TestContext) {
  await t
    .withIdentity({ subject: "admin_1" })
    .mutation(api.admin.platformSettings.updateSoldPriceVisibility, {
      visibility: "everyone",
    });
}

describe("sold price visibility", () => {
  it("is signed-in only until an admin changes it", async () => {
    const t = await setup();
    await makeLot(t);

    expect(await t.query(api.soldPrices.getSoldPriceAccess, {})).toEqual({
      visibility: "signed_in",
      canView: false,
    });
    await expect(t.query(api.soldPrices.getSoldPrices, DEERE)).rejects.toThrow(
      SIGN_IN
    );
    await expect(t.query(api.soldPrices.getSoldMakes, {})).rejects.toThrow(
      SIGN_IN
    );
    await expect(
      t.query(api.soldPrices.getSoldModels, { make: "John Deere" })
    ).rejects.toThrow(SIGN_IN);
  });

  it("lets signed-in users read while signed-in only", async () => {
    const t = await setup();
    const lotId = await makeLot(t);
    const user = t.withIdentity({ subject: "user_1" });

    const access = await user.query(api.soldPrices.getSoldPriceAccess, {});
    const result = await user.query(api.soldPrices.getSoldPrices, DEERE);

    expect(access).toEqual({ visibility: "signed_in", canView: true });
    expect(result.page.map((row) => row.lotId)).toEqual([lotId]);
    expect(await user.query(api.soldPrices.getSoldMakes, {})).toEqual({
      makes: ["John Deere"],
      partial: false,
    });
  });

  it.each(["guest", "user"])("lets a %s read when public", async (who) => {
    const t = await setup();
    const lotId = await makeLot(t);
    await openToEveryone(t);
    const caller = who === "guest" ? t : t.withIdentity({ subject: "user_1" });

    const result = await caller.query(api.soldPrices.getSoldPrices, DEERE);

    expect(result.page.map((row) => row.lotId)).toEqual([lotId]);
    expect(await caller.query(api.soldPrices.getSoldPriceAccess, {})).toEqual({
      visibility: "everyone",
      canView: true,
    });
  });

  it("tells an empty result apart from a refused one", async () => {
    const t = await setup();
    await openToEveryone(t);

    const result = await t.query(api.soldPrices.getSoldPrices, DEERE);

    expect(result.page).toEqual([]);
    expect(result.isDone).toBe(true);
  });

  it("is only set by an admin, and the change is audited", async () => {
    const t = await setup();
    const args = { visibility: "everyone" as const };
    const update = api.admin.platformSettings.updateSoldPriceVisibility;

    await expect(t.mutation(update, args)).rejects.toThrow();
    await expect(
      t.withIdentity({ subject: "user_1" }).mutation(update, args)
    ).rejects.toThrow();
    expect(
      (await t.query(api.soldPrices.getSoldPriceAccess, {})).visibility
    ).toBe("signed_in");

    await openToEveryone(t);
    const admin = t.withIdentity({ subject: "admin_1" });
    await admin.mutation(update, { visibility: "signed_in" });

    const logs = await t.run((ctx) => ctx.db.query("auditLogs").collect());
    expect(logs.map((log) => log.details)).toEqual([
      "Updated sold_price_visibility=everyone",
      "Updated sold_price_visibility=signed_in",
    ]);
    await expect(t.query(api.soldPrices.getSoldPrices, DEERE)).rejects.toThrow(
      SIGN_IN
    );
  });
});

describe("sold price rows", () => {
  it("carry only what the history list shows", async () => {
    const t = await setup();
    const lotId = await makeLot(t, {
      images: { front: "https://img.example/front.jpg" },
      serialNumber: "SERIAL_SECRET",
    });
    await openToEveryone(t);

    const { page } = await t.query(api.soldPrices.getSoldPrices, DEERE);

    expect(page).toEqual([
      {
        lotId,
        title: "John Deere 6120",
        make: "John Deere",
        model: "6120",
        year: 2019,
        soldPrice: 250_000,
        soldAt: 1_000,
        image: "https://img.example/front.jpg",
      },
    ]);
    expect(JSON.stringify(page)).not.toMatch(/secret|777001/i);
  });

  it("report an unknown year, date and photo as null", async () => {
    const t = await setup();
    await makeLot(t, { year: 0, settledAt: undefined });
    await openToEveryone(t);

    const { page } = await t.query(api.soldPrices.getSoldPrices, DEERE);

    expect(page[0]).toMatchObject({ year: null, soldAt: null, image: null });
  });

  it("leave out every lot that is not sold and public", async () => {
    const t = await setup();
    const draftSale = await makeSale(t, "draft");
    const published = await makeSale(t, "published");
    const shown = await makeLot(t, { auctionId: published });
    const restored = await makeLot(t, { hiddenByFlags: false, settledAt: 900 });
    const excluded: Partial<Doc<"lots">>[] = [
      { auctionId: draftSale },
      { hiddenByFlags: true },
      { status: "draft" },
      { status: "pending_review" },
      { status: "approved" },
      { status: "assigned", auctionId: published },
      { status: "under_consideration", auctionId: published },
      { status: "unsold" },
      { status: "rejected" },
      { make: "" },
      { model: "" },
    ];
    for (const [i, o] of excluded.entries()) {
      // A model or make of its own, so a leak would show in the lists too.
      await makeLot(t, { model: `X${String(i)}`, ...o });
    }
    await openToEveryone(t);

    const { page } = await t.query(api.soldPrices.getSoldPrices, DEERE);

    expect(page.map((row) => row.lotId)).toEqual([shown, restored]);
  });

  it("filter by make and model, newest sale first", async () => {
    const t = await setup();
    const older = await makeLot(t, { settledAt: 10 });
    const newer = await makeLot(t, { settledAt: 20 });
    const other = await makeLot(t, { model: "7R", settledAt: 30 });
    await makeLot(t, { make: "Case IH", settledAt: 40 });
    await openToEveryone(t);

    const byMake = await t.query(api.soldPrices.getSoldPrices, DEERE);
    const byModel = await t.query(api.soldPrices.getSoldPrices, {
      ...DEERE,
      model: "6120",
    });

    expect(byMake.page.map((r) => r.lotId)).toEqual([other, newer, older]);
    expect(byModel.page.map((r) => r.lotId)).toEqual([newer, older]);
  });

  it("answer a blank make or model with nothing", async () => {
    const t = await setup();
    await makeLot(t, { make: "" });
    await makeLot(t, { model: "" });
    await openToEveryone(t);

    for (const args of [
      { make: "" },
      { make: "John Deere", model: "" },
    ] as const) {
      const result = await t.query(api.soldPrices.getSoldPrices, {
        ...args,
        paginationOpts: PAGE,
      });
      expect(result.page).toEqual([]);
      expect(result.isDone).toBe(true);
    }
  });

  it("page through every lot, without short pages for hidden ones", async () => {
    const t = await setup();
    const ids: Id<"lots">[] = [];
    for (let i = 0; i < 5; i++) {
      ids.unshift(await makeLot(t, { settledAt: i }));
      await makeLot(t, { settledAt: i, hiddenByFlags: true });
    }
    await openToEveryone(t);

    const seen: Id<"lots">[] = [];
    const sizes: number[] = [];
    let cursor: string | null = null;
    let isDone = false;
    while (!isDone) {
      const result: {
        page: { lotId: Id<"lots"> }[];
        isDone: boolean;
        continueCursor: string;
      } = await t.query(api.soldPrices.getSoldPrices, {
        make: "John Deere",
        paginationOpts: { numItems: 2, cursor },
      });
      seen.push(...result.page.map((row) => row.lotId));
      sizes.push(result.page.length);
      ({ isDone, continueCursor: cursor } = result);
    }

    expect(seen).toEqual(ids);
    expect(sizes.slice(0, 2)).toEqual([2, 2]);
  });

  it("cap the page size a caller can ask for", async () => {
    const t = await setup();
    for (let i = 0; i <= SOLD_PRICE_PAGE_MAX; i++) await makeLot(t);
    await openToEveryone(t);

    const result = await t.query(api.soldPrices.getSoldPrices, {
      make: "John Deere",
      paginationOpts: { numItems: 10_000, cursor: null },
    });

    expect(result.page).toHaveLength(SOLD_PRICE_PAGE_MAX);
    expect(result.isDone).toBe(false);
  });
});

describe("demo sales", () => {
  const demo: Partial<Doc<"lots">>[] = [
    { seedId: "wbt:lot:1" },
    { winnerId: "mock-buyer-1" },
  ];

  it("are left out of the history and the lists", async () => {
    const t = await setup();
    const real = await makeLot(t, { settledAt: 30 });
    // Neither a seed key of another kind nor a missing winner is a demo sale.
    const seeded = await makeLot(t, { seedId: "seed-1", settledAt: 20 });
    const noWinner = await makeLot(t, { winnerId: undefined, settledAt: 10 });
    const nullWinner = await makeLot(t, { winnerId: null, settledAt: 5 });
    for (const [i, o] of demo.entries()) {
      await makeLot(t, { model: `D${String(i)}`, ...o });
      await makeLot(t, { make: `Demo${String(i)}`, ...o });
    }
    await openToEveryone(t);

    const { page } = await t.query(api.soldPrices.getSoldPrices, DEERE);

    expect(page.map((row) => row.lotId)).toEqual([
      real,
      seeded,
      noWinner,
      nullWinner,
    ]);
    expect(await t.query(api.soldPrices.getSoldMakes, {})).toEqual({
      makes: ["John Deere"],
      partial: false,
    });
    expect(
      await t.query(api.soldPrices.getSoldModels, { make: "John Deere" })
    ).toEqual({ models: ["6120"], partial: false });
  });

  it("do not leave a page short, nor do draft sales", async () => {
    const t = await setup();
    const draftSale = await makeSale(t, "draft");
    for (let i = 0; i < 4; i++) {
      await makeLot(t, { settledAt: i });
      for (const o of [...demo, { auctionId: draftSale }]) {
        await makeLot(t, { settledAt: i, ...o });
      }
    }
    await openToEveryone(t);

    const result = await t.query(api.soldPrices.getSoldPrices, {
      make: "John Deere",
      paginationOpts: { numItems: 3, cursor: null },
    });

    expect(result.page).toHaveLength(3);
  });

  it("drop a lot whose sale no longer exists", async () => {
    const t = await setup();
    const gone = await makeSale(t, "published");
    await makeLot(t, { auctionId: gone });
    await t.run((ctx) => ctx.db.delete("auctions", gone));
    await openToEveryone(t);

    const { page } = await t.query(api.soldPrices.getSoldPrices, DEERE);

    expect(page).toEqual([]);
  });
});

describe("sold makes and models", () => {
  it("list each once, only where a public sold lot exists", async () => {
    const t = await setup();
    const draftSale = await makeSale(t, "draft");
    await makeLot(t, { model: "7R" });
    await makeLot(t);
    await makeLot(t);
    await makeLot(t, { make: "Case IH", model: "Puma" });
    await makeLot(t, { model: "hidden", hiddenByFlags: true });
    await makeLot(t, { model: "live", status: "assigned" });
    await makeLot(t, { model: "" });
    await makeLot(t, { make: "" });
    // Sorted first within their make, so the lists must read past them.
    await makeLot(t, { model: "1", auctionId: draftSale });
    await makeLot(t, { make: "Draftonly", auctionId: draftSale });
    await makeLot(t, { make: "Hidden", hiddenByFlags: true });
    await makeLot(t, { make: "Nomodel", model: "" });
    await openToEveryone(t);

    expect(await t.query(api.soldPrices.getSoldMakes, {})).toEqual({
      makes: ["Case IH", "John Deere"],
      partial: false,
    });
    expect(
      await t.query(api.soldPrices.getSoldModels, { make: "John Deere" })
    ).toEqual({ models: ["6120", "7R"], partial: false });
    expect(await t.query(api.soldPrices.getSoldModels, { make: "" })).toEqual({
      models: [],
      partial: false,
    });
  });

  it("say when the read limit left the list incomplete", async () => {
    const t = await setup();
    await makeLot(t, { make: "Case IH", model: "Puma" });
    await makeManyLots(t, { hiddenByFlags: true });
    await makeLot(t, { model: "B" });
    await openToEveryone(t);

    expect(await t.query(api.soldPrices.getSoldMakes, {})).toEqual({
      makes: ["Case IH"],
      partial: true,
    });
    expect(
      await t.query(api.soldPrices.getSoldModels, { make: "John Deere" })
    ).toEqual({ models: [], partial: true });
  });

  it("read past any number of lots with no model", async () => {
    const t = await setup();
    await makeManyLots(t, { model: "" });
    await makeLot(t);
    await openToEveryone(t);

    expect(await t.query(api.soldPrices.getSoldMakes, {})).toEqual({
      makes: ["John Deere"],
      partial: false,
    });
  });
});
