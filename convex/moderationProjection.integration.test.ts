/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";

import { api } from "./_generated/api";
import schema from "./schema";

const modules = import.meta.glob("./**/*.*s");

async function fixture(status: "approved" | "draft", duplicates = 2) {
  const t = convexTest({ schema, modules, transactionLimits: true });
  const ids = await t.run(async (ctx) => {
    const now = Date.now();
    await ctx.db.insert("profiles", {
      userId: "admin",
      name: "Admin",
      role: "admin",
      isVerified: true,
      createdAt: now,
      updatedAt: now,
    });
    const saleId = await ctx.db.insert("auctions", {
      title: "Sale",
      status: "published",
      startTime: now - 1000,
      endTime: now + 60000,
      createdBy: "admin",
      createdAt: now,
      updatedAt: now,
    });
    const lotId = await ctx.db.insert("lots", {
      title: "Lot",
      make: "M",
      model: "M",
      year: 2020,
      operatingHours: 1,
      location: "L",
      startingPrice: 1,
      reservePrice: 0,
      currentPrice: 1,
      minIncrement: 1,
      sellerId: "seller",
      images: { additional: [] },
      status,
      auctionId: saleId,
    });
    for (let i = 0; i < duplicates; i++)
      await ctx.db.insert("browseProjection", {
        lotId,
        saleId,
        startsAt: 1,
        closesAt: 2,
      });
    return { lotId, saleId };
  });
  const rows = () => t.run((ctx) => ctx.db.query("browseProjection").collect());
  const as = (subject: string) => t.withIdentity({ subject });
  return { t, ...ids, rows, as };
}

describe("moderation and draft deletion projection synchronization", () => {
  it("removes stale duplicates on flag hide and on dismissal restore", async () => {
    const { t, lotId, saleId, rows, as } = await fixture("approved");
    for (const reporter of ["one", "two", "three"])
      await as(reporter).mutation(api.auctions.flagLot, {
        lotId,
        reason: "other",
      });
    expect(
      (await t.run((ctx) => ctx.db.get("lots", lotId)))?.hiddenByFlags
    ).toBe(true);
    expect(await rows()).toEqual([]);
    const flag = await t.run(async (ctx) => {
      await ctx.db.insert("browseProjection", {
        lotId,
        saleId,
        startsAt: 1,
        closesAt: 2,
      });
      return await ctx.db.query("lotFlags").first();
    });
    if (!flag) throw new Error("Missing flag");
    const result = await as("admin").mutation(api.auctions.dismissFlag, {
      flagId: flag._id,
    });
    expect(result.auctionRestored).toBe(true);
    expect((await t.run((ctx) => ctx.db.get("lots", lotId)))?.status).toBe(
      "approved"
    );
    expect(await rows()).toEqual([]);
  });

  it("preserves source and projection on unauthorized and repeated operations", async () => {
    const { t, lotId, rows, as } = await fixture("approved");
    await expect(
      as("seller").mutation(api.auctions.flagLot, { lotId, reason: "other" })
    ).rejects.toThrow();
    await as("one").mutation(api.auctions.flagLot, { lotId, reason: "other" });
    await expect(
      as("one").mutation(api.auctions.flagLot, { lotId, reason: "other" })
    ).rejects.toThrow();
    const flag = await t.run((ctx) => ctx.db.query("lotFlags").first());
    if (!flag) throw new Error("Missing flag");
    await expect(
      as("one").mutation(api.auctions.dismissFlag, { flagId: flag._id })
    ).rejects.toThrow();
    expect(
      (await t.run((ctx) => ctx.db.get("lotFlags", flag._id)))?.status
    ).toBe("pending");
    expect(await rows()).toHaveLength(2);
  });

  it("deletes a draft and its stale projections, but refuses other users", async () => {
    const { t, lotId, rows, as } = await fixture("draft");
    await expect(
      as("other").mutation(api.auctions.deleteDraft, { lotId })
    ).rejects.toThrow();
    expect(await rows()).toHaveLength(2);
    await as("seller").mutation(api.auctions.deleteDraft, { lotId });
    expect(await t.run((ctx) => ctx.db.get("lots", lotId))).toBeNull();
    expect(await rows()).toEqual([]);
  });

  it("allows source changes on duplicate overflow", async () => {
    const { t, lotId, rows, as } = await fixture("draft", 3);
    await as("seller").mutation(api.auctions.deleteDraft, { lotId });
    expect(await t.run((ctx) => ctx.db.get("lots", lotId))).toBeNull();
    expect(await rows()).toHaveLength(3);
  });

  it("leaves overflow untouched through hide and restore", async () => {
    const { t, lotId, rows, as } = await fixture("approved", 3);
    for (const reporter of ["one", "two", "three"])
      await as(reporter).mutation(api.auctions.flagLot, {
        lotId,
        reason: "other",
      });
    expect(await rows()).toHaveLength(3);
    const flag = await t.run((ctx) => ctx.db.query("lotFlags").first());
    if (!flag) throw new Error("Missing flag");
    await as("admin").mutation(api.auctions.dismissFlag, { flagId: flag._id });
    expect((await t.run((ctx) => ctx.db.get("lots", lotId)))?.status).toBe(
      "approved"
    );
    expect(await rows()).toHaveLength(3);
  });

  it("keeps projection consistent when reports or dismissals overlap", async () => {
    const { t, lotId, rows, as } = await fixture("approved");
    await as("one").mutation(api.auctions.flagLot, { lotId, reason: "other" });
    await Promise.all(
      ["two", "three"].map((subject) =>
        as(subject).mutation(api.auctions.flagLot, { lotId, reason: "other" })
      )
    );
    expect(
      (await t.run((ctx) => ctx.db.get("lots", lotId)))?.hiddenByFlags
    ).toBe(true);
    expect(await rows()).toEqual([]);
    const flag = await t.run((ctx) => ctx.db.query("lotFlags").first());
    if (!flag) throw new Error("Missing flag");
    const outcomes = await Promise.allSettled(
      [1, 2].map(() =>
        as("admin").mutation(api.auctions.dismissFlag, { flagId: flag._id })
      )
    );
    expect(
      outcomes.filter((outcome) => outcome.status === "fulfilled")
    ).toHaveLength(1);
    expect((await t.run((ctx) => ctx.db.get("lots", lotId)))?.status).toBe(
      "approved"
    );
    expect(await rows()).toEqual([]);
  });

  it.each([true, false])(
    "handles overlapping hide and dismissal (hide first: %s)",
    async (hideFirst) => {
      const { t, lotId, rows, as } = await fixture("approved");
      for (const subject of ["one", "two"])
        await as(subject).mutation(api.auctions.flagLot, {
          lotId,
          reason: "other",
        });
      const flag = await t.run((ctx) => ctx.db.query("lotFlags").first());
      if (!flag) throw new Error("Missing flag");
      const hide = () =>
        as("three").mutation(api.auctions.flagLot, { lotId, reason: "other" });
      const dismiss = () =>
        as("admin").mutation(api.auctions.dismissFlag, { flagId: flag._id });
      const outcomes = await Promise.all(
        hideFirst ? [hide(), dismiss()] : [dismiss(), hide()]
      );
      const lot = await t.run((ctx) => ctx.db.get("lots", lotId));
      expect(lot?.status).toBe("approved");
      expect(lot?.hiddenByFlags).not.toBe(true);
      expect(
        (await t.run((ctx) => ctx.db.get("lotFlags", flag._id)))?.status
      ).toBe("dismissed");
      const triggered = outcomes.some(
        (result) => "hideTriggered" in result && result.hideTriggered
      );
      expect(await rows()).toHaveLength(triggered ? 0 : 2);
    }
  );

  it("allows only one overlapping draft deletion", async () => {
    const { t, lotId, rows, as } = await fixture("draft");
    const outcomes = await Promise.allSettled(
      [1, 2].map(() =>
        as("seller").mutation(api.auctions.deleteDraft, { lotId })
      )
    );
    expect(
      outcomes.filter((result) => result.status === "fulfilled")
    ).toHaveLength(1);
    expect(await t.run((ctx) => ctx.db.get("lots", lotId))).toBeNull();
    expect(await rows()).toEqual([]);
  });

  it.each([true, false])(
    "handles deletion overlapping an old flag dismissal (delete first: %s)",
    async (deleteFirst) => {
      const { t, lotId, rows, as } = await fixture("draft");
      const flagId = await t.run((ctx) =>
        ctx.db.insert("lotFlags", {
          lotId,
          reporterId: "reporter",
          reason: "other",
          status: "pending",
          createdAt: Date.now(),
        })
      );
      const remove = () =>
        as("seller").mutation(api.auctions.deleteDraft, { lotId });
      const dismiss = () =>
        as("admin").mutation(api.auctions.dismissFlag, { flagId });
      await Promise.all(
        deleteFirst ? [remove(), dismiss()] : [dismiss(), remove()]
      );
      expect(await t.run((ctx) => ctx.db.get("lots", lotId))).toBeNull();
      expect(
        (await t.run((ctx) => ctx.db.get("lotFlags", flagId)))?.status
      ).toBe("dismissed");
      expect(await rows()).toEqual([]);
    }
  );

  it("rolls back deletion and projection cleanup when its transaction fails", async () => {
    const { t, lotId, rows, as } = await fixture("draft");
    await expect(
      as("seller").run(async (ctx) => {
        await ctx.runMutation(api.auctions.deleteDraft, { lotId });
        throw new Error("abort transaction");
      })
    ).rejects.toThrow("abort transaction");
    expect(await t.run((ctx) => ctx.db.get("lots", lotId))).not.toBeNull();
    expect(await rows()).toHaveLength(2);
  });

  it("rolls back hiding and restoration with their projection cleanup", async () => {
    const { t, lotId, saleId, rows, as } = await fixture("approved");
    for (const reporter of ["one", "two"])
      await as(reporter).mutation(api.auctions.flagLot, {
        lotId,
        reason: "other",
      });
    await expect(
      as("three").run(async (ctx) => {
        await ctx.runMutation(api.auctions.flagLot, { lotId, reason: "other" });
        throw new Error("abort hide");
      })
    ).rejects.toThrow("abort hide");
    expect((await t.run((ctx) => ctx.db.get("lots", lotId)))?.status).toBe(
      "approved"
    );
    expect(await rows()).toHaveLength(2);
    await as("three").mutation(api.auctions.flagLot, {
      lotId,
      reason: "other",
    });
    const flag = await t.run(async (ctx) => {
      await ctx.db.insert("browseProjection", {
        lotId,
        saleId,
        startsAt: 1,
        closesAt: 2,
      });
      return await ctx.db.query("lotFlags").first();
    });
    if (!flag) throw new Error("Missing flag");
    await expect(
      as("admin").run(async (ctx) => {
        await ctx.runMutation(api.auctions.dismissFlag, { flagId: flag._id });
        throw new Error("abort restore");
      })
    ).rejects.toThrow("abort restore");
    expect(
      (await t.run((ctx) => ctx.db.get("lots", lotId)))?.hiddenByFlags
    ).toBe(true);
    expect(
      (await t.run((ctx) => ctx.db.get("lotFlags", flag._id)))?.status
    ).toBe("pending");
    expect(await rows()).toHaveLength(1);
  });

  it("keeps populated single mutations within transaction headroom", async () => {
    const { t, lotId, saleId, rows, as } = await fixture("approved");
    for (const reporter of ["one", "two"])
      await as(reporter).mutation(api.auctions.flagLot, {
        lotId,
        reason: "other",
      });
    const used = await as("three").run(async (ctx) => {
      await ctx.runMutation(api.auctions.flagLot, { lotId, reason: "other" });
      return await ctx.meta.getTransactionMetrics();
    });
    for (const metric of Object.values(used))
      expect(metric.used).toBeLessThan((metric.used + metric.remaining) * 0.75);
    expect(await rows()).toEqual([]);
    const flag = await t.run(async (ctx) => {
      for (let i = 0; i < 2; i++)
        await ctx.db.insert("browseProjection", {
          lotId,
          saleId,
          startsAt: 1,
          closesAt: 2,
        });
      return await ctx.db.query("lotFlags").first();
    });
    if (!flag) throw new Error("Missing flag");
    const restoreUsed = await as("admin").run(async (ctx) => {
      await ctx.runMutation(api.auctions.dismissFlag, { flagId: flag._id });
      return await ctx.meta.getTransactionMetrics();
    });
    const draft = await fixture("draft");
    const deleteUsed = await draft.as("seller").run(async (ctx) => {
      await ctx.runMutation(api.auctions.deleteDraft, { lotId: draft.lotId });
      return await ctx.meta.getTransactionMetrics();
    });
    for (const metrics of [restoreUsed, deleteUsed])
      for (const metric of Object.values(metrics))
        expect(metric.used).toBeLessThan(
          (metric.used + metric.remaining) * 0.75
        );
  });
});
