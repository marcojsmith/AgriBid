/**
 * Set the version, write the changelog section and number the draft ADRs for
 * everything merged since the last release.
 *
 * The Auto release workflow runs this; by hand, run `bun run release:compile`
 * on a `release/` branch off the latest `main`. See CONTRIBUTING.md,
 * "Releases". Optional environment: `RELEASE_NOTES`, the JSON Claude returned;
 * `RELEASE_PR_BODY`, a file to write the pull request text to.
 */
import { execFileSync } from "node:child_process";
import { appendFileSync, writeFileSync } from "node:fs";

import { parseNotes } from "./lib/releaseAutomation.ts";
import { compileRelease, localDate } from "./lib/releaseCompile.ts";

try {
  const textFiles = execFileSync(
    "git",
    ["ls-files", "-z", "--", "*.md", "*.ts", "*.tsx"],
    { encoding: "utf8" }
  )
    .split("\0")
    .filter(Boolean);
  const notes = parseNotes(process.env.RELEASE_NOTES ?? "");
  const { version, adrs, raised } = compileRelease(
    process.cwd(),
    localDate(new Date()),
    textFiles,
    notes
  );
  for (const { from, to } of adrs) console.log(`Numbered ${from} -> ${to}`);
  console.log(
    version
      ? `Compiled v${version}`
      : "No changelog fragments; the version is unchanged."
  );
  if (process.env.GITHUB_OUTPUT && version) {
    appendFileSync(process.env.GITHUB_OUTPUT, `version=${version}\n`);
  }
  if (process.env.RELEASE_PR_BODY) {
    const body = [
      "Automatic release, compiled from the pending changelog fragments.",
      notes
        ? `**Highlights.** ${notes.highlights}`
        : "Claude's notes were not available, so the entries are listed as written.",
    ];
    if (raised) {
      body.push(`Bump raised to **${raised.bump}**: ${raised.reason}`);
    }
    writeFileSync(process.env.RELEASE_PR_BODY, `${body.join("\n\n")}\n`);
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
