import { ConvexError } from "convex/values";

import { RATE_LIMITED_CODE } from "../../convex/constants";

/** A write the server refused because it came too often. */
export interface RateLimitRefusal {
  /** What to tell the person. */
  message: string;
  /** How long until the same call can work. */
  retryAfterMs: number;
}

/**
 * Reads a per-user write limit refusal (convex/lib/rateLimit).
 *
 * @param error - What a mutation rejected with
 * @returns The refusal, or null for any other error
 */
export function getRateLimit(error: unknown): RateLimitRefusal | null {
  if (!(error instanceof ConvexError)) return null;
  const data: unknown = error.data;
  if (typeof data !== "object" || data === null) return null;
  if (!("code" in data) || data.code !== RATE_LIMITED_CODE) return null;
  if (!("message" in data) || typeof data.message !== "string") return null;
  if (!("retryAfterMs" in data) || typeof data.retryAfterMs !== "number") {
    return null;
  }
  return { message: data.message, retryAfterMs: data.retryAfterMs };
}
