/**
 * Say whether the pending changelog fragments should be released now.
 *
 * Run from the root of a full clone of `main`. `OPEN_RELEASE_PRS` is a comma
 * separated list of open release branches and `FORCE=true` skips the waiting
 * rules. The answer is printed, and written to `GITHUB_OUTPUT` when set.
 */
import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, readdirSync, readFileSync } from "node:fs";

import { shouldRelease } from "./lib/releaseAutomation.ts";
import {
  FRAGMENT_DIR,
  isFragment,
  parseFragment,
} from "./lib/releaseCompile.ts";

/**
 * Hours since a file was added to the branch.
 *
 * @param file - Path relative to the repository root
 * @returns The age, or 0 for a file not yet committed
 */
function ageHours(file: string): number {
  const added = execFileSync(
    "git",
    [
      "log",
      "--first-parent",
      "--diff-filter=A",
      "-1",
      "--format=%ct",
      "--",
      file,
    ],
    { encoding: "utf8" }
  ).trim();
  return added ? (Date.now() / 1000 - Number(added)) / 3600 : 0;
}

try {
  const files = (existsSync(FRAGMENT_DIR) ? readdirSync(FRAGMENT_DIR) : [])
    .map((name) => `${FRAGMENT_DIR}/${name}`)
    .filter(isFragment);
  const { release, reason } = shouldRelease({
    fragments: files.map((file) => ({
      ...parseFragment(readFileSync(file, "utf8"), file),
      ageHours: ageHours(file),
    })),
    openReleasePrs: (process.env.OPEN_RELEASE_PRS ?? "")
      .split(",")
      .filter(Boolean),
    force: process.env.FORCE === "true",
  });
  console.log(`${release ? "Release" : "Do not release"}: ${reason}`);
  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(
      process.env.GITHUB_OUTPUT,
      `release=${String(release)}\nreason=${reason}\n`
    );
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
