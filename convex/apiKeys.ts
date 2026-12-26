/**
 * Keys for the read API (ADR 0053). Admins create, list and revoke them. A key
 * is shown once, when it is made; only its hash is stored.
 */

import { ConvexError, v } from "convex/values";

import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { action, internalMutation, mutation, query } from "./_generated/server";
import { logAudit } from "./admin_utils";
import { MS_PER_HOUR, RATE_LIMITED_CODE } from "./constants";
import { requireAdmin } from "./lib/auth";
import { enforceRateLimit } from "./lib/rateLimit";
import { randomSecret, sha256Hex } from "./lib/secrets";

const KEY_PREFIX = "abk_";
/** Characters of a key kept to tell keys apart in a list. */
const SHOWN_PREFIX_LENGTH = 8;
const MAX_ACTIVE_KEYS = 50;
const MAX_NAME_LENGTH = 80;
const LIST_CAP = 200;

/** Stores a new key's hash, after checking the caller. */
export const insertApiKey = internalMutation({
  args: { name: v.string(), keyHash: v.string(), prefix: v.string() },
  returns: v.id("apiKeys"),
  handler: async (ctx, args) => {
    const admin = await requireAdmin(ctx);
    const name = args.name.trim();
    if (name === "" || name.length > MAX_NAME_LENGTH) {
      throw new ConvexError(
        `The name must be 1 to ${String(MAX_NAME_LENGTH)} characters.`
      );
    }
    const active = await ctx.db
      .query("apiKeys")
      .withIndex("by_revokedAt", (q) => q.eq("revokedAt", undefined))
      .take(MAX_ACTIVE_KEYS);
    if (active.length >= MAX_ACTIVE_KEYS) {
      throw new ConvexError(
        `The limit is ${String(MAX_ACTIVE_KEYS)} active keys. Revoke one first.`
      );
    }
    const keyId = await ctx.db.insert("apiKeys", {
      name,
      keyHash: args.keyHash,
      prefix: args.prefix,
      createdBy: admin.userId ?? admin._id,
      createdAt: Date.now(),
    });
    await logAudit(ctx, {
      action: "CREATE_API_KEY",
      targetType: "apiKey",
      targetId: keyId,
      details: name,
    });
    return keyId;
  },
});

/** Admin: makes a key. The returned `key` is never available again. */
export const createApiKey = action({
  args: { name: v.string() },
  returns: v.object({ keyId: v.id("apiKeys"), key: v.string() }),
  handler: async (ctx, args) => {
    const key = randomSecret(KEY_PREFIX);
    const keyId: Id<"apiKeys"> = await ctx.runMutation(
      internal.apiKeys.insertApiKey,
      {
        name: args.name,
        keyHash: await sha256Hex(key),
        prefix: key.slice(0, SHOWN_PREFIX_LENGTH),
      }
    );
    return { keyId, key };
  },
});

/**
 * Admin: every active key and the newest revoked ones, newest first, without
 * their hashes.
 */
export const listApiKeys = query({
  args: {},
  returns: v.array(
    v.object({
      keyId: v.id("apiKeys"),
      name: v.string(),
      prefix: v.string(),
      createdAt: v.number(),
      /** Updated at most hourly. */
      lastUsedAt: v.union(v.number(), v.null()),
      revokedAt: v.union(v.number(), v.null()),
    })
  ),
  handler: async (ctx) => {
    await requireAdmin(ctx);
    // Read apart, so revoked rows can never push an active one off the list.
    const active = await ctx.db
      .query("apiKeys")
      .withIndex("by_revokedAt", (q) => q.eq("revokedAt", undefined))
      .take(MAX_ACTIVE_KEYS);
    const revoked = await ctx.db
      .query("apiKeys")
      .withIndex("by_revokedAt", (q) => q.gt("revokedAt", 0))
      .order("desc")
      .take(LIST_CAP);
    const rows = [...active, ...revoked].sort(
      (a, b) => b._creationTime - a._creationTime
    );
    return rows.map((row) => ({
      keyId: row._id,
      name: row.name,
      prefix: row.prefix,
      createdAt: row.createdAt,
      lastUsedAt: row.lastUsedAt ?? null,
      revokedAt: row.revokedAt ?? null,
    }));
  },
});

/** Admin: stops a key at once. Revoking again changes nothing. */
export const revokeApiKey = mutation({
  args: { keyId: v.id("apiKeys") },
  returns: v.null(),
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    const row = await ctx.db.get("apiKeys", args.keyId);
    if (!row) throw new ConvexError("Key not found.");
    if (row.revokedAt !== undefined) return null;
    await ctx.db.patch("apiKeys", row._id, { revokedAt: Date.now() });
    await logAudit(ctx, {
      action: "REVOKE_API_KEY",
      targetType: "apiKey",
      targetId: row._id,
      details: row.name,
    });
    return null;
  },
});

/**
 * Checks a request's key and counts the request against its limit.
 */
export const authoriseRequest = internalMutation({
  // The hash, not the key: the dashboard shows function arguments.
  args: { keyHash: v.string() },
  returns: v.union(
    v.object({ status: v.literal("ok") }),
    v.object({ status: v.literal("unauthorised") }),
    v.object({ status: v.literal("limited"), retryAfterMs: v.number() })
  ),
  handler: async (ctx, args) => {
    const unauthorised = { status: "unauthorised" as const };
    const row = await ctx.db
      .query("apiKeys")
      .withIndex("by_keyHash", (q) => q.eq("keyHash", args.keyHash))
      .unique();
    if (!row || row.revokedAt !== undefined) return unauthorised;

    try {
      await enforceRateLimit(ctx, `apiKey:${row._id}`, "public_api");
    } catch (error) {
      // A refusal writes nothing, so it is safe to answer instead of throwing.
      if (error instanceof ConvexError) {
        const data = error.data as { code?: string; retryAfterMs?: number };
        if (data.code === RATE_LIMITED_CODE) {
          return {
            status: "limited" as const,
            retryAfterMs: data.retryAfterMs ?? 0,
          };
        }
      }
      throw error;
    }

    const now = Date.now();
    if (now - (row.lastUsedAt ?? 0) >= MS_PER_HOUR) {
      await ctx.db.patch("apiKeys", row._id, { lastUsedAt: now });
    }
    return { status: "ok" as const };
  },
});
