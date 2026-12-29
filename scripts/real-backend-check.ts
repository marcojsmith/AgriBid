/**
 * Runs the hottest auction and lot queries against a real, non-production
 * backend and prints what each cost. Run with bun:
 *
 *   bun run test:real-backend
 *
 * It tests the functions that are deployed there, so push yours to that backend
 * first (see AGENTS.md). It only calls public queries, signed out, and
 * needs no keys.
 *
 * Environment (bun loads .env.local):
 *   CONVEX_DEPLOYMENT, VITE_CONVEX_URL   the Cloud dev deployment
 *   REAL_BACKEND_URL                     instead: a local throwaway backend
 */
import { resolveTarget, runChecks } from "./lib/realBackend";

/** Entry point. */
async function main(): Promise<void> {
  const results = await runChecks(resolveTarget(process.env));
  for (const { path, status, ms, bytes, error } of results) {
    const figures =
      status === "ok"
        ? `${String(ms)} ms  ${String(bytes)} bytes`
        : (error ?? "no sale or lot to ask about");
    console.log(`${status.padEnd(7)} ${path}  ${figures}`);
  }
  console.log(
    "Documents read is not in the query response; see the deployment's function logs."
  );
  const skipped = results.filter((r) => r.status === "skipped").length;
  if (skipped > 0) {
    console.warn(`${String(skipped)} skipped: not verified, seed the backend.`);
  }
  if (results.some((r) => r.status === "failed")) process.exitCode = 1;
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
