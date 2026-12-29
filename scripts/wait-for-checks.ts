/**
 * Wait until the required checks of a pull request have finished:
 * `node scripts/wait-for-checks.ts <pr-url>`. Fails when one fails, or after 45
 * minutes.
 */
import { spawnSync } from "node:child_process";
import { setTimeout } from "node:timers/promises";

import { checksState } from "./lib/releaseAutomation.ts";

const POLL_SECONDS = 30;
const ATTEMPTS = 90;

const pr = process.argv[2];
let state = "pending";
for (let attempt = 0; attempt < ATTEMPTS && state === "pending"; attempt++) {
  await setTimeout(POLL_SECONDS * 1000);
  // `gh` exits non-zero while checks are pending, or before any exist.
  const { stdout } = spawnSync(
    "gh",
    ["pr", "checks", pr, "--json", "name,bucket"],
    { encoding: "utf8" }
  );
  state = stdout.trim()
    ? checksState(JSON.parse(stdout) as { name: string; bucket: string }[])
    : "pending";
}
console.log(`Required checks: ${state}`);
if (state !== "pass") process.exitCode = 1;
