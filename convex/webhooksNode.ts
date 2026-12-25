"use node";

/** The Node action that sends a queued webhook (ADR 0053). */

import { v } from "convex/values";

import { internal } from "./_generated/api";
import { internalAction } from "./_generated/server";
import { sendWebhook, type SendResult } from "./lib/webhookSend";

/** Sends one attempt of a delivery and records the result. */
export const deliver = internalAction({
  args: { deliveryId: v.id("webhookDeliveries") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const job = await ctx.runMutation(internal.webhooks.claimDelivery, args);
    if (!job) return null;
    let result: SendResult | { ok: false; error: "send_failed" };
    try {
      result = await sendWebhook(job);
    } catch (error) {
      console.error(`Webhook ${job.eventId} could not be sent`, error);
      result = { ok: false, error: "send_failed" };
    }
    await ctx.runMutation(internal.webhooks.recordDelivery, {
      ...args,
      ...result,
    });
    return null;
  },
});
