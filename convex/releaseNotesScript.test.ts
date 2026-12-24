// @vitest-environment node
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { buildReleaseNotes, parseVersion } from "../scripts/lib/releaseNotes";

const REPO = "owner/repo";

const CHANGELOG = `# Changelog

Intro that mentions v9.9.9 (v9.9.9).

## Unreleased

- **Newest thing (v0.80.1, part of #1).** Body of 80.1.
- **Eight one (v0.8.1).** Body of 8.1, which follows (v0.80.1).
  - **Owed ops.** Run \`a:b\` once.
  - **Upgrade notes.** Set \`NEW_SETTING\`.
    - Then run \`x:backfill\` ([runbook](runbooks/x.md)).
  - **Deviations.** None.
- **Second of 80.1 (v0.80.1, follow-up).** More, see [ADR](decisions/0001.md), [site](https://example.com) and [top](#unreleased).

## 2026-10

- Cleanup bundle (v0.60.1): header sign-in returns.
- **Dependency updates (v0.62.5 to v0.62.7, #408).** jsdom.
- **Old last one (v0.1.0).** The last section.
`;

/**
 * Notes for a version of the sample changelog.
 *
 * @param version - Version without the "v"
 * @returns The release notes
 */
function notes(version: string): string {
  return buildReleaseNotes(CHANGELOG, version, REPO);
}

describe("parseVersion", () => {
  it("reads the version from package.json", () => {
    expect(parseVersion('{"version":"1.2.3"}')).toBe("1.2.3");
  });

  it.each(['{"version":"1.2"}', '{"version":"1.2.3; rm -rf /"}', "{}", "[]"])(
    "rejects %s",
    (json) => {
      expect(() => parseVersion(json)).toThrow(/version/);
    }
  );
});

describe("buildReleaseNotes", () => {
  it("takes every entry of a version and nothing else", () => {
    const result = notes("0.80.1");
    expect(result).toContain("Newest thing");
    expect(result).toContain("Second of 80.1");
    expect(result).not.toContain("Eight one");
    expect(result).not.toContain("Cleanup bundle");
    expect(result).not.toContain("2026-10");
  });

  it("does not mix up versions that share a prefix", () => {
    const result = notes("0.8.1");
    expect(result).toContain("Eight one");
    expect(result).not.toContain("Newest thing");
    expect(() => notes("0.8.10")).toThrow(/no entry/);
    expect(() => notes("0.60.10")).toThrow(/no entry/);
  });

  it("reads the last entry and an entry without a bold title", () => {
    expect(notes("0.1.0")).toContain("The last section.");
    expect(notes("0.60.1")).toContain("header sign-in returns.");
  });

  it("matches a version inside a range", () => {
    expect(notes("0.62.6")).toContain("Dependency updates");
    expect(() => notes("0.62.8")).toThrow(/no entry/);
  });

  it("puts upgrade notes under their own heading", () => {
    const [changes, upgrade] = notes("0.8.1").split("## Upgrade notes");
    expect(changes).toContain("**Owed ops.**");
    expect(changes).toContain("**Deviations.**");
    expect(changes).not.toContain("NEW_SETTING");
    expect(upgrade).toContain("- Set `NEW_SETTING`.");
    expect(upgrade).toContain("- Then run `x:backfill`");
    expect(upgrade).not.toContain("Deviations");
  });

  it("leaves the heading out when there are no upgrade notes", () => {
    expect(notes("0.80.1")).not.toContain("## Upgrade notes");
  });

  it("points relative links at the tagged files", () => {
    const result = notes("0.80.1");
    expect(result).toContain(
      "[ADR](https://github.com/owner/repo/blob/v0.80.1/docs/decisions/0001.md)"
    );
    expect(result).toContain("[site](https://example.com)");
    expect(result).toContain("[top](#unreleased)");
  });

  it("works with CRLF line endings", () => {
    const crlf = CHANGELOG.replace(/\n/g, "\r\n");
    expect(buildReleaseNotes(crlf, "0.8.1", REPO)).toBe(notes("0.8.1"));
  });

  it("fails when the version has no entry", () => {
    expect(() => notes("9.9.9")).toThrow(
      "docs/CHANGELOG.md has no entry for v9.9.9"
    );
  });

  it.each(["- **(v2.0.0).**", "- **(v2.0.0, #5).**\n\n"])(
    "fails when the entry is empty: %j",
    (entry) => {
      expect(() => buildReleaseNotes(entry, "2.0.0", REPO)).toThrow(
        "docs/CHANGELOG.md entry for v2.0.0 is empty"
      );
    }
  );
});

describe("release-notes script", () => {
  const script = path.resolve(
    import.meta.dirname,
    "../scripts/release-notes.ts"
  );

  /**
   * Run the script in a scratch project.
   *
   * @param changelog - Contents of docs/CHANGELOG.md
   * @returns The script's stdout and the notes file it wrote
   */
  function run(changelog: string): { stdout: string; written: string } {
    const root = mkdtempSync(path.join(tmpdir(), "release-notes-"));
    mkdirSync(path.join(root, "docs"));
    writeFileSync(path.join(root, "package.json"), '{"version":"2.0.0"}');
    writeFileSync(path.join(root, "docs", "CHANGELOG.md"), changelog);
    const out = path.join(root, "notes.md");
    const stdout = execFileSync(process.execPath, [script, out], {
      cwd: root,
      encoding: "utf8",
      stdio: "pipe",
      env: { ...process.env, GITHUB_REPOSITORY: REPO },
    });
    return { stdout, written: readFileSync(out, "utf8") };
  }

  it("writes the notes file", () => {
    const { written } = run("- **Two (v2.0.0).** Body.\n");
    expect(written).toContain("Body.");
  });

  it("exits with a clear message when the entry is missing", () => {
    expect(() => run("- **One (v1.0.0).** Body.\n")).toThrow(
      /has no entry for v2\.0\.0/
    );
  });
});
