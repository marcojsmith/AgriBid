/// <reference types="vite/client" />

/**
 * Webhooks end to end against an in-memory backend, with the network send
 * replaced: admin management, the three events, their payloads, visibility and
 * retries, and that a webhook failure never fails what triggered it.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";

import { api, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { WEBHOOK_RETRY_DELAYS_MS } from "./lib/webhookEvents";
import { DEMO_BIDDER_IDS } from "./lib/wbtImport";
import { sendWebhook } from "./lib/webhookSend";
import schema from "./schema";

vi.mock("./lib/webhookSend", () => ({ sendWebhook: vi.fn() }));

const send = vi.mocked(sendWebhook);
const modules = import.meta.glob("./**/*.*s");

const ADMIN = "user_admin";
const SELLER = "user_seller_private";
const BUYER = "user_buyer_private";
const NOW = Date.UTC(2026, 10, 27, 9, 0);
const URL = "https://hooks.example.com/agribid";

const makeContext = () => convexTest(schema, modules);
type Ctx = ReturnType<typeof makeContext>;
type EventType = "sale.published" | "lot.sold" | "payment.confirmed";

const ALL: EventType[] = ["sale.published", "lot.sold", "payment.confirmed"];

const as = (t: Ctx, subject: string) => t.withIdentity({ subject });

async function seed(t: Ctx): Promise<Id<"auctions">> {
  return await t.run(async (ctx) => {
    for (const [userId, role] of [
      [ADMIN, "admin"],
      [SELLER, "seller"],
      [BUYER, "buyer"],
    ] as const) {
      await ctx.db.insert("profiles", {
        userId,
        role,
        name: `Name of ${userId}`,
        isVerified: true,
        createdAt: NOW,
        updatedAt: NOW,
      });
    }
    await ctx.db.insert("counters", {
      name: "lots",
      total: 0,
      active: 0,
      soldCount: 0,
      salesVolume: 0,
      updatedAt: NOW,
    });
    return await ctx.db.insert("auctions", {
      title: "November Sale",
      status: "published",
      startTime: NOW - 600_000,
      endTime: NOW + 600_000,
      createdBy: ADMIN,
      createdAt: NOW,
      updatedAt: NOW,
    });
  });
}

async function addLot(
  t: Ctx,
  auctionId: Id<"auctions">,
  overrides: Partial<Doc<"lots">> = {},
  bidder: string | null = BUYER
): Promise<Id<"lots">> {
  return await t.run(async (ctx) => {
    const lotId = await ctx.db.insert("lots", {
      title: "John Deere 8R",
      make: "John Deere",
      model: "8R",
      year: 2020,
      operatingHours: 1000,
      location: "Bloemfontein",
      reservePrice: 5000,
      startingPrice: 1000,
      currentPrice: 8000,
      minIncrement: 100,
      sellerId: SELLER,
      status: "assigned",
      auctionId,
      lotNumber: 7,
      images: { additional: [] },
      ...overrides,
    });
    if (bidder !== null) {
      await ctx.db.insert("bids", {
        lotId,
        bidderId: bidder,
        amount: 8000,
        timestamp: NOW,
        status: "valid",
      });
    }
    return lotId;
  });
}

async function addEndpoint(t: Ctx, events: EventType[] = ALL, url = URL) {
  return await as(t, ADMIN).action(api.webhooks.createWebhookEndpoint, {
    url,
    events,
  });
}

const deliveries = (t: Ctx) =>
  t.run((ctx) => ctx.db.query("webhookDeliveries").collect());

const scheduledNames = (t: Ctx) =>
  t.run(async (ctx) =>
    (await ctx.db.system.query("_scheduled_functions").collect()).map(
      (row) => row.name
    )
  );

/**
 * Runs everything queued, including retries, to the end.
 *
 * @param t - Test context
 */
const drain = async (t: Ctx) => {
  await t.finishAllScheduledFunctions(vi.runAllTimers);
};

const sentBodies = () =>
  send.mock.calls.map(
    ([input]) =>
      JSON.parse(input.body) as {
        id: string;
        type: EventType;
        createdAt: number;
        data: Record<string, unknown>;
      }
  );

const closeEarly = (t: Ctx, lotId: Id<"lots">) =>
  as(t, ADMIN).mutation(api.auctions.closeLotEarly, { lotId });

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  send.mockReset();
  send.mockResolvedValue({ ok: true, status: 200 });
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("managing endpoints", () => {
  it("shows the secret once, stores it encrypted and audits without it", async () => {
    const t = makeContext();
    await seed(t);
    const { endpointId, secret } = await addEndpoint(t);

    expect(secret).toMatch(/^whsec_[A-Za-z0-9_-]{43}$/);
    const rows = await t.run((ctx) =>
      ctx.db.query("webhookEndpoints").collect()
    );
    expect(JSON.stringify(rows)).not.toContain(secret);

    const listed = await as(t, ADMIN).query(
      api.webhooks.listWebhookEndpoints,
      {}
    );
    expect(listed).toEqual([
      {
        endpointId,
        url: URL,
        events: ALL,
        createdAt: NOW,
        revokedAt: null,
      },
    ]);
    const audits = await t.run((ctx) => ctx.db.query("auditLogs").collect());
    expect(audits.map((a) => a.action)).toContain("CREATE_WEBHOOK");
    expect(JSON.stringify(audits)).not.toContain(secret);
  });

  it("is refused to everyone but an admin", async () => {
    const t = makeContext();
    await seed(t);
    const { endpointId } = await addEndpoint(t);
    for (const caller of [t, as(t, BUYER)]) {
      await expect(
        caller.action(api.webhooks.createWebhookEndpoint, {
          url: URL,
          events: ALL,
        })
      ).rejects.toThrow(/authori|authent/i);
      await expect(
        caller.query(api.webhooks.listWebhookEndpoints, {})
      ).rejects.toThrow(/authori|authent/i);
      await expect(
        caller.mutation(api.webhooks.revokeWebhookEndpoint, { endpointId })
      ).rejects.toThrow(/authori|authent/i);
    }
    const rows = await t.run((ctx) =>
      ctx.db.query("webhookEndpoints").collect()
    );
    expect(rows).toHaveLength(1);
  });

  it("refuses unsafe URLs, no events and too many endpoints", async () => {
    const t = makeContext();
    await seed(t);
    for (const url of [
      "http://hooks.example.com/",
      "https://localhost/",
      "https://192.168.0.1/",
    ]) {
      await expect(addEndpoint(t, ALL, url)).rejects.toThrow(/URL/);
    }
    await expect(addEndpoint(t, [])).rejects.toThrow(/event/i);
    for (let i = 0; i < 10; i++) await addEndpoint(t);
    await expect(addEndpoint(t)).rejects.toThrow(/limit/i);
  });
});

describe("events", () => {
  it("changes nothing when no endpoint is configured", async () => {
    const t = makeContext();
    const saleId = await seed(t);
    const lotId = await addLot(t, saleId);
    await closeEarly(t, lotId);
    const names = await scheduledNames(t);
    await drain(t);

    expect(names.filter((name) => name.startsWith("webhook"))).toEqual([]);
    expect(await deliveries(t)).toEqual([]);
    expect(send).not.toHaveBeenCalled();
  });

  it("stays quiet once the only endpoint is revoked", async () => {
    const t = makeContext();
    const saleId = await seed(t);
    const { endpointId } = await addEndpoint(t);
    await as(t, ADMIN).mutation(api.webhooks.revokeWebhookEndpoint, {
      endpointId,
    });
    await as(t, ADMIN).mutation(api.webhooks.revokeWebhookEndpoint, {
      endpointId,
    });
    await closeEarly(t, await addLot(t, saleId));
    await drain(t);
    expect(await deliveries(t)).toEqual([]);
    const audits = await t.run((ctx) => ctx.db.query("auditLogs").collect());
    expect(audits.filter((a) => a.action === "REVOKE_WEBHOOK")).toHaveLength(1);
  });

  it("announces a published sale", async () => {
    const t = makeContext();
    await seed(t);
    const { secret } = await addEndpoint(t);
    const admin = as(t, ADMIN);
    const { auctionId } = await t.run(async (ctx) => {
      const id = await ctx.db.insert("auctions", {
        title: "December Sale",
        location: "Online",
        status: "draft",
        startTime: NOW + 1000,
        endTime: NOW + 600_000,
        createdBy: ADMIN,
        createdAt: NOW,
        updatedAt: NOW,
      });
      return { auctionId: id };
    });
    const images = await t.run((ctx) =>
      Promise.all(
        Array.from({ length: 8 }, (_, index) =>
          ctx.storage.store(new Blob([String(index)], { type: "image/jpeg" }))
        )
      )
    );
    const fields = {
      reservePrice: 0,
      province: "gauteng" as const,
      collectionAddress: "encrypted",
      images,
    };
    await addLot(t, auctionId, fields, null);

    await admin.mutation(
      api.auctions.mutations.adminCrud.publishAuctionContainer,
      { auctionId }
    );
    await drain(t);

    expect(sentBodies()).toEqual([
      {
        id: `sale.published:${auctionId}:${String(NOW)}`,
        type: "sale.published",
        createdAt: NOW,
        data: {
          saleId: auctionId,
          title: "December Sale",
          startTime: NOW + 1000,
          endTime: NOW + 600_000,
        },
      },
    ]);
    expect(send.mock.calls[0][0]).toMatchObject({ url: URL, secret });
    expect(await deliveries(t)).toMatchObject([
      { status: "delivered", attempts: 1, lastStatus: 200 },
    ]);
  });

  it.each([
    ["admin early close", closeEarly],
    [
      "settlement",
      async (t: Ctx) => {
        vi.setSystemTime(NOW + 700_000);
        await t.mutation(internal.auctions.internal.settleExpiredLots, {});
      },
    ],
  ])("announces a lot sold by %s", async (_name, sell) => {
    const t = makeContext();
    const saleId = await seed(t);
    await addEndpoint(t, ["lot.sold"]);
    const lotId = await addLot(t, saleId);

    await sell(t, lotId);
    const soldAt = Date.now();
    await drain(t);

    expect(sentBodies()).toEqual([
      {
        id: `lot.sold:${lotId}:${String(soldAt)}`,
        type: "lot.sold",
        createdAt: soldAt,
        data: {
          lotId,
          saleId,
          lotNumber: 7,
          title: "John Deere 8R",
          soldPrice: 8000,
          soldAt,
        },
      },
    ]);
  });

  it("announces a lot sold by the seller accepting the top bid", async () => {
    const t = makeContext();
    const saleId = await seed(t);
    await addEndpoint(t, ["lot.sold"]);
    const lotId = await addLot(t, saleId, { reservePrice: 50_000 });
    await closeEarly(t, lotId);
    await drain(t);
    expect(send).not.toHaveBeenCalled();

    await as(t, SELLER).mutation(api.auctions.acceptTopBid, {
      lotId,
      expectedAmount: 8000,
    });
    await drain(t);

    expect(sentBodies().map((body) => body.data.lotId)).toEqual([lotId]);
  });

  it("announces a confirmed payment without any person or amount", async () => {
    const t = makeContext();
    const saleId = await seed(t);
    await addEndpoint(t);
    const lotId = await addLot(t, saleId);
    await closeEarly(t, lotId);
    const [payment] = await t.run((ctx) =>
      ctx.db.query("lotPayments").collect()
    );

    await as(t, ADMIN).mutation(api.admin.lotPayments.confirmLotPayment, {
      paymentId: payment._id,
    });
    await drain(t);

    const confirmed = sentBodies().filter(
      (b) => b.type === "payment.confirmed"
    );
    expect(confirmed).toHaveLength(1);
    expect(confirmed[0].data).toEqual({
      lotId,
      saleId,
      lotNumber: 7,
      confirmedAt: NOW,
    });
    for (const [input] of send.mock.calls) {
      for (const secret of [
        BUYER,
        SELLER,
        "Name of",
        payment.reference,
        payment._id,
      ]) {
        expect(input.body).not.toContain(secret);
      }
    }
  });

  it("announces a payment the registration deposit covers in full", async () => {
    const t = makeContext();
    const saleId = await seed(t);
    await addEndpoint(t, ["payment.confirmed"]);
    await t.run(async (ctx) => {
      await ctx.db.insert("registrationDeposits", {
        userId: BUYER,
        reference: "AB-DEP01",
        status: "received",
        amount: 50_000,
        receivedAmount: 50_000,
        createdAt: 1,
        updatedAt: 1,
      });
    });
    await closeEarly(t, await addLot(t, saleId));
    await drain(t);
    expect(sentBodies().map((b) => b.type)).toEqual(["payment.confirmed"]);
  });

  it("sends nothing for a report-hidden lot or a demo bidder", async () => {
    const t = makeContext();
    const saleId = await seed(t);
    await addEndpoint(t);
    await closeEarly(t, await addLot(t, saleId, { hiddenByFlags: true }));
    const demo = DEMO_BIDDER_IDS[0];
    await closeEarly(t, await addLot(t, saleId, {}, demo));
    await drain(t);
    expect(send).not.toHaveBeenCalled();
  });

  it("sends each endpoint only the events it asked for", async () => {
    const t = makeContext();
    const saleId = await seed(t);
    await addEndpoint(t, ["sale.published"], "https://one.example.com/");
    await addEndpoint(t, ["lot.sold"], "https://two.example.com/");
    await closeEarly(t, await addLot(t, saleId));
    await drain(t);
    expect(send.mock.calls.map(([input]) => input.url)).toEqual([
      "https://two.example.com/",
    ]);
  });
});

describe("delivery", () => {
  async function sold(t: Ctx) {
    const saleId = await seed(t);
    const endpoint = await addEndpoint(t, ["lot.sold"]);
    const lotId = await addLot(t, saleId);
    const result = await closeEarly(t, lotId);
    return { ...endpoint, lotId, saleId, result };
  }

  it("retries a failed send and stops at the first success", async () => {
    const t = makeContext();
    send.mockResolvedValueOnce({
      ok: false,
      status: 500,
      error: "http_status",
    });
    await sold(t);
    await drain(t);
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls[0][0].body).toBe(send.mock.calls[1][0].body);
    expect(await deliveries(t)).toMatchObject([
      { status: "delivered", attempts: 2 },
    ]);
  });

  it("gives up after a bounded number of attempts", async () => {
    const t = makeContext();
    send.mockResolvedValue({ ok: false, error: "timeout" });
    const { result } = await sold(t);
    await drain(t);
    expect(result.finalStatus).toBe("sold");
    expect(send).toHaveBeenCalledTimes(WEBHOOK_RETRY_DELAYS_MS.length + 1);
    expect(await deliveries(t)).toMatchObject([
      {
        status: "failed",
        attempts: WEBHOOK_RETRY_DELAYS_MS.length + 1,
        lastError: "timeout",
      },
    ]);
  });

  it("retries when the send itself throws", async () => {
    const t = makeContext();
    send.mockRejectedValueOnce(new Error("boom"));
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    await sold(t);
    await drain(t);
    expect(await deliveries(t)).toMatchObject([
      { status: "delivered", attempts: 2 },
    ]);
  });

  it("gives up on a last attempt that never reported back", async () => {
    const t = makeContext();
    await sold(t);
    await drain(t);
    const [row] = await deliveries(t);
    await t.run((ctx) =>
      ctx.db.patch("webhookDeliveries", row._id, {
        status: "pending",
        attempts: WEBHOOK_RETRY_DELAYS_MS.length + 1,
      })
    );
    send.mockClear();
    await t.action(internal.webhooksNode.deliver, { deliveryId: row._id });
    expect(send).not.toHaveBeenCalled();
    expect(await deliveries(t)).toMatchObject([{ status: "failed" }]);
  });

  it.each(["revoked", "hidden"])(
    "cancels a retry once the endpoint or lot is %s",
    async (change) => {
      const t = makeContext();
      send.mockImplementationOnce(async () => {
        await t.run(async (ctx) => {
          if (change === "revoked") {
            await ctx.db.patch("webhookEndpoints", ids.endpointId, {
              revokedAt: NOW,
            });
          } else {
            await ctx.db.patch("lots", ids.lotId, { hiddenByFlags: true });
          }
        });
        return { ok: false, error: "timeout" };
      });
      const ids = await sold(t);
      await drain(t);
      expect(send).toHaveBeenCalledTimes(1);
      expect(await deliveries(t)).toMatchObject([{ status: "cancelled" }]);
    }
  );

  it("removes delivery records older than 30 days", async () => {
    const t = makeContext();
    const { saleId } = await sold(t);
    await drain(t);
    vi.setSystemTime(Date.now() + 31 * 86_400_000);
    await t.run((ctx) =>
      ctx.db.patch("auctions", saleId, { endTime: Date.now() + 600_000 })
    );
    await closeEarly(t, await addLot(t, saleId, { lotNumber: 8 }));
    await drain(t);
    expect(await deliveries(t)).toHaveLength(1);
  });

  it("never fails the sale when queueing the webhook fails", async () => {
    const t = makeContext();
    const saleId = await seed(t);
    await addEndpoint(t);
    const lotId = await addLot(t, saleId);
    const error = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    const events = await import("./lib/webhookEvents");
    await t.run(async (ctx) => {
      await events.emitWebhook(
        {
          db: ctx.db,
          scheduler: {
            runAfter: () => Promise.reject(new Error("scheduler down")),
          },
        } as unknown as Parameters<typeof events.emitWebhook>[0],
        { type: "lot.sold", lotId, occurredAt: NOW, soldPrice: 1 }
      );
    });
    expect(error).toHaveBeenCalled();
  });
});

describe("last delivery", () => {
  const states = (t: Ctx) =>
    as(t, ADMIN).query(api.webhooks.listLastDeliveries, {});

  async function insertDelivery(
    t: Ctx,
    endpointId: Id<"webhookEndpoints">,
    fields: Partial<Doc<"webhookDeliveries">> = {}
  ) {
    await t.run((ctx) =>
      ctx.db.insert("webhookDeliveries", {
        type: "lot.sold",
        occurredAt: NOW,
        endpointId,
        eventId: "lot.sold:x:1",
        body: '{"secret":"PAYLOAD-BODY"}',
        status: "delivered",
        attempts: 1,
        ...fields,
      })
    );
  }

  it("is refused to everyone but an admin", async () => {
    const t = makeContext();
    await seed(t);
    await addEndpoint(t);
    for (const caller of [t, as(t, BUYER), as(t, SELLER)]) {
      await expect(
        caller.query(api.webhooks.listLastDeliveries, {})
      ).rejects.toThrow(/authori|authent/i);
    }
  });

  it("says nothing has been sent to a new endpoint", async () => {
    const t = makeContext();
    await seed(t);
    const { endpointId } = await addEndpoint(t);
    expect(await states(t)).toEqual([{ endpointId, last: null }]);
  });

  it("records when a real delivery succeeded, with no payload or secret", async () => {
    const t = makeContext();
    const saleId = await seed(t);
    const { endpointId, secret } = await addEndpoint(t, ["lot.sold"]);
    const lotId = await addLot(t, saleId);
    await closeEarly(t, lotId);
    await drain(t);

    const result = await states(t);
    expect(result).toEqual([
      {
        endpointId,
        last: {
          state: "delivered",
          at: expect.any(Number) as number,
          httpStatus: 200,
          reason: null,
        },
      },
    ]);
    const [row] = await deliveries(t);
    expect(result[0].last?.at).toBe(row.lastAttemptAt);
    const text = JSON.stringify(result);
    for (const hidden of [secret, row.body, row.eventId, URL]) {
      expect(text).not.toContain(hidden);
    }
  });

  it.each([
    [{ status: "pending", attempts: 0 }, "sending", null, null],
    [
      {
        status: "pending",
        attempts: 2,
        lastStatus: 500,
        lastError: "http_status",
      },
      "retrying",
      500,
      "http_status",
    ],
    [
      { status: "pending", attempts: 2, lastError: "timeout" },
      "retrying",
      null,
      "timeout",
    ],
    [
      { status: "failed", attempts: 6, lastError: "dns_failed" },
      "failed",
      null,
      "dns_failed",
    ],
    [{ status: "cancelled", attempts: 0 }, "cancelled", null, null],
  ] as const)("reports %o as %s", async (fields, state, httpStatus, reason) => {
    const t = makeContext();
    await seed(t);
    const { endpointId } = await addEndpoint(t);
    await insertDelivery(t, endpointId, fields);
    expect((await states(t))[0].last).toMatchObject({
      state,
      httpStatus,
      reason,
    });
  });

  it("drops error text that is not one of the sender's own codes", async () => {
    const t = makeContext();
    await seed(t);
    const { endpointId } = await addEndpoint(t);
    await insertDelivery(t, endpointId, {
      status: "failed",
      lastError: "connect ECONNREFUSED 10.0.0.5 token=abc",
    });
    const result = await states(t);
    expect(result[0].last?.reason).toBeNull();
    expect(JSON.stringify(result)).not.toContain("10.0.0.5");
  });

  it("takes the newest delivery of each endpoint, and skips revoked ones", async () => {
    const t = makeContext();
    await seed(t);
    const first = await addEndpoint(t);
    const second = await addEndpoint(t);
    const gone = await addEndpoint(t);
    await as(t, ADMIN).mutation(api.webhooks.revokeWebhookEndpoint, {
      endpointId: gone.endpointId,
    });
    await insertDelivery(t, first.endpointId, { status: "failed" });
    await insertDelivery(t, first.endpointId, { status: "delivered" });
    await insertDelivery(t, second.endpointId, { status: "failed" });

    const byId = new Map(
      (await states(t)).map((row) => [row.endpointId, row.last?.state])
    );
    expect(byId).toEqual(
      new Map([
        [first.endpointId, "delivered"],
        [second.endpointId, "failed"],
      ])
    );
  });
});

describe("endpoint list", () => {
  it("still shows an active endpoint older than 100 revoked ones", async () => {
    const t = makeContext();
    await seed(t);
    const { endpointId } = await addEndpoint(t);
    await t.run(async (ctx) => {
      for (let i = 0; i < 101; i++) {
        await ctx.db.insert("webhookEndpoints", {
          url: URL,
          events: ALL,
          secretEncrypted: "x",
          createdBy: ADMIN,
          createdAt: NOW + 1 + i,
          revokedAt: NOW + 1 + i,
        });
      }
    });
    const listed = await as(t, ADMIN).query(
      api.webhooks.listWebhookEndpoints,
      {}
    );
    expect(listed).toHaveLength(101);
    expect(listed.map((row) => row.endpointId)).toContain(endpointId);
  });
});
