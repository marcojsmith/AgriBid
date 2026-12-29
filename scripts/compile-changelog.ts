/**
 * Set the version, write the changelog section and number the draft ADRs for
 * everything merged since the last release.
 *
 * Run from the repository root with `bun run release:compile`, on a `release/`
 * branch off the latest `main`. See CONTRIBUTING.md, "Releases".
 */
import { execFileSync } from "node:child_process";

import { compileRelease, localDate } from "./lib/releaseCompile.ts";

try {
  const textFiles = execFileSync(
    "git",
    ["ls-files", "-z", "--", "*.md", "*.ts", "*.tsx"],
    { encoding: "utf8" }
  )
    .split("\0")
    .filter(Boolean);
  const { version, adrs } = compileRelease(
    process.cwd(),
    localDate(new Date()),
    textFiles
  );
  for (const { from, to } of adrs) console.log(`Numbered ${from} -> ${to}`);
  console.log(
    version
      ? `Compiled v${version}`
      : "No changelog fragments; the version is unchanged."
  );
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
