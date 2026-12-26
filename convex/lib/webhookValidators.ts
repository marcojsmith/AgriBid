/**
 * The shapes of webhook events (ADR 0053). Kept free of the generated API, as
 * the schema imports it.
 */

import { v, type Infer } from "convex/values";

export const webhookEventTypeValidator = v.union(
  v.literal("sale.published"),
  v.literal("lot.sold"),
  v.literal("payment.confirmed")
);

/** An event a webhook endpoint can ask for. */
export type WebhookEventType = Infer<typeof webhookEventTypeValidator>;

/** What happened, as the triggering mutation knows it. */
export const webhookEventArgs = {
  type: webhookEventTypeValidator,
  occurredAt: v.number(),
  /** For `sale.published`. */
  saleId: v.optional(v.id("auctions")),
  /** For `lot.sold` and `payment.confirmed`. */
  lotId: v.optional(v.id("lots")),
  /** For `lot.sold`: the hammer price. */
  soldPrice: v.optional(v.number()),
};

/** Delivery records are kept this long. */
export const DELIVERY_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

/** Why an attempt failed: the sender's own codes, never a receiver's words. */
export const WEBHOOK_FAILURE_REASONS = [
  "blocked_url",
  "blocked_address",
  "dns_failed",
  "connection_failed",
  "timeout",
  "redirect",
  "http_status",
  "send_failed",
] as const;

/** A failure code an admin may be shown. */
export type WebhookFailureReason = (typeof WEBHOOK_FAILURE_REASONS)[number];

export const webhookFailureReasonValidator = v.union(
  ...WEBHOOK_FAILURE_REASONS.map((reason) => v.literal(reason))
);
