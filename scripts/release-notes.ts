/**
 * Write the release notes for the version in `package.json` to a file.
 *
 * Run from the repository root by `.github/workflows/release.yml`:
 * `node scripts/release-notes.ts <output-file>`. It needs no installed packages.
 */
import { readFileSync, writeFileSync } from "node:fs";

import { buildReleaseNotes, parseVersion } from "./lib/releaseNotes.ts";

const output = process.argv[2];

try {
  if (!output) throw new Error("usage: release-notes.ts <output-file>");
  const version = parseVersion(readFileSync("package.json", "utf8"));
  const notes = buildReleaseNotes(
    readFileSync("docs/CHANGELOG.md", "utf8"),
    version,
    process.env.GITHUB_REPOSITORY ?? "marcojsmith/AgriBid"
  );
  writeFileSync(output, notes);
  console.log(`Wrote the notes for v${version}`);
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
