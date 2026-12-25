"use node";

/**
 * Sends one signed webhook. The host is resolved here, every address is
 * checked, and the connection goes to a checked address, so a name cannot
 * answer differently between the check and the send. Redirects are never
 * followed and the reply body is never read.
 */

import { createHmac } from "node:crypto";
import { lookup } from "node:dns/promises";
import { request as httpsRequest } from "node:https";
import { isIP } from "node:net";

import { isPublicIp, webhookUrlProblem } from "./webhookTarget";

/** One send, from connecting to the status line. */
const SEND_TIMEOUT_MS = 10_000;

/** What to send and where. */
export interface SendInput {
  url: string;
  body: string;
  secret: string;
  eventId: string;
  eventType: string;
}

/** The network, replaceable in tests. */
export interface SendDeps {
  resolve?: (host: string) => Promise<{ address: string; family: number }[]>;
  request?: typeof httpsRequest;
  now?: () => number;
  timeoutMs?: number;
}

/** How a send ended. `error` is a fixed code, never the receiver's words. */
export interface SendResult {
  ok: boolean;
  status?: number;
  error?:
    | "blocked_url"
    | "blocked_address"
    | "dns_failed"
    | "connection_failed"
    | "timeout"
    | "redirect"
    | "http_status";
}

/**
 * The signature of a body sent at a time: hex HMAC-SHA256 of
 * `<timestamp>.<body>`.
 *
 * @param secret - The endpoint's signing secret
 * @param timestamp - Seconds since the epoch, as sent
 * @param body - The exact body
 * @returns The signature
 */
function sign(secret: string, timestamp: string, body: string): string {
  return createHmac("sha256", secret)
    .update(`${timestamp}.${body}`)
    .digest("hex");
}

/**
 * Posts a signed event to an endpoint.
 *
 * @param input - The event and endpoint
 * @param deps - The network (tests only)
 * @returns How it ended; this never throws for a network failure
 */
export async function sendWebhook(
  input: SendInput,
  deps: SendDeps = {}
): Promise<SendResult> {
  if (webhookUrlProblem(input.url) !== null) {
    return { ok: false, error: "blocked_url" };
  }
  const {
    resolve = (host: string) => lookup(host, { all: true }),
    request = httpsRequest,
    now = Date.now,
    timeoutMs = SEND_TIMEOUT_MS,
  } = deps;
  const url = new URL(input.url);
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const isAddress = isIP(host) !== 0;

  const deadline = new AbortController();
  const timer = setTimeout(() => {
    deadline.abort();
  }, timeoutMs);
  const timedOut = () => deadline.signal.aborted;
  try {
    let address = host;
    if (!isAddress) {
      let found: { address: string; family: number }[];
      try {
        found = await Promise.race([
          resolve(host),
          new Promise<never>((_, reject) => {
            deadline.signal.addEventListener("abort", () => {
              reject(new Error("timeout"));
            });
          }),
        ]);
      } catch {
        return {
          ok: false,
          error: timedOut() ? "timeout" : "dns_failed",
        };
      }
      if (found.length === 0) return { ok: false, error: "dns_failed" };
      // IPv4 first: the backend's network may have no IPv6 route.
      address = (found.find((entry) => entry.family === 4) ?? found[0]).address;
      if (!found.every((entry) => isPublicIp(entry.address))) {
        return { ok: false, error: "blocked_address" };
      }
    }

    const timestamp = String(Math.floor(now() / 1000));
    return await new Promise<SendResult>((done) => {
      const req = request(
        {
          method: "POST",
          host: address,
          port: Number(url.port || 443),
          path: `${url.pathname}${url.search}`,
          // The certificate is still checked against the name.
          servername: isAddress ? undefined : host,
          agent: false,
          signal: deadline.signal,
          headers: {
            Host: url.host,
            "Content-Type": "application/json",
            "Content-Length": Buffer.byteLength(input.body),
            "User-Agent": "AgriBid-Webhooks/1",
            "X-AgriBid-Event": input.eventType,
            "X-AgriBid-Delivery": input.eventId,
            "X-AgriBid-Timestamp": timestamp,
            "X-AgriBid-Signature": `v1=${sign(input.secret, timestamp, input.body)}`,
          },
        },
        (response) => {
          const status = response.statusCode ?? 0;
          response.destroy();
          if (status >= 200 && status < 300) done({ ok: true, status });
          else {
            done({
              ok: false,
              status,
              error: status >= 300 && status < 400 ? "redirect" : "http_status",
            });
          }
        }
      );
      req.on("error", () => {
        done({
          ok: false,
          error: timedOut() ? "timeout" : "connection_failed",
        });
      });
      req.end(input.body);
    });
  } finally {
    clearTimeout(timer);
  }
}
