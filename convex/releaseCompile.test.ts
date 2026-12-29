// @vitest-environment node
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { checkPullRequest } from "../scripts/lib/releaseCheck";
import type { PullRequest } from "../scripts/lib/releaseCheck";
import {
  addVersion,
  compileRelease,
  draftAdr,
  localDate,
  nextVersion,
  parseFragment,
} from "../scripts/lib/releaseCompile";
import { buildReleaseNotes } from "../scripts/lib/releaseNotes";

const PACKAGE = '{\n  "name": "app",\n  "version": "0.9.3"\n}\n';
const CHANGELOG =
  "# Changelog\n\nIntro.\n\n## Unreleased\n\n- **Old (v0.9.3).** Kept.\n";
const INDEX =
  "# ADRs\n\n| #    | Title | Date |\n| ---- | ----- | ---- |\n| 0007 | [Seven](0007-seven.md) | undated |\n\n## Template\n";

const fragment = (bump: string, entry: string) =>
  `---\nbump: ${bump}\n---\n\n${entry}\n`;

/**
 * Write a repository with the given files added to the usual ones.
 *
 * @param files - Contents by path, overriding the defaults
 * @returns The repository root
 */
function repo(files: Record<string, string> = {}): string {
  const root = mkdtempSync(path.join(tmpdir(), "release-"));
  const all = {
    "package.json": PACKAGE,
    "docs/CHANGELOG.md": CHANGELOG,
    "docs/decisions/README.md": INDEX,
    "docs/decisions/0007-seven.md": "# 0007 - Seven\n",
    "docs/changelog.d/README.md": "How to write a fragment.\n",
    ...files,
  };
  for (const [file, text] of Object.entries(all)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), text);
  }
  return root;
}

const read = (root: string, file: string) =>
  readFileSync(path.join(root, file), "utf8");

describe("parseFragment", () => {
  it("reads the bump and the bullets, with either line ending", () => {
    expect(
      parseFragment(
        fragment("minor", "- **New.** Text.").replace(/\n/g, "\r\n"),
        "a.md"
      )
    ).toEqual({ bump: "minor", urgent: false, body: "- **New.** Text." });
  });

  it.each([
    ["no front matter", "- **New.** Text.", "front matter"],
    ["an unknown bump", fragment("huge", "- **New.** Text."), '"bump"'],
    ["no bullet", fragment("patch", "Text."), "must start"],
    ["a loose line", fragment("patch", "- **New.** A.\nB."), "top-level"],
    ["a version", fragment("patch", "- **New (v1.2.3).** A."), "version out"],
  ])("rejects %s", (_name, text, message) => {
    expect(() => parseFragment(text, "a.md")).toThrow(message);
  });
});

describe("versions", () => {
  it("takes the highest bump", () => {
    expect(nextVersion("0.9.3", ["patch", "patch"])).toBe("0.9.4");
    expect(nextVersion("0.9.3", ["patch", "minor"])).toBe("0.10.0");
    expect(nextVersion("0.9.3", ["minor", "major", "patch"])).toBe("1.0.0");
  });

  it("goes in the title, ahead of an issue reference", () => {
    expect(addVersion("- **New (part of #5).** A (b).", "1.0.0")).toBe(
      "- **New (v1.0.0, part of #5).** A (b)."
    );
    expect(addVersion("- **New (dark mode)** A.", "1.0.0")).toBe(
      "- **New (dark mode) (v1.0.0)** A."
    );
  });
});

describe("compileRelease", () => {
  it("releases several fragments as one section with the highest bump", () => {
    const root = repo({
      "docs/changelog.d/a.md": fragment("patch", "- **Fix.** A."),
      "docs/changelog.d/b.md": fragment(
        "minor",
        "- **Feature (#2).** B.\n  - **Upgrade notes.**\n    - Run it."
      ),
    });

    expect(compileRelease(root, "2026-12-29", []).version).toBe("0.10.0");

    expect(read(root, "package.json")).toContain('"version": "0.10.0"');
    const changelog = read(root, "docs/CHANGELOG.md");
    expect(changelog).toBe(
      "# Changelog\n\nIntro.\n\n## v0.10.0 - 2026-12-29\n\n" +
        "- **Fix (v0.10.0).** A.\n\n" +
        "- **Feature (v0.10.0, #2).** B.\n  - **Upgrade notes.**\n    - Run it.\n" +
        "\n## Earlier releases\n\n- **Old (v0.9.3).** Kept.\n"
    );
    const notes = buildReleaseNotes(changelog, "0.10.0", "o/r");
    expect(notes).toContain("## Upgrade notes\n\n- Run it.");
    expect(notes).not.toContain("Old");
    expect(readdirSync(path.join(root, "docs/changelog.d"))).toEqual([
      "README.md",
    ]);
  });

  it("changes nothing without fragments or drafts", () => {
    const root = repo();

    expect(compileRelease(root, "2026-12-29", [])).toEqual({
      version: null,
      adrs: [],
      raised: null,
    });
    expect(read(root, "package.json")).toBe(PACKAGE);
    expect(read(root, "docs/CHANGELOG.md")).toBe(CHANGELOG);
  });

  it("writes nothing when a fragment is wrong", () => {
    const root = repo({
      "docs/changelog.d/a.md": "no front matter",
      "docs/decisions/draft-new.md": draftAdr("new", "2026-12-28"),
    });

    expect(() => compileRelease(root, "2026-12-29", [])).toThrow("front");
    expect(existsSync(path.join(root, "docs/decisions/draft-new.md"))).toBe(
      true
    );
    expect(read(root, "docs/decisions/README.md")).toBe(INDEX);
  });

  it("numbers drafts after the highest ADR and fixes links to them", () => {
    const root = repo({
      "docs/decisions/draft-b.md": draftAdr("b", "2026-12-28"),
      "docs/decisions/draft-a-thing.md": `${draftAdr("a-thing", "2026-12-28")}See [b](draft-b.md).\n`,
      "docs/LESSONS.md":
        "Why: ADR draft-b, [a](decisions/draft-a-thing.md), my-draft-b.md.\n",
      "docs/changelog.d/a.md": fragment(
        "patch",
        "- **New.** See [ADR](decisions/draft-b.md)."
      ),
    });

    const result = compileRelease(root, "2026-12-29", ["docs/LESSONS.md"]);

    expect(result.adrs.map((adr) => adr.to)).toEqual([
      "docs/decisions/0008-a-thing.md",
      "docs/decisions/0009-b.md",
    ]);
    expect(read(root, "docs/decisions/0008-a-thing.md")).toMatch(
      /^# 0008 - A thing\n[\s\S]*See \[b\]\(0009-b\.md\)\./
    );
    expect(read(root, "docs/LESSONS.md")).toBe(
      "Why: ADR 0009, [a](decisions/0008-a-thing.md), my-draft-b.md.\n"
    );
    expect(read(root, "docs/CHANGELOG.md")).toContain("decisions/0009-b.md");
    expect(read(root, "docs/decisions/README.md")).toContain(
      "undated |\n| 0008 | [A thing](0008-a-thing.md) | 2026-12-28 |\n| 0009 | [B](0009-b.md) | 2026-12-28 |\n"
    );
    expect(existsSync(path.join(root, "docs/decisions/draft-b.md"))).toBe(
      false
    );
  });

  it.each([
    ["docs/decisions/draft-new.md", "# 0008 - Kept number\n"],
    ["docs/decisions/draft-new.md", "## Title\n"],
    ["docs/decisions/draft-a(b.md", "# DRAFT - A\n"],
  ])("rejects %s starting %j", (file, text) => {
    const root = repo({ [file]: text });

    expect(() => compileRelease(root, "2026-12-29", [])).toThrow(file);
    expect(read(root, file)).toBe(text);
  });

  it("replaces the old instructions at the top of the changelog", () => {
    const root = repo({
      "docs/CHANGELOG.md": `# Changelog\n\nEach new entry is one bullet with the\nversion, for upgrade notes.\n\n## Unreleased\n`,
      "docs/changelog.d/a.md": fragment("patch", "- **Fix.** A."),
    });

    compileRelease(root, "2026-12-29", []);

    expect(read(root, "docs/CHANGELOG.md")).toMatch(
      /^# Changelog\n\nDon't edit this file[^\n]*\n[^\n]*\n\n## v0\.9\.4/
    );
  });

  it("numbers drafts without releasing when there are no fragments", () => {
    const root = repo({
      "docs/decisions/draft-new.md": draftAdr("new", "2026-12-28"),
    });

    expect(compileRelease(root, "2026-12-29", []).version).toBeNull();
    expect(existsSync(path.join(root, "docs/decisions/0008-new.md"))).toBe(
      true
    );
  });

  it("runs from the command line in a git repository", () => {
    const root = repo({
      "docs/changelog.d/a.md": fragment("patch", "- **Fix.** A."),
    });
    execFileSync("git", ["init", "-q"], { cwd: root });

    const output = execFileSync(
      process.execPath,
      [path.resolve("scripts/compile-changelog.ts")],
      { cwd: root, encoding: "utf8" }
    );

    expect(output).toContain("Compiled v0.9.4");
  });
});

describe("new ADRs", () => {
  it("rejects a slug that is not a file name", () => {
    expect(() => draftAdr("Not A Slug", "2026-12-29")).toThrow("adr:new");
  });

  it("dates in local time", () => {
    expect(localDate(new Date(2027, 0, 5, 23, 59))).toBe("2027-01-05");
  });
});

describe("checkPullRequest", () => {
  const added = (file: string) => ({ status: "A", path: file });
  const check = (overrides: Partial<PullRequest>) =>
    checkPullRequest({
      changes: [added("src/App.tsx"), added("docs/changelog.d/x.md")],
      basePackageJson: PACKAGE,
      headPackageJson: PACKAGE,
      headRef: "feature/x",
      fromFork: false,
      author: "someone",
      labels: [],
      readFile: () => fragment("patch", "- **Fix.** A."),
      ...overrides,
    });
  const bumped = PACKAGE.replace("0.9.3", "0.9.4");

  it("passes a change with one fragment and a draft ADR", () => {
    expect(
      check({
        readFile: (file) =>
          file.includes("decisions")
            ? "# DRAFT - X\n"
            : fragment("patch", "- **Fix.** A."),
        changes: [
          added("src/App.tsx"),
          added("docs/changelog.d/x.md"),
          added("docs/decisions/draft-x.md"),
        ],
      })
    ).toEqual([]);
  });

  it("rejects a hand-made version, changelog edit and ADR number", () => {
    const errors = check({
      headPackageJson: bumped,
      changes: [
        { status: "M", path: "docs/CHANGELOG.md" },
        added("docs/decisions/0008-x.md"),
      ],
    });

    expect(errors).toHaveLength(3);
    expect(errors.join("\n")).toMatch(/version.*CHANGELOG.*ADR number/s);
  });

  it("allows renaming an existing ADR", () => {
    expect(
      check({
        changes: [
          { status: "D", path: "docs/decisions/0007-seven.md" },
          added("docs/decisions/0007-sevens.md"),
        ],
      })
    ).toEqual([]);
  });

  it("asks for exactly one fragment, and checks it", () => {
    expect(check({ changes: [added("src/App.tsx")] })[0]).toContain(
      "docs/changelog.d/<branch-slug>.md"
    );
    expect(
      check({
        changes: [
          added("docs/changelog.d/x.md"),
          added("docs/changelog.d/y.md"),
        ],
      })[0]
    ).toContain("one changelog fragment");
    expect(check({ readFile: () => "nope" })[0]).toContain("front matter");
  });

  it("checks drafts, and guards other pull requests' fragments", () => {
    const own = added("docs/changelog.d/x.md");

    expect(
      check({
        changes: [own, added("docs/decisions/draft-x.md")],
        readFile: (file) =>
          file.includes("decisions")
            ? "# 0007 - X\n"
            : fragment("patch", "- **Fix.** A."),
      })[0]
    ).toContain("# DRAFT - Title");
    expect(
      check({ changes: [own, { status: "M", path: "docs/changelog.d/y.md" }] })
    ).toEqual([]);
    expect(
      check({
        changes: [
          added("src/App.tsx"),
          { status: "M", path: "docs/changelog.d/y.md" },
        ],
      })[0]
    ).toContain("Add docs/changelog.d/");
    const dropped = [own, { status: "D", path: "docs/changelog.d/y.md" }];
    expect(check({ changes: dropped })[0]).toContain("Restore");
    expect(check({ changes: dropped, labels: ["no-changelog"] })).toEqual([]);
  });

  it.each<[string, Partial<PullRequest>]>([
    [
      "docs, tests and CI",
      {
        changes: [
          added("docs/a.md"),
          added("README.md"),
          added("src/a.test.tsx"),
          added(".github/workflows/ci.yml"),
        ],
      },
    ],
    [
      "the no-changelog label",
      { changes: [added("src/App.tsx")], labels: ["no-changelog"] },
    ],
    ["Dependabot", { changes: [added("bun.lock")], author: "dependabot[bot]" }],
  ])("needs no fragment for %s", (_name, overrides) => {
    expect(check(overrides)).toEqual([]);
  });

  it("lets the release pull request set the version", () => {
    const release = {
      headRef: "release/v0.9.4",
      headPackageJson: bumped,
      changes: [
        { status: "M", path: "docs/CHANGELOG.md" },
        { status: "D", path: "docs/changelog.d/x.md" },
        added("docs/decisions/0008-x.md"),
      ],
    };

    expect(check(release)).toEqual([]);
    expect(check({ ...release, fromFork: true })).not.toEqual([]);
    expect(
      check({
        ...release,
        headPackageJson: '{"version":"0.9.4","name":"other"}',
        changes: [added("docs/changelog.d/x.md")],
      })
    ).toHaveLength(2);
  });
});
