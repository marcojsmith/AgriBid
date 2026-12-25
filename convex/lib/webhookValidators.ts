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
