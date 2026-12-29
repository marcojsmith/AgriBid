/**
 * Turn the changelog fragments and draft ADRs that pull requests add into a
 * version, a changelog section and ADR numbers.
 *
 * Pull requests never pick these themselves, so two of them cannot pick the
 * same one. `scripts/compile-changelog.ts` runs this after they merge.
 */
import {
  existsSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";

import { groupedSection } from "./releaseAutomation.ts";
import type { ReleaseNotesInput } from "./releaseAutomation.ts";
import { buildReleaseNotes, parseVersion } from "./releaseNotes.ts";

export const FRAGMENT_DIR = "docs/changelog.d";
export const ADR_DIR = "docs/decisions";
const CHANGELOG = "docs/CHANGELOG.md";
const BUMPS = ["patch", "minor", "major"] as const;

export type Bump = (typeof BUMPS)[number];

export interface Fragment {
  bump: Bump;
  /** Whether the front matter says `release: now`. */
  urgent: boolean;
  /** The changelog bullets, without the front matter. */
  body: string;
}

export interface CompileResult {
  /** The new version, or null when there were no fragments. */
  version: string | null;
  /** Draft ADRs that were given a number. */
  adrs: { from: string; to: string }[];
  /** Why the bump is higher than the fragments asked for, or null. */
  raised: { bump: Bump; reason: string } | null;
}

/**
 * Whether a repository path is a changelog fragment.
 *
 * @param file - Path relative to the repository root, with "/" separators
 * @returns True for `docs/changelog.d/*.md`, apart from the README
 */
export function isFragment(file: string): boolean {
  return (
    /^docs\/changelog\.d\/[^/]+\.md$/.test(file) && !file.endsWith("/README.md")
  );
}

/**
 * Read one draft ADR's slug and title.
 *
 * @param text - Contents of the file
 * @param file - Path relative to the repository root
 * @returns The slug from the name and the title from the first line
 * @throws When the name or the first line is not as `adr:new` writes them
 */
export function parseDraft(
  text: string,
  file: string
): { slug: string; title: string } {
  const slug = /^docs\/decisions\/draft-([a-z0-9]+(?:-[a-z0-9]+)*)\.md$/.exec(
    file
  )?.[1];
  if (!slug) {
    throw new Error(
      `${file}: name a draft ADR draft-<slug>.md, in lower-case words joined by hyphens`
    );
  }
  const title = /^\uFEFF?# DRAFT - (.+?)\r?$/m.exec(text.split("\n")[0])?.[1];
  if (!title) {
    throw new Error(`${file}: the first line must be "# DRAFT - Title"`);
  }
  return { slug, title };
}

/**
 * Read one changelog fragment.
 *
 * @param text - Contents of the file
 * @param file - Name used in error messages
 * @returns The bump, urgency and changelog bullets
 * @throws When the front matter or the entry is not in the expected form
 */
export function parseFragment(text: string, file: string): Fragment {
  const match = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(
    text.replace(/\r\n/g, "\n")
  );
  if (!match) {
    throw new Error(
      `${file}: start with front matter, "---", "bump: patch|minor|major", "---"`
    );
  }
  const value = /^bump:[ \t]*(\S+)[ \t]*$/m.exec(match[1])?.[1];
  const bump = BUMPS.find((name) => name === value);
  if (!bump) {
    throw new Error(`${file}: "bump" must be patch, minor or major`);
  }

  const release = /^release:[ \t]*(.*?)[ \t]*$/m.exec(match[1])?.[1];
  if (release !== undefined && release !== "now") {
    throw new Error(`${file}: "release" can only be "now"; otherwise omit it`);
  }

  const body = match[2].trim();
  const lines = body.split("\n");
  if (!lines[0].startsWith("- **")) {
    throw new Error(`${file}: the entry must start "- **What changed.** ..."`);
  }
  for (const line of lines) {
    if (line.trim() === "" || /^\s/.test(line)) continue;
    const title = /^- \*\*(.+?)\*\*/.exec(line)?.[1];
    if (!title) {
      throw new Error(
        `${file}: each top-level line must be a "- **Title.** ..." bullet; indent the rest`
      );
    }
    if (/\bv\d+\.\d+\.\d+/.test(title)) {
      throw new Error(
        `${file}: leave the version out of the title; it is added at release`
      );
    }
  }
  return { bump, urgent: release === "now", body };
}

/**
 * The version that follows `current` for the largest of the bumps.
 *
 * @param current - Version without the "v"
 * @param bumps - The bumps asked for; at least one
 * @returns The new version
 */
export function nextVersion(current: string, bumps: Bump[]): string {
  const [major, minor, patch] = current.split(".").map(Number);
  if (bumps.includes("major")) return `${String(major + 1)}.0.0`;
  if (bumps.includes("minor")) {
    return `${String(major)}.${String(minor + 1)}.0`;
  }
  return `${String(major)}.${String(minor)}.${String(patch + 1)}`;
}

/**
 * Put the version in each bullet's bold title, ahead of any issue reference:
 * `(part of #1)` becomes `(vX.Y.Z, part of #1)`.
 *
 * @param body - Bullets from a fragment
 * @param version - Version without the "v"
 * @returns The bullets, ready for the changelog
 */
export function addVersion(body: string, version: string): string {
  return body.replace(/^- \*\*(.+?)\*\*/gm, (_match: string, title: string) => {
    const end = /[.!?]$/.exec(title)?.[0] ?? "";
    let text = title.slice(0, title.length - end.length).trimEnd();
    let reference = "";
    const group = /\(([^()]*#\d+[^()]*)\)$/.exec(text);
    if (group) {
      text = text.slice(0, group.index).trimEnd();
      reference = `, ${group[1]}`;
    }
    return `- **${text} (v${version}${reference})${end}**`;
  });
}

/**
 * Insert a release section above the older ones.
 *
 * @param changelog - Contents of `docs/CHANGELOG.md`
 * @param section - Heading and entries, with "\n" line endings
 * @returns The new contents, with the file's own line endings
 */
function prependSection(changelog: string, section: string): string {
  const eol = changelog.includes("\r\n") ? "\r\n" : "\n";
  // The heading and instructions from before releases had their own sections.
  const text = changelog
    .replace(/\r\n/g, "\n")
    .replace(
      /^Each new entry is one bullet[\s\S]*?upgrade notes\.$/m,
      "Don't edit this file: add a fragment in [`changelog.d/`](changelog.d/README.md).\nSee [Releases](../CONTRIBUTING.md#releases)."
    )
    .replace(/^## Unreleased$/m, "## Earlier releases");
  const at = text.search(/^## /m);
  const before = at === -1 ? `${text.trimEnd()}\n\n` : text.slice(0, at);
  const after = at === -1 ? "" : `\n${text.slice(at)}`;
  return `${before}${section}\n${after}`.replace(/\n/g, eol);
}

/**
 * Give each draft ADR the next free number.
 *
 * @param root - Repository root
 * @returns The renames, in the order numbered (by file name)
 */
function numberDrafts(
  root: string
): { from: string; to: string; slug: string; number: string }[] {
  const names = readdirSync(path.join(root, ADR_DIR)).sort();
  const highest = Math.max(
    0,
    ...names.map((name) => Number(/^(\d{4})-/.exec(name)?.[1] ?? 0))
  );
  return names
    .flatMap((name) => /^draft-(.+)\.md$/.exec(name)?.[1] ?? [])
    .map((slug, index) => {
      const number = String(highest + index + 1).padStart(4, "0");
      return {
        from: `${ADR_DIR}/draft-${slug}.md`,
        to: `${ADR_DIR}/${number}-${slug}.md`,
        slug,
        number,
      };
    });
}

/**
 * Add rows to the ADR index, below its last row.
 *
 * @param readme - Contents of `docs/decisions/README.md`
 * @param rows - Table rows
 * @returns The new contents
 * @throws When the index table is missing
 */
function addIndexRows(readme: string, rows: string[]): string {
  const eol = readme.includes("\r\n") ? "\r\n" : "\n";
  const lines = readme.split(/\r?\n/);
  const last = lines.reduce(
    (found, line, index) => (/^\| \d{4} /.test(line) ? index : found),
    -1
  );
  if (last === -1) {
    throw new Error(`${ADR_DIR}/README.md has no index table to add to`);
  }
  lines.splice(last + 1, 0, ...rows);
  return lines.join(eol);
}

/**
 * Compile the fragments and drafts in a repository, in place. Everything is
 * checked before anything is written.
 *
 * @param root - Repository root
 * @param date - Release date, `YYYY-MM-DD`
 * @param textFiles - Files whose references to draft ADRs are updated,
 * relative to the root with "/" separators
 * @param notes - Highlights and grouping, or null for the plain list
 * @returns What was released and renumbered
 */
export function compileRelease(
  root: string,
  date: string,
  textFiles: string[],
  notes: ReleaseNotesInput | null = null
): CompileResult {
  const read = (file: string) => readFileSync(path.join(root, file), "utf8");
  const changed = new Map<string, string>();
  const current = (file: string) => changed.get(file) ?? read(file);

  const drafts = numberDrafts(root);
  const titles = drafts.map(({ from }) => parseDraft(read(from), from).title);
  const fragmentDir = path.join(root, FRAGMENT_DIR);
  const fragmentFiles = (
    existsSync(fragmentDir) ? readdirSync(fragmentDir).sort() : []
  )
    .map((name) => `${FRAGMENT_DIR}/${name}`)
    .filter(isFragment);

  if (drafts.length > 0) {
    const files = new Set([
      ...textFiles.filter((file) => existsSync(path.join(root, file))),
      ...drafts.map((draft) => draft.from),
      ...fragmentFiles,
    ]);
    for (const file of files) {
      const before = read(file);
      let after = before;
      for (const { slug, number } of drafts) {
        // Slugs are letters, digits and hyphens, so safe in a pattern.
        after = after
          .replace(
            new RegExp(`(?<![\\w-])draft-${slug}\\.md`, "g"),
            `${number}-${slug}.md`
          )
          .replace(
            new RegExp(`ADR draft-${slug}(?![\\w-])`, "g"),
            `ADR ${number}`
          );
      }
      if (after !== before) changed.set(file, after);
    }
  }

  const rows: string[] = [];
  for (const [index, { from, number, slug }] of drafts.entries()) {
    const title = titles[index];
    const text = current(from).replace(/^\uFEFF?# DRAFT - /, `# ${number} - `);
    changed.set(from, text);
    const dated = /^Date: (\d{4}-\d{2}-\d{2})/m.exec(text)?.[1] ?? date;
    rows.push(`| ${number} | [${title}](${number}-${slug}.md) | ${dated} |`);
  }
  if (rows.length > 0) {
    const index = `${ADR_DIR}/README.md`;
    changed.set(index, addIndexRows(current(index), rows));
  }

  let version: string | null = null;
  let raised: CompileResult["raised"] = null;
  if (fragmentFiles.length > 0) {
    const fragments = fragmentFiles.map((file) =>
      parseFragment(current(file), file)
    );
    const packageJson = current("package.json");
    const bumps = fragments.map((fragment) => fragment.bump);
    const highest = Math.max(...bumps.map((bump) => BUMPS.indexOf(bump)));
    // A raise can only add to the fragments' bumps, never lower them.
    if (notes?.raise && BUMPS.indexOf(notes.raise.bump) > highest) {
      raised = notes.raise;
      bumps.push(raised.bump);
    }
    const released = nextVersion(parseVersion(packageJson), bumps);
    const versioned = fragments.map((fragment, index) => ({
      file: fragmentFiles[index],
      bump: fragment.bump,
      text: addVersion(fragment.body, released),
    }));
    const entries = notes
      ? groupedSection(notes, versioned)
      : versioned.map((entry) => entry.text).join("\n\n");
    const changelog = prependSection(
      current(CHANGELOG),
      `## v${released} - ${date}\n\n${entries}`
    );
    // Fails here, not in the Release workflow, when the notes cannot be built.
    buildReleaseNotes(changelog, released, "owner/repo");
    changed.set(CHANGELOG, changelog);
    changed.set(
      "package.json",
      packageJson.replace(/^( {2}"version": ")[^"]*"/m, `$1${released}"`)
    );
    version = released;
  }

  for (const [file, text] of changed) {
    writeFileSync(path.join(root, file), text);
  }
  for (const { from, to } of drafts) {
    writeFileSync(path.join(root, to), read(from));
    rmSync(path.join(root, from));
  }
  for (const file of fragmentFiles) rmSync(path.join(root, file));

  return {
    version,
    adrs: drafts.map(({ from, to }) => ({ from, to })),
    raised,
  };
}

/**
 * The text of a new draft ADR, in the format in `docs/decisions/README.md`.
 *
 * @param slug - Lower-case words joined by hyphens
 * @param date - `YYYY-MM-DD`
 * @returns Markdown for `docs/decisions/draft-<slug>.md`
 * @throws When the slug is not usable as a file name
 */
export function draftAdr(slug: string, date: string): string {
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug)) {
    throw new Error(
      "Use lower-case words joined by hyphens: bun run adr:new my-decision"
    );
  }
  const words = slug.replace(/-/g, " ");
  const title = words.charAt(0).toUpperCase() + words.slice(1);
  return `# DRAFT - ${title}

Date: ${date} | Status: Accepted

## Context

Why a decision was needed.

## Decision

What we chose.

## Consequences

What follows, good and bad.
`;
}

/**
 * A date in the machine's own time zone.
 *
 * @param now - The moment
 * @returns `YYYY-MM-DD`
 */
export function localDate(now: Date): string {
  const two = (value: number) => String(value).padStart(2, "0");
  return `${String(now.getFullYear())}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
}
