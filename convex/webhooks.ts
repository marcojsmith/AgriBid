/**
 * Webhook endpoints and the delivery queue (ADR 0053). Admins create, list and
 * revoke endpoints. A signing secret is shown once and stored encrypted. The
 * send itself is `webhooksNode.deliver`.
 */

import { ConvexError, v, type ObjectType } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import {
  action,
  internalMutation,
  mutation,
  query,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import { logAudit } from "./admin_utils";
import { requireAdmin } from "./lib/auth";
import { publicCatalogueSaleTitle } from "./lib/catalogueSaleCopy";
import { decryptPII, encryptPII } from "./lib/encryption";
import { publicLotCheck } from "./lib/lotVisibility";
import { randomSecret } from "./lib/secrets";
import { WEBHOOK_RETRY_DELAYS_MS } from "./lib/webhookEvents";
import { webhookUrlProblem } from "./lib/webhookTarget";
import {
  webhookEventArgs,
  webhookEventTypeValidator,
  webhookFailureReasonValidator,
  DELIVERY_RETENTION_MS,
  WEBHOOK_FAILURE_REASONS,
} from "./lib/webhookValidators";

const MAX_ACTIVE_ENDPOINTS = 10;
const LIST_CAP = 100;
const MAX_ATTEMPTS = WEBHOOK_RETRY_DELAYS_MS.length + 1;
/** When to close off a last attempt that never reported back. */
const GIVE_UP_CHECK_MS = 60_000;
/** Delivery records are pruned this many at a time. */
const PRUNE_BATCH = 50;

/**
 * The endpoints that have not been revoked.
 *
 * @param ctx - Query or mutation context
 * @returns At most {@link MAX_ACTIVE_ENDPOINTS}
 */
async function activeEndpoints(
  ctx: QueryCtx
): Promise<Doc<"webhookEndpoints">[]> {
  return await ctx.db
    .query("webhookEndpoints")
    .withIndex("by_revokedAt", (q) => q.eq("revokedAt", undefined))
    .take(MAX_ACTIVE_ENDPOINTS);
}

/** Stores a new endpoint, after checking the caller. */
export const insertEndpoint = internalMutation({
  args: {
    url: v.string(),
    events: v.array(webhookEventTypeValidator),
    secretEncrypted: v.string(),
  },
  returns: v.id("webhookEndpoints"),
  handler: async (ctx, args) => {
    const admin = await requireAdmin(ctx);
    const problem = webhookUrlProblem(args.url);
    if (problem) throw new ConvexError(problem);
    const events = [...new Set(args.events)];
    if (events.length === 0) {
      throw new ConvexError("Choose at least one event.");
    }
    if ((await activeEndpoints(ctx)).length >= MAX_ACTIVE_ENDPOINTS) {
      throw new ConvexError(
        `The limit is ${String(MAX_ACTIVE_ENDPOINTS)} active endpoints. Revoke one first.`
      );
    }
    const endpointId = await ctx.db.insert("webhookEndpoints", {
      url: args.url,
      events,
      secretEncrypted: args.secretEncrypted,
      createdBy: admin.userId ?? admin._id,
      createdAt: Date.now(),
    });
    await logAudit(ctx, {
      action: "CREATE_WEBHOOK",
      targetType: "webhookEndpoint",
      targetId: endpointId,
      // The query string can carry the receiver's own token.
      details: `${new URL(args.url).hostname}: ${events.join(", ")}`,
    });
    return endpointId;
  },
});

/** Admin: adds an endpoint. The returned `secret` is never available again. */
export const createWebhookEndpoint = action({
  args: { url: v.string(), events: v.array(webhookEventTypeValidator) },
  returns: v.object({
    endpointId: v.id("webhookEndpoints"),
    secret: v.string(),
  }),
  handler: async (ctx, args) => {
    const secret = randomSecret("whsec_");
    const secretEncrypted = await encryptPII(secret);
    if (!secretEncrypted) throw new ConvexError("Could not store the secret.");
    const endpointId: Id<"webhookEndpoints"> = await ctx.runMutation(
      internal.webhooks.insertEndpoint,
      { url: args.url, events: args.events, secretEncrypted }
    );
    return { endpointId, secret };
  },
});

/**
 * Admin: every active endpoint and the newest revoked ones, newest first,
 * without their secrets.
 */
export const listWebhookEndpoints = query({
  args: {},
  returns: v.array(
    v.object({
      endpointId: v.id("webhookEndpoints"),
      url: v.string(),
      events: v.array(webhookEventTypeValidator),
      createdAt: v.number(),
      revokedAt: v.union(v.number(), v.null()),
    })
  ),
  handler: async (ctx) => {
    await requireAdmin(ctx);
    // Read apart, so revoked rows can never push an active one off the list.
    const revoked = await ctx.db
      .query("webhookEndpoints")
      .withIndex("by_revokedAt", (q) => q.gt("revokedAt", 0))
      .order("desc")
      .take(LIST_CAP);
    const rows = [...(await activeEndpoints(ctx)), ...revoked].sort(
      (a, b) => b._creationTime - a._creationTime
    );
    return rows.map((row) => ({
      endpointId: row._id,
      url: row.url,
      events: row.events,
      createdAt: row.createdAt,
      revokedAt: row.revokedAt ?? null,
    }));
  },
});

/**
 * How a delivery stands. A pending one that has had a result is waiting for
 * its next attempt.
 *
 * @param row - The delivery
 * @returns The state
 */
function deliveryState(row: Doc<"webhookDeliveries">) {
  if (row.status !== "pending") return row.status;
  return row.lastStatus === undefined && row.lastError === undefined
    ? ("sending" as const)
    : ("retrying" as const);
}

/**
 * Admin: the newest delivery of each active endpoint. No payload, event id or
 * stored error text is returned: only the reasons on the allow-list.
 */
export const listLastDeliveries = query({
  args: {},
  returns: v.array(
    v.object({
      endpointId: v.id("webhookEndpoints"),
      last: v.union(
        v.null(),
        v.object({
          state: v.union(
            v.literal("sending"),
            v.literal("retrying"),
            v.literal("delivered"),
            v.literal("failed"),
            v.literal("cancelled")
          ),
          at: v.number(),
          httpStatus: v.union(v.number(), v.null()),
          reason: v.union(webhookFailureReasonValidator, v.null()),
        })
      ),
    })
  ),
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const endpoints = await activeEndpoints(ctx);
    return await Promise.all(
      endpoints.map(async (endpoint) => {
        const row = await ctx.db
          .query("webhookDeliveries")
          .withIndex("by_endpointId", (q) => q.eq("endpointId", endpoint._id))
          .order("desc")
          .first();
        return {
          endpointId: endpoint._id,
          last: row && {
            state: deliveryState(row),
            at: row.lastAttemptAt ?? row._creationTime,
            httpStatus: row.lastStatus ?? null,
            reason:
              WEBHOOK_FAILURE_REASONS.find((code) => code === row.lastError) ??
              null,
          },
        };
      })
    );
  },
});

/** Admin: stops an endpoint at once, including queued retries. */
export const revokeWebhookEndpoint = mutation({
  args: { endpointId: v.id("webhookEndpoints") },
  returns: v.null(),
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    const row = await ctx.db.get("webhookEndpoints", args.endpointId);
    if (!row) throw new ConvexError("Endpoint not found.");
    if (row.revokedAt !== undefined) return null;
    await ctx.db.patch("webhookEndpoints", row._id, { revokedAt: Date.now() });
    await logAudit(ctx, {
      action: "REVOKE_WEBHOOK",
      targetType: "webhookEndpoint",
      targetId: row._id,
      details: new URL(row.url).hostname,
    });
    return null;
  },
});

type WebhookEvent = ObjectType<typeof webhookEventArgs>;

/**
 * The public facts of an event, judged when called, so a lot hidden since is
 * not sent. Nothing about any person goes in.
 *
 * @param ctx - Mutation context
 * @param event - The event
 * @returns The payload data, or null when it may not be sent
 */
async function eventData(
  ctx: MutationCtx,
  event: WebhookEvent
): Promise<Record<string, unknown> | null> {
  if (event.type === "sale.published") {
    const sale = event.saleId && (await ctx.db.get("auctions", event.saleId));
    if (!sale || sale.status === "draft") return null;
    return {
      saleId: sale._id,
      title: publicCatalogueSaleTitle(sale),
      startTime: sale.startTime,
      endTime: sale.endTime,
    };
  }
  const lot = event.lotId && (await ctx.db.get("lots", event.lotId));
  if (!lot || !(await publicLotCheck(ctx)(lot))) return null;
  const ids = {
    lotId: lot._id,
    saleId: lot.auctionId ?? null,
    lotNumber: lot.lotNumber ?? null,
  };
  return event.type === "lot.sold"
    ? {
        ...ids,
        title: lot.title,
        soldPrice: event.soldPrice,
        soldAt: event.occurredAt,
      }
    : { ...ids, confirmedAt: event.occurredAt };
}

/** Queues one delivery per endpoint that asked for the event. */
export const fanOut = internalMutation({
  args: webhookEventArgs,
  returns: v.null(),
  handler: async (ctx, event) => {
    const old = await ctx.db
      .query("webhookDeliveries")
      .withIndex("by_creation_time", (q) =>
        q.lt("_creationTime", Date.now() - DELIVERY_RETENTION_MS)
      )
      .take(PRUNE_BATCH);
    for (const row of old) {
      await ctx.db.delete("webhookDeliveries", row._id);
    }

    const endpoints = (await activeEndpoints(ctx)).filter((endpoint) =>
      endpoint.events.includes(event.type)
    );
    if (endpoints.length === 0) return null;
    const data = await eventData(ctx, event);
    if (!data) return null;

    const resource = String(event.saleId ?? event.lotId);
    const eventId = `${event.type}:${resource}:${String(event.occurredAt)}`;
    const body = JSON.stringify({
      id: eventId,
      type: event.type,
      createdAt: event.occurredAt,
      data,
    });
    for (const endpoint of endpoints) {
      const deliveryId = await ctx.db.insert("webhookDeliveries", {
        ...event,
        endpointId: endpoint._id,
        eventId,
        body,
        status: "pending",
        attempts: 0,
      });
      await ctx.scheduler.runAfter(0, internal.webhooksNode.deliver, {
        deliveryId,
      });
    }
    return null;
  },
});

/**
 * Takes the next attempt of a delivery and, before anything is sent, queues
 * the one after it: an attempt that dies is still followed by a retry.
 */
export const claimDelivery = internalMutation({
  args: { deliveryId: v.id("webhookDeliveries") },
  returns: v.union(
    v.null(),
    v.object({
      url: v.string(),
      secret: v.string(),
      body: v.string(),
      eventId: v.string(),
      eventType: webhookEventTypeValidator,
    })
  ),
  handler: async (ctx, args) => {
    const row = await ctx.db.get("webhookDeliveries", args.deliveryId);
    if (row?.status !== "pending") return null;
    const end = async (status: "failed" | "cancelled") => {
      await ctx.db.patch("webhookDeliveries", row._id, { status });
      return null;
    };
    const endpoint = await ctx.db.get("webhookEndpoints", row.endpointId);
    if (!endpoint || endpoint.revokedAt !== undefined) {
      return await end("cancelled");
    }
    if (!(await eventData(ctx, row))) return await end("cancelled");
    if (row.attempts >= MAX_ATTEMPTS) return await end("failed");

    const secret = await decryptPII(endpoint.secretEncrypted);
    if (!secret) return await end("failed");
    await ctx.db.patch("webhookDeliveries", row._id, {
      attempts: row.attempts + 1,
    });
    const [wait = GIVE_UP_CHECK_MS] = WEBHOOK_RETRY_DELAYS_MS.slice(
      row.attempts
    );
    await ctx.scheduler.runAfter(wait, internal.webhooksNode.deliver, args);
    return {
      url: endpoint.url,
      secret,
      body: row.body,
      eventId: row.eventId,
      eventType: row.type,
    };
  },
});

/** Records how an attempt ended. */
export const recordDelivery = internalMutation({
  args: {
    deliveryId: v.id("webhookDeliveries"),
    ok: v.boolean(),
    status: v.optional(v.number()),
    error: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const row = await ctx.db.get("webhookDeliveries", args.deliveryId);
    if (row?.status !== "pending") return null;
    const next = args.ok
      ? "delivered"
      : row.attempts >= MAX_ATTEMPTS
        ? "failed"
        : "pending";
    await ctx.db.patch("webhookDeliveries", row._id, {
      status: next,
      lastStatus: args.status,
      lastError: args.error,
      lastAttemptAt: Date.now(),
    });
    if (next === "failed") {
      console.warn(
        `Webhook ${row.eventId} to endpoint ${row.endpointId} failed: ${String(args.error)}`
      );
    }
    return null;
  },
});
