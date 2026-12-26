/**
 * The one way to raise a webhook event (ADR 0053). Raising only queues:
 * payloads are built and sent after the mutation, so nothing here can fail a
 * bid, a settlement or a payment.
 */

import type { ObjectType } from "convex/values";

import { internal } from "../_generated/api";
import type { MutationCtx } from "../_generated/server";
import type { webhookEventArgs } from "./webhookValidators";

/** Waits before the retries, so a send is tried six times over about 8.5 h. */
export const WEBHOOK_RETRY_DELAYS_MS = [
  60_000,
  5 * 60_000,
  30 * 60_000,
  2 * 60 * 60_000,
  6 * 60 * 60_000,
] as const;

/**
 * Queues an event for the configured endpoints. Does nothing, beyond one read,
 * when there are none. An error is logged and never reaches the caller.
 *
 * @param ctx - Mutation context
 * @param event - What happened
 */
export async function emitWebhook(
  ctx: MutationCtx,
  event: ObjectType<typeof webhookEventArgs>
): Promise<void> {
  try {
    const endpoint = await ctx.db
      .query("webhookEndpoints")
      .withIndex("by_revokedAt", (q) => q.eq("revokedAt", undefined))
      .first();
    if (!endpoint) return;
    await ctx.scheduler.runAfter(0, internal.webhooks.fanOut, event);
  } catch (error) {
    console.error(`Could not queue the ${event.type} webhook`, error);
  }
}
