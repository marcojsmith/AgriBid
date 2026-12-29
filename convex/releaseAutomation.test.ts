// @vitest-environment node
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

import {
  checksState,
  parseNotes,
  REQUIRED_CHECKS,
  shouldRelease,
} from "../scripts/lib/releaseAutomation";
import type { Pending } from "../scripts/lib/releaseAutomation";
import { compileRelease, parseFragment } from "../scripts/lib/releaseCompile";
import { buildReleaseNotes } from "../scripts/lib/releaseNotes";

const pending = (overrides: Partial<Pending> = {}): Pending => ({
  bump: "patch",
  urgent: false,
  ageHours: 1,
  ...overrides,
});

const decide = (
  fragments: Pending[],
  openReleasePrs: string[] = [],
  force = false
) => shouldRelease({ fragments, openReleasePrs, force });

describe("shouldRelease", () => {
  it.each<[string, Pending[], RegExp]>([
    ["5 fragments", Array.from({ length: 5 }, () => pending()), /5 fragments/],
    ["a minor after a day", [pending({ bump: "minor", ageHours: 24 })], /24/],
    ["a major after a day", [pending({ bump: "major", ageHours: 25 })], /24/],
    ["3 days", [pending(), pending({ ageHours: 72 })], /3 days/],
    ["release: now", [pending({ urgent: true, ageHours: 0 })], /now/],
  ])("releases for %s", (_name, fragments, reason) => {
    const result = decide(fragments);

    expect(result.release).toBe(true);
    expect(result.reason).toMatch(reason);
  });

  it("waits until a rule is met", () => {
    const fragments = [
      pending({ ageHours: 71 }),
      pending({ bump: "minor", ageHours: 23 }),
      pending(),
      pending(),
    ];

    expect(decide(fragments).release).toBe(false);
    expect(decide(fragments, [], true).release).toBe(true);
  });

  it("skips while a release pull request is open, even when forced", () => {
    const result = decide(
      [pending({ urgent: true })],
      ["release/v1.0.0"],
      true
    );

    expect(result).toEqual({
      release: false,
      reason: "A release pull request is open: release/v1.0.0",
    });
  });

  it("skips without fragments, even when forced", () => {
    expect(decide([], [], true).release).toBe(false);
  });

  it("reads release: now and rejects other values", () => {
    const text = (value: string) =>
      `---\nbump: patch\nrelease: ${value}\n---\n- **Fix.** A.\n`;

    expect(parseFragment(text("now"), "a.md").urgent).toBe(true);
    expect(() => parseFragment(text("soon"), "a.md")).toThrow('"now"');
  });

  it("runs from the command line, ageing fragments by their commit", () => {
    const root = mkdtempSync(path.join(tmpdir(), "auto-"));
    mkdirSync(path.join(root, "docs/changelog.d"), { recursive: true });
    writeFileSync(
      path.join(root, "docs/changelog.d/a.md"),
      "---\nbump: patch\n---\n- **Fix.** A.\n"
    );
    const when = new Date(Date.now() - 80 * 3600 * 1000).toISOString();
    const git = (...args: string[]) =>
      execFileSync(
        "git",
        ["-c", "user.name=t", "-c", "user.email=t@t", ...args],
        {
          cwd: root,
          env: { ...process.env, GIT_COMMITTER_DATE: when },
        }
      );
    git("init", "-q");
    git("add", "-A");
    git("commit", "-qm", "add");
    const output = path.join(root, "out");

    execFileSync(
      process.execPath,
      [path.resolve("scripts/should-release.ts")],
      {
        cwd: root,
        env: { ...process.env, GITHUB_OUTPUT: output, OPEN_RELEASE_PRS: "" },
      }
    );

    expect(readFileSync(output, "utf8")).toContain(
      "release=true\nreason=The oldest fragment"
    );
  });
});

describe("Claude's notes", () => {
  const raw = (extra: object = {}) =>
    JSON.stringify({
      highlights: "Lots load faster.\nThanks @someone.",
      entries: [{ file: "docs/changelog.d/a.md", group: "Performance" }],
      ...extra,
    });

  it.each([
    "",
    "not json",
    "null",
    "{}",
    JSON.stringify({ highlights: "See [this](x)." }),
    JSON.stringify({ highlights: "x".repeat(601) }),
  ])("falls back to the plain list for %j", (text) => {
    expect(parseNotes(text)).toBeNull();
  });

  it("flattens text and ignores a raise without a reason", () => {
    const notes = parseNotes(raw({ bump: "major" }));

    expect(notes?.highlights).toBe("Lots load faster. Thanks @\u200bsomeone.");
    expect(notes?.raise).toBeNull();
  });

  const release = (bump: string, extra: object) => {
    const root = mkdtempSync(path.join(tmpdir(), "notes-"));
    mkdirSync(path.join(root, "docs/changelog.d"), { recursive: true });
    mkdirSync(path.join(root, "docs/decisions"), { recursive: true });
    writeFileSync(
      path.join(root, "package.json"),
      '{\n  "version": "1.2.3"\n}\n'
    );
    writeFileSync(
      path.join(root, "docs/CHANGELOG.md"),
      "# Changelog\n\n## Earlier releases\n\n- **Old (v1.2.3).** Kept.\n"
    );
    writeFileSync(
      path.join(root, "docs/changelog.d/a.md"),
      "---\nbump: patch\n---\n- **Faster.** A.\n  - **Upgrade notes.**\n    - Run it.\n"
    );
    writeFileSync(
      path.join(root, "docs/changelog.d/b.md"),
      `---\nbump: ${bump}\n---\n- **Other.** B.\n`
    );
    const result = compileRelease(
      root,
      "2026-12-29",
      [],
      parseNotes(raw(extra))
    );
    const changelog = readFileSync(
      path.join(root, "docs/CHANGELOG.md"),
      "utf8"
    );
    return { result, changelog };
  };

  it("groups the entries and publishes the whole section", () => {
    const { result, changelog } = release("patch", {
      bump: "minor",
      bumpReason: "b.md adds a screen.",
    });

    expect(result.version).toBe("1.3.0");
    expect(result.raised?.reason).toBe("b.md adds a screen.");
    const notes = buildReleaseNotes(changelog, "1.3.0", "o/r");
    expect(notes).toMatch(
      /^\*\*Highlights\.\*\* Lots[\s\S]*### Fixes\n\n- \*\*Other \(v1\.3\.0\)\.\*\* B\.\n\n### Performance\n\n- \*\*Faster[\s\S]*## Upgrade notes\n\n- Run it\./
    );
    expect(notes).not.toContain("Old");
  });

  it("never lowers the bump", () => {
    const { result } = release("major", {
      bump: "minor",
      bumpReason: "Smaller.",
    });

    expect(result.version).toBe("2.0.0");
    expect(result.raised).toBeNull();
  });
});

describe("checksState", () => {
  const all = REQUIRED_CHECKS.map((name) => ({ name, bucket: "pass" }));

  it("passes only when every required check passed", () => {
    expect(checksState([...all, { name: "Vercel", bucket: "fail" }])).toBe(
      "pass"
    );
    expect(checksState(all.slice(1))).toBe("pending");
    expect(checksState([])).toBe("pending");
    expect(
      checksState([...all.slice(1), { name: "Lint", bucket: "cancel" }])
    ).toBe("fail");
  });
});
