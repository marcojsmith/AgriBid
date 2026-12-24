/**
 * Gives lot photos that have no small versions (imported and older ones) their
 * thumb, small and large WebP copies. Run with bun:
 *
 *   bun scripts/backfill-photo-sizes.ts          (dry run: counts only)
 *   bun scripts/backfill-photo-sizes.ts --apply  (writes)
 *
 * Environment (never printed):
 *   CONVEX_URL        deployment URL (required; VITE_CONVEX_URL is ignored)
 *   CONVEX_ADMIN_KEY  that deployment's admin key
 *
 * It only adds: originals and `images` are never changed. Safe to stop and run
 * again. See docs/runbooks/backfill-photo-sizes.md.
 */
import {
  ConvexAdmin,
  downloadBytes,
  requireEnv,
  safeMessage,
} from "./lib/convexAdmin";
import { runBackfill } from "./lib/photoBackfill";
import { makePhotoSizes } from "./lib/photoSizes";

/** Entry point. */
async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const apply = args.includes("--apply");
  if (args.some((arg) => arg !== "--apply")) {
    throw new Error("Usage: bun scripts/backfill-photo-sizes.ts [--apply]");
  }
  // Required explicitly: bun auto-loads .env.local, whose VITE_CONVEX_URL is a
  // dev deployment and must never silently pair with a production admin key.
  const admin = new ConvexAdmin(
    requireEnv("CONVEX_URL"),
    requireEnv("CONVEX_ADMIN_KEY")
  );
  const totals = await runBackfill({
    backend: admin,
    download: downloadBytes,
    makeSizes: makePhotoSizes,
    apply,
    log: (message) => {
      console.warn(safeMessage(message));
    },
  });
  console.log(JSON.stringify(totals, null, 2));
  if (!apply) console.log("Dry run: nothing written. Re-run with --apply.");
  if (totals.photosFailed > 0) process.exitCode = 1;
}

main().catch((error: unknown) => {
  console.error(safeMessage(error));
  process.exit(1);
});
