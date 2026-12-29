// @vitest-environment node
import { describe, expect, it, vi } from "vitest";

import { CHECKS, resolveTarget, runChecks } from "../scripts/lib/realBackend";

const DEV = {
  CONVEX_DEPLOYMENT: "dev:quick-fox-1 # team: x, project: y",
  VITE_CONVEX_URL: "https://quick-fox-1.convex.cloud",
};

describe("resolveTarget", () => {
  it("allows the dev deployment named by CONVEX_DEPLOYMENT", () => {
    expect(resolveTarget(DEV)).toBe("https://quick-fox-1.convex.cloud");
  });

  it("allows a local throwaway backend", () => {
    expect(
      resolveTarget({ ...DEV, REAL_BACKEND_URL: "http://127.0.0.1:3240/" })
    ).toBe("http://127.0.0.1:3240");
  });

  it.each([
    ["the live host", "https://agribid-convex.duckdns.org"],
    ["the live port", "http://127.0.0.1:3230"],
    ["the live site port", "http://localhost:3231"],
    ["the old Cloud prod", "https://tangible-marmot-95.eu-west-1.convex.cloud"],
  ])("refuses %s", (_name, url) => {
    expect(() => resolveTarget({ ...DEV, REAL_BACKEND_URL: url })).toThrow(
      "production"
    );
    expect(() => resolveTarget({ ...DEV, VITE_CONVEX_URL: url })).toThrow(
      "production"
    );
  });

  it.each([
    "http://example.com:3240",
    "http://127.0.0.1:9999",
    "https://127.0.0.1:3240",
  ])("refuses %s as a local backend", (url) => {
    expect(() => resolveTarget({ REAL_BACKEND_URL: url })).toThrow(
      "local throwaway backend"
    );
  });

  it.each([
    [{ ...DEV, CONVEX_DEPLOYMENT: "prod:quick-fox-1" }],
    [{ VITE_CONVEX_URL: DEV.VITE_CONVEX_URL }],
    [{ ...DEV, VITE_CONVEX_URL: "https://other-fox-2.convex.cloud" }],
    [{ ...DEV, VITE_CONVEX_URL: "https://quick-fox-1.example.com" }],
  ])("refuses a target that is not provably dev (%o)", (env) => {
    expect(() => resolveTarget(env)).toThrow("Refusing to run");
  });

  it("asks for a URL when there is none", () => {
    expect(() => resolveTarget({})).toThrow("VITE_CONVEX_URL");
  });
});

/**
 * A `fetch` that answers each query path with `answer(path)`.
 *
 * @param answer - The response body for a query path
 * @returns The mock
 */
function backend(answer: (path: string) => unknown) {
  return vi.fn<typeof fetch>((_url, init) => {
    const { path } = JSON.parse(init?.body as string) as { path: string };
    return Promise.resolve(Response.json(answer(path)));
  });
}

describe("runChecks", () => {
  it("runs every query, passing on the ids it finds", async () => {
    const send = backend(() => ({
      status: "success",
      value: { page: [{ _id: "abc" }] },
    }));

    const results = await runChecks("http://127.0.0.1:3240", send);

    expect(results.map((r) => r.status)).toEqual(CHECKS.map(() => "ok"));
    expect(results[0].bytes).toBeGreaterThan(0);
    const sent = send.mock.calls.map(
      ([, init]) => JSON.parse(init?.body as string) as { args: object }
    );
    expect(sent[2].args).toEqual({ auctionId: "abc" });
    expect(sent[4].args).toEqual({ lotId: "abc", preview: true });
  });

  it("skips the queries that have no data to ask about", async () => {
    const send = backend(() => ({ status: "success", value: { page: [] } }));

    const results = await runChecks("http://127.0.0.1:3240", send);

    expect(results.map((r) => r.status)).toEqual([
      "ok",
      "ok",
      "skipped",
      "skipped",
      "skipped",
    ]);
  });

  it("reports a failure and carries on", async () => {
    const send = backend((path) =>
      path === "auctions:getPublishedAuctions"
        ? { status: "error", errorMessage: "Index not found" }
        : { status: "success", value: { page: [{ _id: "abc" }] } }
    );

    const results = await runChecks("http://127.0.0.1:3240", send);

    expect(results[0]).toMatchObject({
      status: "failed",
      error: "Index not found",
    });
    expect(results[1].status).toBe("ok");
    expect(results[2].status).toBe("skipped");
  });

  it("reports an answer that is not JSON by its status", async () => {
    const send = vi.fn<typeof fetch>(() =>
      Promise.resolve(new Response("<html>", { status: 502 }))
    );

    const results = await runChecks("http://127.0.0.1:3240", send);

    expect(results[0]).toMatchObject({ status: "failed", error: "HTTP 502" });
  });
});
