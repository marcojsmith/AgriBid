/**
 * Rules for what a pull request may change about versions, the changelog and
 * ADR numbers.
 */
import { isFragment, parseDraft, parseFragment } from "./releaseCompile.ts";

export interface Change {
  /** Git status letter, from a diff without rename detection. */
  status: string;
  path: string;
}

export interface PullRequest {
  changes: Change[];
  basePackageJson: string;
  headPackageJson: string;
  headRef: string;
  fromFork: boolean;
  author: string;
  labels: string[];
  /** Read a file as the pull request leaves it. */
  readFile: (path: string) => string;
}

/** Docs, tests and CI: changes that need no changelog entry. */
const NO_ENTRY_NEEDED = [
  /^(docs|conductor|e2e|\.github|\.husky|\.claude|\.gemini)\//,
  /^src\/test\//,
  /\.(test|spec)\.[cm]?[jt]sx?$/,
  /\.md$/,
  /^LICENSE$/,
];

/**
 * Parse `package.json` into its version and everything else.
 *
 * @param text - Contents of the file
 * @returns The two parts, the second as comparable text
 */
function splitPackageJson(text: string): { version: unknown; rest: string } {
  const { version, ...rest } = JSON.parse(text) as Record<string, unknown>;
  return { version, rest: JSON.stringify(rest) };
}

/**
 * Check one pull request.
 *
 * @param pr - What it changes and who opened it
 * @returns One message per problem, saying what to do; empty when it passes
 */
export function checkPullRequest(pr: PullRequest): string[] {
  const errors: string[] = [];
  const present = pr.changes.filter((change) => change.status !== "D");
  const fragments = present.filter((change) => isFragment(change.path));
  // Editing a pending fragment is not writing this pull request's own.
  const added = fragments.filter((change) => change.status === "A");
  const base = splitPackageJson(pr.basePackageJson);
  const head = splitPackageJson(pr.headPackageJson);

  // The pull request made by `bun run release:compile`.
  if (pr.headRef.startsWith("release/") && !pr.fromFork) {
    if (fragments.length > 0) {
      errors.push(
        "A release/ pull request must not add changelog fragments. Run `bun run release:compile`, or rename the branch."
      );
    }
    if (base.rest !== head.rest) {
      errors.push(
        "A release/ pull request may change only the version in package.json. Move other changes to their own pull request."
      );
    }
    return errors;
  }

  if (base.version !== head.version) {
    errors.push(
      `Do not change "version" in package.json. Put it back to ${String(base.version)} and add docs/changelog.d/<branch-slug>.md with "bump: patch|minor|major"; the version is set after merge.`
    );
  }
  if (pr.changes.some((change) => change.path === "docs/CHANGELOG.md")) {
    errors.push(
      "Do not edit docs/CHANGELOG.md. Undo the edit and put the entry in docs/changelog.d/<branch-slug>.md; it is added after merge."
    );
  }

  const numberOf = (change: Change) =>
    /^docs\/decisions\/(\d{4})-[^/]*\.md$/.exec(change.path)?.[1];
  const removed = new Set(
    pr.changes.filter((change) => change.status === "D").map(numberOf)
  );
  for (const change of pr.changes) {
    const number = numberOf(change);
    // A number that was also removed is an existing ADR being renamed.
    if (change.status === "A" && number && !removed.has(number)) {
      errors.push(
        `${change.path} picks an ADR number. Rename it to docs/decisions/draft-<slug>.md (or create it with \`bun run adr:new <slug>\`) and leave it out of the README index; it is numbered after merge.`
      );
    }
  }

  const validate = (parse: typeof parseFragment | typeof parseDraft) => {
    return ({ path }: Change) => {
      try {
        parse(pr.readFile(path), path);
      } catch (error) {
        errors.push(error instanceof Error ? error.message : String(error));
      }
    };
  };
  fragments.forEach(validate(parseFragment));
  present
    .filter(({ path }) => /^docs\/decisions\/draft-.*\.md$/.test(path))
    .forEach(validate(parseDraft));
  const labelled = pr.labels.includes("no-changelog");
  const dropped = pr.changes.filter(
    (change) => change.status === "D" && isFragment(change.path)
  );
  if (dropped.length > 0 && !labelled) {
    errors.push(
      `Restore ${dropped.map((change) => change.path).join(", ")}: deleting an unreleased fragment drops it from the changelog. For a deliberate revert, ask for the "no-changelog" label.`
    );
  }
  if (added.length > 1) {
    errors.push(
      `Keep one changelog fragment per pull request; found ${added.map((change) => change.path).join(", ")}. Put several bullets in one file.`
    );
  }
  const exempt =
    labelled ||
    // Dependency updates cannot write a fragment.
    pr.author === "dependabot[bot]" ||
    pr.changes.every((change) =>
      NO_ENTRY_NEEDED.some((pattern) => pattern.test(change.path))
    );
  if (added.length === 0 && !exempt) {
    errors.push(
      'Add docs/changelog.d/<branch-slug>.md (see docs/changelog.d/README.md), or ask a maintainer for the "no-changelog" label and re-run this job.'
    );
  }
  return errors;
}
