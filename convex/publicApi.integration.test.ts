/// <reference types="vite/client" />

/**
 * The read API end to end: admin-issued keys, rate limiting, what each route
 * returns and, above all, what it never returns.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";

import { api } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { RATE_LIMITS } from "./lib/rateLimit";
import schema from "./schema";

const modules = import.meta.glob("./**/*.*s");

const ADMIN = "user_admin";
const BUYER = "user_buyer_private";
const SELLER = "user_seller_private";
/** A fixed daytime moment, so windows and close times are exact. */
const NOW = Date.UTC(2026, 10, 27, 9, 0);

const makeContext = () => convexTest(schema, modules);
type Ctx = ReturnType<typeof makeContext>;

const as = (t: Ctx, subject: string) => t.withIdentity({ subject });

async function seed(t: Ctx) {
  return await t.run(async (ctx) => {
    for (const [userId, role] of [
      [ADMIN, "admin"],
      [BUYER, "buyer"],
      [SELLER, "seller"],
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
    const sale = async (status: Doc<"auctions">["status"], title: string) =>
      await ctx.db.insert("auctions", {
        title,
        description: "A sale",
        location: "Online",
        status,
        startTime: NOW - 3_600_000,
        endTime: NOW + 3_600_000,
        createdBy: ADMIN,
        createdAt: NOW,
        updatedAt: NOW,
      });
    return {
      published: await sale("published", "Open sale"),
      draft: await sale("draft", "Secret draft"),
      closed: await sale("closed", "Old sale"),
    };
  });
}

async function addLot(
  t: Ctx,
  overrides: Partial<Doc<"lots">>
): Promise<Id<"lots">> {
  return await t.run((ctx) =>
    ctx.db.insert("lots", {
      title: "John Deere 8R",
      make: "John Deere",
      model: "8R",
      year: 2020,
      operatingHours: 1000,
      location: "Bloemfontein",
      province: "free_state",
      description: "Call Piet on 082 555 0147",
      reservePrice: 987_654,
      startingPrice: 1000,
      currentPrice: 1500,
      minIncrement: 100,
      sellerId: SELLER,
      winnerId: BUYER,
      status: "assigned",
      images: { additional: [] },
      serialNumber: "SERIAL-SECRET",
      lotNumber: 1,
      ...overrides,
    })
  );
}

async function createKey(t: Ctx): Promise<string> {
  const { key } = await as(t, ADMIN).action(api.apiKeys.createApiKey, {
    name: "Partner",
  });
  return key;
}

async function get(t: Ctx, path: string, key?: string) {
  const response = await t.fetch(path, {
    method: "GET",
    headers: key === undefined ? {} : { "X-API-Key": key },
  });
  const body = (await response.json()) as {
    data?: unknown;
    nextCursor?: string | null;
    error?: { code: string; message: string };
  };
  return { response, body };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("API keys", () => {
  it("shows a random key once, stores only its hash and audits it", async () => {
    const t = makeContext();
    await seed(t);
    const admin = as(t, ADMIN);
    const first = await admin.action(api.apiKeys.createApiKey, {
      name: " Partner ",
    });
    const second = await createKey(t);

    expect(first.key).toMatch(/^abk_[A-Za-z0-9_-]{43}$/);
    expect(second).not.toBe(first.key);
    const rows = await t.run((ctx) => ctx.db.query("apiKeys").collect());
    expect(JSON.stringify(rows)).not.toContain(first.key);
    expect(rows[0].keyHash).toMatch(/^[0-9a-f]{64}$/);

    const listed = await admin.query(api.apiKeys.listApiKeys, {});
    expect(listed).toHaveLength(2);
    expect(listed.map((row) => row.name)).toContain("Partner");
    expect(JSON.stringify(listed)).not.toContain(first.key);
    expect(JSON.stringify(listed)).not.toContain(rows[0].keyHash);

    const audits = await t.run((ctx) => ctx.db.query("auditLogs").collect());
    expect(audits.map((a) => a.action)).toContain("CREATE_API_KEY");
    expect(JSON.stringify(audits)).not.toContain(first.key);
  });

  it("is refused to everyone but an admin", async () => {
    const t = makeContext();
    await seed(t);
    const { keyId } = await as(t, ADMIN).action(api.apiKeys.createApiKey, {
      name: "Partner",
    });

    for (const caller of [t, as(t, BUYER)]) {
      await expect(
        caller.action(api.apiKeys.createApiKey, { name: "Mine" })
      ).rejects.toThrow(/authori|authent/i);
      await expect(caller.query(api.apiKeys.listApiKeys, {})).rejects.toThrow(
        /authori|authent/i
      );
      await expect(
        caller.mutation(api.apiKeys.revokeApiKey, { keyId })
      ).rejects.toThrow(/authori|authent/i);
    }
    const rows = await t.run((ctx) => ctx.db.query("apiKeys").collect());
    expect(rows).toHaveLength(1);
    expect(rows[0].revokedAt).toBeUndefined();
  });

  it("refuses an empty or over-long name, and too many keys", async () => {
    const t = makeContext();
    await seed(t);
    const admin = as(t, ADMIN);
    for (const name of ["  ", "a".repeat(81)]) {
      await expect(
        admin.action(api.apiKeys.createApiKey, { name })
      ).rejects.toThrow(/name/i);
    }
    await t.run(async (ctx) => {
      for (let i = 0; i < 50; i++) {
        await ctx.db.insert("apiKeys", {
          name: "n",
          keyHash: String(i),
          prefix: "abk_",
          createdBy: ADMIN,
          createdAt: NOW,
        });
      }
    });
    await expect(
      admin.action(api.apiKeys.createApiKey, { name: "One more" })
    ).rejects.toThrow(/limit/i);
  });

  it("lists an active key however many revoked ones are newer", async () => {
    const t = makeContext();
    await seed(t);
    const admin = as(t, ADMIN);
    const { keyId } = await admin.action(api.apiKeys.createApiKey, {
      name: "Old",
    });
    await t.run(async (ctx) => {
      for (let i = 0; i < 201; i++) {
        await ctx.db.insert("apiKeys", {
          name: "n",
          keyHash: String(i),
          prefix: "abk_",
          createdBy: ADMIN,
          createdAt: NOW + 1 + i,
          revokedAt: NOW + 1 + i,
        });
      }
    });
    const listed = await admin.query(api.apiKeys.listApiKeys, {});
    expect(listed).toHaveLength(201);
    expect(listed.map((row) => row.keyId)).toContain(keyId);
  });

  it("stops working when revoked, and revoking is audited once", async () => {
    const t = makeContext();
    await seed(t);
    const admin = as(t, ADMIN);
    const { keyId, key } = await admin.action(api.apiKeys.createApiKey, {
      name: "Partner",
    });
    expect((await get(t, "/v1/sales", key)).response.status).toBe(200);

    await admin.mutation(api.apiKeys.revokeApiKey, { keyId });
    await admin.mutation(api.apiKeys.revokeApiKey, { keyId });

    expect((await get(t, "/v1/sales", key)).response.status).toBe(401);
    const audits = await t.run((ctx) => ctx.db.query("auditLogs").collect());
    expect(audits.filter((a) => a.action === "REVOKE_API_KEY")).toHaveLength(1);
  });
});

describe("authentication and rate limit", () => {
  it("answers 401 the same way for a missing, malformed or unknown key", async () => {
    const t = makeContext();
    const sales = await seed(t);
    const paths = [
      "/v1/sales",
      `/v1/sales/${sales.published}`,
      `/v1/sales/${sales.published}/lots`,
      "/v1/lots/nothing",
      "/v1/unknown",
    ];
    for (const path of paths) {
      for (const key of [undefined, "", "nope", `abk_${"a".repeat(43)}`]) {
        const { response, body } = await get(t, path, key);
        expect(response.status).toBe(401);
        expect(body).toEqual({
          error: {
            code: "unauthorized",
            message: expect.any(String) as string,
          },
        });
      }
    }
    expect(
      await t.run((ctx) => ctx.db.query("rateLimits").collect())
    ).toHaveLength(0);
  });

  it("limits each key on its own and says when to retry", async () => {
    const t = makeContext();
    await seed(t);
    const key = await createKey(t);
    const other = await createKey(t);
    const { max } = RATE_LIMITS.public_api;
    for (let i = 0; i < max; i++) {
      expect((await get(t, "/v1/sales", key)).response.status).toBe(200);
    }

    const limited = await get(t, "/v1/sales", key);
    expect(limited.response.status).toBe(429);
    expect(limited.response.headers.get("Retry-After")).toBe("60");
    expect(limited.body.error?.code).toBe("rate_limited");
    expect((await get(t, "/v1/sales", other)).response.status).toBe(200);

    vi.setSystemTime(NOW + RATE_LIMITS.public_api.windowMs);
    expect((await get(t, "/v1/sales", key)).response.status).toBe(200);
  });

  it("is not cached, not sniffed and not opened to browsers", async () => {
    const t = makeContext();
    await seed(t);
    const { response } = await get(t, "/v1/sales", await createKey(t));
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(response.headers.get("Access-Control-Allow-Origin")).toBeNull();
  });
});

describe("sales", () => {
  it("lists published sales by default and closed ones on request", async () => {
    const t = makeContext();
    const sales = await seed(t);
    const key = await createKey(t);

    const open = await get(t, "/v1/sales", key);
    expect(open.body).toEqual({
      data: [
        {
          id: sales.published,
          title: "Open sale",
          description: "A sale",
          status: "published",
          startTime: NOW - 3_600_000,
          endTime: NOW + 3_600_000,
        },
      ],
      nextCursor: null,
    });

    const closed = await get(t, "/v1/sales?status=closed", key);
    expect((closed.body.data as { id: string }[]).map((s) => s.id)).toEqual([
      sales.closed,
    ]);
  });

  it.each([
    "status=draft",
    "status=all",
    "limit=0",
    "limit=51",
    "limit=1.5",
    "limit=abc",
    `cursor=${"a".repeat(5000)}`,
    "cursor=garbage",
  ])("refuses %s", async (query) => {
    const t = makeContext();
    await seed(t);
    const { response, body } = await get(
      t,
      `/v1/sales?${query}`,
      await createKey(t)
    );
    expect(response.status).toBe(400);
    expect(body.error?.code).toBe("bad_request");
  });

  it("pages with a cursor", async () => {
    const t = makeContext();
    await seed(t);
    await t.run(async (ctx) => {
      await ctx.db.insert("auctions", {
        title: "Second",
        status: "published",
        startTime: NOW,
        endTime: NOW + 1,
        createdBy: ADMIN,
        createdAt: NOW,
        updatedAt: NOW,
      });
    });
    const key = await createKey(t);
    const first = await get(t, "/v1/sales?limit=1", key);
    expect((first.body.data as { title: string }[])[0].title).toBe("Second");
    const second = await get(
      t,
      `/v1/sales?limit=1&cursor=${encodeURIComponent(first.body.nextCursor ?? "")}`,
      key
    );
    expect((second.body.data as { title: string }[])[0].title).toBe(
      "Open sale"
    );
  });

  it("gives one sale, and 404 for a draft, a bad id or a lot id", async () => {
    const t = makeContext();
    const sales = await seed(t);
    const lotId = await addLot(t, { auctionId: sales.published });
    const key = await createKey(t);

    const found = await get(t, `/v1/sales/${sales.closed}`, key);
    expect(found.body.data).toMatchObject({
      id: sales.closed,
      status: "closed",
    });

    for (const id of [sales.draft, "nonsense", lotId]) {
      for (const path of [`/v1/sales/${id}`, `/v1/sales/${id}/lots`]) {
        const { response, body } = await get(t, path, key);
        expect(response.status).toBe(404);
        expect(body.error?.code).toBe("not_found");
      }
    }
  });

  it.each(["/v1/", "/v1/users", "/v1/sales/a/b/c", "/v1/lots", "/v1/lots/a/b"])(
    "answers 404 for %s",
    async (path) => {
      const t = makeContext();
      await seed(t);
      const { response } = await get(t, path, await createKey(t));
      expect(response.status).toBe(404);
    }
  );
});

describe("lots", () => {
  const PUBLIC_KEYS = [
    "closesAt",
    "currentPrice",
    "id",
    "location",
    "lotNumber",
    "make",
    "model",
    "operatingHours",
    "province",
    "saleId",
    "soldAt",
    "startingPrice",
    "status",
    "title",
    "year",
  ];

  it("returns exactly the allowed fields and nothing private", async () => {
    const t = makeContext();
    const sales = await seed(t);
    const lotId = await addLot(t, { auctionId: sales.published });
    const key = await createKey(t);

    const one = await get(t, `/v1/lots/${lotId}`, key);
    const list = await get(t, `/v1/sales/${sales.published}/lots`, key);

    expect(one.body.data).toEqual({
      id: lotId,
      saleId: sales.published,
      lotNumber: 1,
      title: "John Deere 8R",
      make: "John Deere",
      model: "8R",
      year: 2020,
      operatingHours: 1000,
      location: "Bloemfontein",
      province: "free_state",
      status: "assigned",
      startingPrice: 1000,
      currentPrice: 1500,
      closesAt: NOW + 3_600_000,
      soldAt: null,
    });
    expect(list.body.data).toEqual([one.body.data]);
    expect(Object.keys(one.body.data as object).sort()).toEqual(PUBLIC_KEYS);
    const text = JSON.stringify([one.body, list.body]);
    for (const secret of [
      "987654",
      SELLER,
      BUYER,
      "Name of",
      "082 555 0147",
      "SERIAL-SECRET",
    ]) {
      expect(text).not.toContain(secret);
    }
  });

  it("shows sold and unsold lots as the public pages do", async () => {
    const t = makeContext();
    const sales = await seed(t);
    const sold = await addLot(t, {
      auctionId: sales.closed,
      status: "sold",
      settledAt: NOW - 1,
      year: 0,
      operatingHours: 0,
    });
    const unsold = await addLot(t, {
      status: "unsold",
      auctionId: undefined,
      lotNumber: undefined,
      settledAt: NOW - 1,
      province: undefined,
    });
    const key = await createKey(t);

    expect((await get(t, `/v1/lots/${sold}`, key)).body.data).toMatchObject({
      status: "sold",
      currentPrice: 1500,
      soldAt: NOW - 1,
      closesAt: null,
      year: null,
      operatingHours: null,
    });
    expect((await get(t, `/v1/lots/${unsold}`, key)).body.data).toMatchObject({
      status: "unsold",
      saleId: null,
      lotNumber: null,
      province: null,
      currentPrice: null,
      soldAt: null,
      closesAt: null,
    });
  });

  it("hides drafts, lots in draft sales, unreviewed and report-hidden lots", async () => {
    const t = makeContext();
    const sales = await seed(t);
    const inSale = { auctionId: sales.published };
    const hidden = [
      await addLot(t, { ...inSale, hiddenByFlags: true }),
      await addLot(t, { ...inSale, status: "draft" }),
      await addLot(t, { ...inSale, status: "pending_review" }),
      await addLot(t, { ...inSale, status: "approved" }),
      await addLot(t, { ...inSale, status: "rejected" }),
      await addLot(t, { auctionId: sales.draft }),
    ];
    const key = await createKey(t);

    for (const lotId of [...hidden, "nonsense", sales.published]) {
      expect((await get(t, `/v1/lots/${lotId}`, key)).response.status).toBe(
        404
      );
    }
    expect(
      (await get(t, `/v1/sales/${sales.published}/lots`, key)).body.data
    ).toEqual([]);
  });

  it("refuses a lot cursor it did not issue", async () => {
    const t = makeContext();
    const sales = await seed(t);
    const { response } = await get(
      t,
      `/v1/sales/${sales.published}/lots?cursor=garbage`,
      await createKey(t)
    );
    expect(response.status).toBe(400);
  });

  it("pages a sale's lots in lot-number order", async () => {
    const t = makeContext();
    const sales = await seed(t);
    for (const lotNumber of [3, 1, 2]) {
      await addLot(t, { auctionId: sales.published, lotNumber });
    }
    const key = await createKey(t);
    const path = `/v1/sales/${sales.published}/lots?limit=2`;

    const first = await get(t, path, key);
    const second = await get(
      t,
      `${path}&cursor=${encodeURIComponent(first.body.nextCursor ?? "")}`,
      key
    );

    const numbers = [first, second].flatMap((page) =>
      (page.body.data as { lotNumber: number }[]).map((lot) => lot.lotNumber)
    );
    expect(numbers).toEqual([1, 2, 3]);
    expect(second.body.nextCursor).toBeNull();
  });
});
