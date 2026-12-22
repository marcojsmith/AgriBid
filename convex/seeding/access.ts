import type { MutationCtx } from "../_generated/server";
import { getCallerRole } from "../lib/auth";

/**
 * How a destructive seed operation was authorised.
 */
export type DestructiveAccessPath = "admin" | "secret" | "dev";

/**
 * Enforces that destructive operations are permitted only for admin callers,
 * when a valid SEED_SECRET is provided, or in local development with an explicit opt-in.
 *
 * IMPORTANT: Preview deployments (VERCEL_ENV=preview) are NOT trusted. Admin auth or
 * SEED_SECRET is required in every environment except local dev with ALLOW_DEV_SEED=true.
 *
 * @param ctx - Mutation context used to determine the caller's role for access validation.
 * @returns The access path used ("admin" | "secret" | "dev") for audit logging.
 * @throws Error if the caller is not authorized and no valid secret or dev opt-in is present.
 */
export async function checkDestructiveAccess(
  ctx: MutationCtx
): Promise<DestructiveAccessPath> {
  const nodeEnv = process.env.NODE_ENV;
  const role = await getCallerRole(ctx);
  const isAdmin = role === "admin";

  if (isAdmin) {
    return "admin";
  }

  const allowDevSeed = process.env.ALLOW_DEV_SEED === "true";
  const isDev = nodeEnv === "development";

  if (isDev && allowDevSeed) {
    return "dev";
  }

  throw new Error(
    "Unauthorized: Destructive seed operations require admin authentication, " +
      "a valid SEED_SECRET, or local development with ALLOW_DEV_SEED=true. " +
      `Current environment: NODE_ENV=${nodeEnv ?? "undefined"}, ` +
      `ALLOW_DEV_SEED=${allowDevSeed ? "true" : "false"}.`
  );
}
