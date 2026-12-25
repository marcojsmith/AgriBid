import { createHmac } from "node:crypto";
import { EventEmitter } from "node:events";
import type { RequestOptions } from "node:https";

import { describe, expect, it, vi } from "vitest";

import { sendWebhook, type SendDeps } from "./webhookSend";

const INPUT = {
  url: "https://hooks.example.com/agribid?x=1",
  body: '{"type":"lot.sold"}',
  secret: "whsec_test",
  eventId: "lot.sold:abc:1",
  eventType: "lot.sold",
};

const PUBLIC = { address: "93.184.216.34", family: 4 };

/**
 * A fake `https.request` that answers with a status, an error or nothing.
 *
 * @param outcome - How it answers; neither field means it never does
 * @param outcome.status - The status to answer with
 * @param outcome.error - Whether to fail the connection
 * @returns The fake and what it saw
 */
function fakeRequest(outcome: { status?: number; error?: boolean }) {
  const calls: { options: RequestOptions; body: string }[] = [];
  const destroyed = vi.fn();
  const request = ((
    options: RequestOptions,
    onResponse: (res: { statusCode?: number; destroy: () => void }) => void
  ) => {
    const req = new EventEmitter() as EventEmitter & {
      end: (body: string) => void;
    };
    req.end = (body: string) => {
      calls.push({ options, body });
      queueMicrotask(() => {
        if (outcome.status !== undefined) {
          onResponse({ statusCode: outcome.status, destroy: destroyed });
        } else if (outcome.error) {
          req.emit("error", new Error("ECONNREFUSED 93.184.216.34"));
        }
      });
    };
    options.signal?.addEventListener("abort", () => {
      req.emit("error", new Error("aborted"));
    });
    return req;
  }) as unknown as NonNullable<SendDeps["request"]>;
  return { request, calls, destroyed };
}

describe("sendWebhook", () => {
  it("posts to the checked address with a signed, timestamped body", async () => {
    const { request, calls, destroyed } = fakeRequest({ status: 204 });
    const result = await sendWebhook(INPUT, {
      resolve: () => Promise.resolve([PUBLIC]),
      request,
      now: () => 1_800_000_000_123,
    });

    expect(result).toEqual({ ok: true, status: 204 });
    expect(destroyed).toHaveBeenCalled();
    const [{ options, body }] = calls;
    expect(body).toBe(INPUT.body);
    expect(options).toMatchObject({
      method: "POST",
      host: PUBLIC.address,
      port: 443,
      path: "/agribid?x=1",
      servername: "hooks.example.com",
      agent: false,
    });
    const signature = createHmac("sha256", INPUT.secret)
      .update(`1800000000.${INPUT.body}`)
      .digest("hex");
    expect(options.headers).toEqual({
      Host: "hooks.example.com",
      "Content-Type": "application/json",
      "Content-Length": Buffer.byteLength(INPUT.body),
      "User-Agent": "AgriBid-Webhooks/1",
      "X-AgriBid-Event": "lot.sold",
      "X-AgriBid-Delivery": INPUT.eventId,
      "X-AgriBid-Timestamp": "1800000000",
      "X-AgriBid-Signature": `v1=${signature}`,
    });
  });

  it.each([
    [[{ address: "127.0.0.1", family: 4 }]],
    [[{ address: "10.1.2.3", family: 4 }]],
    [[{ address: "::1", family: 6 }]],
    // One private address among public ones refuses the whole name.
    [[PUBLIC, { address: "192.168.0.2", family: 4 }]],
  ])("refuses a name resolving to %j", async (addresses) => {
    const { request, calls } = fakeRequest({ status: 200 });
    const result = await sendWebhook(INPUT, {
      resolve: () => Promise.resolve(addresses),
      request,
    });
    expect(result).toEqual({ ok: false, error: "blocked_address" });
    expect(calls).toHaveLength(0);
  });

  it.each([
    "http://hooks.example.com/",
    "https://hooks.example.com:8443/",
    "https://127.0.0.1/",
    "https://2130706433/",
    "https://[::ffff:7f00:1]/",
  ])("refuses %s before resolving", async (url) => {
    const resolve = vi.fn();
    const { request, calls } = fakeRequest({ status: 200 });
    const result = await sendWebhook({ ...INPUT, url }, { resolve, request });
    expect(result).toEqual({ ok: false, error: "blocked_url" });
    expect(resolve).not.toHaveBeenCalled();
    expect(calls).toHaveLength(0);
  });

  it("prefers an IPv4 address, as the host may have no IPv6 route", async () => {
    const { request, calls } = fakeRequest({ status: 200 });
    await sendWebhook(INPUT, {
      resolve: () =>
        Promise.resolve([
          { address: "2606:4700:4700::1111", family: 6 },
          PUBLIC,
        ]),
      request,
    });
    expect(calls[0].options.host).toBe(PUBLIC.address);
  });

  it("connects to a public IP literal without resolving or naming a server", async () => {
    const resolve = vi.fn();
    const { request, calls } = fakeRequest({ status: 200 });
    await sendWebhook(
      { ...INPUT, url: "https://93.184.216.34/h" },
      { resolve, request }
    );
    expect(resolve).not.toHaveBeenCalled();
    expect(calls[0].options.host).toBe("93.184.216.34");
    expect(calls[0].options.servername).toBeUndefined();
  });

  it("does not follow a redirect", async () => {
    const { request, calls } = fakeRequest({ status: 302 });
    const result = await sendWebhook(INPUT, {
      resolve: () => Promise.resolve([PUBLIC]),
      request,
    });
    expect(result).toEqual({ ok: false, status: 302, error: "redirect" });
    expect(calls).toHaveLength(1);
  });

  it("reports an error status", async () => {
    const { request } = fakeRequest({ status: 500 });
    await expect(
      sendWebhook(INPUT, {
        resolve: () => Promise.resolve([PUBLIC]),
        request,
      })
    ).resolves.toEqual({ ok: false, status: 500, error: "http_status" });
  });

  it("reports a failed lookup", async () => {
    const { request } = fakeRequest({ status: 200 });
    for (const resolve of [
      () => Promise.reject(new Error("ENOTFOUND")),
      () => Promise.resolve([]),
    ]) {
      await expect(sendWebhook(INPUT, { resolve, request })).resolves.toEqual({
        ok: false,
        error: "dns_failed",
      });
    }
  });

  it("reports a connection error without its details", async () => {
    const { request } = fakeRequest({ error: true });
    await expect(
      sendWebhook(INPUT, {
        resolve: () => Promise.resolve([PUBLIC]),
        request,
      })
    ).resolves.toEqual({ ok: false, error: "connection_failed" });
  });

  it("gives up on a receiver that never answers", async () => {
    const { request } = fakeRequest({});
    await expect(
      sendWebhook(INPUT, {
        resolve: () => Promise.resolve([PUBLIC]),
        request,
        timeoutMs: 5,
      })
    ).resolves.toEqual({ ok: false, error: "timeout" });
  });

  it("gives up on a lookup that never answers", async () => {
    const { request } = fakeRequest({ status: 200 });
    await expect(
      sendWebhook(INPUT, {
        resolve: () => new Promise(() => undefined),
        request,
        timeoutMs: 5,
      })
    ).resolves.toEqual({ ok: false, error: "timeout" });
  });
});
