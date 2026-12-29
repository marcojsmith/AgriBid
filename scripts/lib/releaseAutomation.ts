/**
 * The decisions the Auto release workflow makes: whether to release, how to
 * use the notes Claude wrote, and whether a release pull request may merge.
 */
import type { Bump } from "./releaseCompile.ts";

const HOUR = 1;
const MAX_PENDING = 5;
const FEATURE_WAIT_HOURS = 24 * HOUR;
const MAX_AGE_HOURS = 72 * HOUR;
export const GROUPS = ["Features", "Fixes", "Performance", "Internal"] as const;
export const REQUIRED_CHECKS = ["Lint", "Type check", "Test", "Build"];

export type Group = (typeof GROUPS)[number];

export interface Pending {
  bump: Bump;
  /** `release: now` in the front matter. */
  urgent: boolean;
  /** Hours since the fragment reached `main`. */
  ageHours: number;
}

export interface ReleaseNotesInput {
  highlights: string;
  /** Group by fragment path. */
  groups: Map<string, Group>;
  /** A higher bump than the fragments ask for, with the reason. */
  raise: { bump: Bump; reason: string } | null;
}

/**
 * Decide whether to release now.
 *
 * @param state - Pending fragments, open release pull requests and whether a
 * person asked for a release
 * @returns The decision and the rule behind it
 */
export function shouldRelease(state: {
  fragments: Pending[];
  openReleasePrs: string[];
  force: boolean;
}): { release: boolean; reason: string } {
  const { fragments, openReleasePrs, force } = state;
  const no = (reason: string) => ({ release: false, reason });
  const yes = (reason: string) => ({ release: true, reason });
  const count = String(fragments.length);

  if (openReleasePrs.length > 0) {
    return no(`A release pull request is open: ${openReleasePrs.join(", ")}`);
  }
  if (fragments.length === 0) return no("No changelog fragments are pending");
  if (force) return yes("Forced by hand");
  if (fragments.some((fragment) => fragment.urgent)) {
    return yes('A fragment says "release: now"');
  }
  if (fragments.length >= MAX_PENDING) return yes(`${count} fragments pending`);
  if (
    fragments.some(
      (fragment) =>
        fragment.bump !== "patch" && fragment.ageHours >= FEATURE_WAIT_HOURS
    )
  ) {
    return yes("A minor or major change is at least 24 hours old");
  }
  if (fragments.some((fragment) => fragment.ageHours >= MAX_AGE_HOURS)) {
    return yes("The oldest fragment is at least 3 days old");
  }
  return no(`${count} fragment(s) pending; no rule is met yet`);
}

/**
 * Make model-written text safe to publish: one paragraph, no markup or links,
 * and no mention that would notify someone.
 *
 * @param value - Whatever the model returned
 * @returns The text, or "" when it is unusable
 */
function plainText(value: unknown): string {
  if (typeof value !== "string") return "";
  const text = value
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^[#>*-]+ */, "");
  if (text.length > 600 || /<|\]\(|https?:/.test(text)) return "";
  return text.replace(/@/g, "@\u200b");
}

/**
 * Read the JSON Claude returned. Anything unusable is left out, so a bad answer
 * never fails a release.
 *
 * @param raw - The structured output, possibly empty
 * @returns The notes, or null to use the plain compiled ones
 */
export function parseNotes(raw: string): ReleaseNotesInput | null {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof value !== "object" || value === null) return null;
  const { highlights, entries, bump, bumpReason } = value as Record<
    string,
    unknown
  >;
  const text = plainText(highlights);
  if (!text) return null;

  const groups = new Map<string, Group>();
  for (const entry of Array.isArray(entries) ? entries : []) {
    const { file, group } = (entry ?? {}) as Record<string, unknown>;
    const known = GROUPS.find((name) => name === group);
    if (typeof file === "string" && known) groups.set(file, known);
  }
  const reason = plainText(bumpReason);
  const raise: ReleaseNotesInput["raise"] =
    (bump === "minor" || bump === "major") && reason ? { bump, reason } : null;
  return { highlights: text, groups, raise };
}

/**
 * The body of a release section: highlights, then the entries by group. The
 * entries are the authors' own, so none can be lost or reworded.
 *
 * @param notes - What Claude returned
 * @param entries - Each fragment's path, bump and versioned bullets
 * @returns Markdown without the section heading
 */
export function groupedSection(
  notes: ReleaseNotesInput,
  entries: { file: string; bump: Bump; text: string }[]
): string {
  const groupOf = (entry: { file: string; bump: Bump }) =>
    notes.groups.get(entry.file) ??
    (entry.bump === "patch" ? "Fixes" : "Features");
  const sections = GROUPS.flatMap((group) => {
    const texts = entries.filter((entry) => groupOf(entry) === group);
    if (texts.length === 0) return [];
    return `### ${group}\n\n${texts.map((entry) => entry.text).join("\n\n")}`;
  });
  return [`**Highlights.** ${notes.highlights}`, ...sections].join("\n\n");
}

/**
 * Sum up the required checks of a pull request.
 *
 * @param checks - From `gh pr checks --json name,bucket`
 * @returns "pass" only when every required check passed
 */
export function checksState(
  checks: { name: string; bucket: string }[]
): "pass" | "fail" | "pending" {
  const states = REQUIRED_CHECKS.map((name) => {
    const buckets = checks
      .filter((check) => check.name === name)
      .map((check) => check.bucket);
    if (buckets.some((bucket) => ["fail", "cancel"].includes(bucket))) {
      return "fail";
    }
    return buckets.length > 0 && buckets.every((bucket) => bucket === "pass")
      ? "pass"
      : "pending";
  });
  if (states.includes("fail")) return "fail";
  return states.every((state) => state === "pass") ? "pass" : "pending";
}
