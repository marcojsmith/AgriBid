/**
 * Release notes for one version, taken from `docs/CHANGELOG.md`.
 *
 * A version with its own `## vX.Y.Z - date` section is published whole. Older
 * entries are top-level `- ` bullets with the version in the bold title (or in
 * the first bracketed group that names a version). Either way, each
 * `- **Upgrade notes.**` sub-bullet is moved under its own heading.
 */

const VERSION = String.raw`v(\d+\.\d+\.\d+)(?!\.?\d)`;

/**
 * Read a plain `X.Y.Z` version from the text of `package.json`.
 *
 * @param packageJson - Contents of the file
 * @returns The version, without a "v"
 */
export function parseVersion(packageJson: string): string {
  const parsed: unknown = JSON.parse(packageJson);
  const version =
    typeof parsed === "object" && parsed !== null && "version" in parsed
      ? parsed.version
      : undefined;
  if (typeof version !== "string" || !/^\d+\.\d+\.\d+$/.test(version)) {
    throw new Error("package.json needs a version of the form X.Y.Z");
  }
  return version;
}

/**
 * Split a changelog into its top-level bullets, each with its indented lines.
 *
 * @param changelog - Contents of the changelog
 * @returns The entries in file order
 */
function splitEntries(changelog: string): string[][] {
  const entries: string[][] = [];
  let current: string[] | null = null;
  for (const line of changelog.split(/\r?\n/)) {
    if (line.startsWith("- ")) {
      current = [line];
      entries.push(current);
    } else if (line.trim() === "" || /^\s/.test(line)) {
      current?.push(line);
    } else {
      current = null;
    }
  }
  return entries;
}

/**
 * The lines under a version's own heading.
 *
 * @param changelog - Contents of the changelog
 * @param version - Version without the "v"
 * @returns The section's lines without the heading, or null when there is none
 */
function releaseSection(changelog: string, version: string): string[] | null {
  const lines = changelog.split(/\r?\n/);
  const start = lines.findIndex((line) => line.startsWith(`## v${version} - `));
  if (start === -1) return null;
  const end = lines.findIndex(
    (line, index) => index > start && line.startsWith("## ")
  );
  const section = lines.slice(start + 1, end === -1 ? lines.length : end);
  while (section[0]?.trim() === "") section.shift();
  return section;
}

/**
 * Whether an entry's heading names the version, alone or inside an "A to B"
 * range of patch releases.
 *
 * @param firstLine - The entry's bullet line
 * @param version - Version without the "v"
 * @returns True when the entry belongs to the version
 */
function isFor(firstLine: string, version: string): boolean {
  const title = /^- \*\*(.+?)\*\*/.exec(firstLine)?.[1] ?? firstLine;
  const group = [...title.matchAll(/\(([^()]*)\)/g)]
    .map((match) => match[1])
    .find((text) => new RegExp(VERSION).test(text));
  if (group === undefined) return false;

  const named = [...group.matchAll(new RegExp(VERSION, "g"))];
  if (named.some((match) => match[1] === version)) return true;

  const wanted = version.split(".").map(Number);
  const ranges = group.matchAll(new RegExp(`${VERSION} to ${VERSION}`, "g"));
  return [...ranges].some(([, from, to]) => {
    const low = from.split(".").map(Number);
    const high = to.split(".").map(Number);
    return (
      wanted[0] === low[0] &&
      wanted[1] === low[1] &&
      wanted[2] >= low[2] &&
      wanted[2] <= high[2]
    );
  });
}

/**
 * Separate an entry's upgrade notes from the rest of it.
 *
 * @param entry - Lines of one entry
 * @returns The other lines, and the upgrade notes as a flat list
 */
function splitUpgradeNotes(entry: string[]): {
  changes: string[];
  upgrade: string[];
} {
  const changes: string[] = [];
  const upgrade: string[] = [];
  let inNotes = false;
  for (const line of entry) {
    const heading = /^ {2}- \*\*Upgrade notes[.:]?\*\*:?\s*(.*)$/.exec(line);
    if (heading) {
      inNotes = true;
      if (heading[1]) upgrade.push(`- ${heading[1]}`);
    } else if (inNotes && (line.startsWith("    ") || line.trim() === "")) {
      if (line.trim()) upgrade.push(line.slice(4));
    } else {
      inNotes = false;
      changes.push(line);
    }
  }
  return { changes, upgrade };
}

/**
 * Whether an entry says anything besides its version.
 *
 * @param lines - Lines of one entry, without its upgrade notes
 * @returns True when there is nothing to publish
 */
function isBlank(lines: string[]): boolean {
  const text = lines
    .join("\n")
    .replace(/^- /, "")
    .replace(/\([^()]*v\d+\.\d+\.\d+[^()]*\)/, "");
  return !/[\p{L}\p{N}]/u.test(text);
}

/**
 * Build the body of a GitHub release.
 *
 * @param changelog - Contents of `docs/CHANGELOG.md`
 * @param version - Version without the "v"
 * @param repository - `owner/name`, used to turn relative links into links
 * @returns Markdown for the release
 * @throws When the version has no entry, or an empty one
 */
export function buildReleaseNotes(
  changelog: string,
  version: string,
  repository: string
): string {
  const section = releaseSection(changelog, version);
  const entries = (
    section
      ? [section]
      : splitEntries(changelog).filter(([firstLine]) =>
          isFor(firstLine, version)
        )
  ).map(splitUpgradeNotes);
  if (entries.length === 0) {
    throw new Error(`docs/CHANGELOG.md has no entry for v${version}`);
  }
  if (entries.every(({ changes }) => isBlank(changes))) {
    throw new Error(`docs/CHANGELOG.md entry for v${version} is empty`);
  }

  let notes = entries
    .map(({ changes }) => changes.join("\n").trimEnd())
    .join("\n");
  const upgrade = entries.flatMap((entry) => entry.upgrade);
  if (upgrade.length > 0) {
    notes += `\n\n## Upgrade notes\n\n${upgrade.join("\n")}`;
  }

  const docs = `https://github.com/${repository}/blob/v${version}/docs/`;
  return `${notes.replace(/\]\((?![a-z]+:|#|\/)/gi, `](${docs}`)}\n`;
}
