/**
 * Fail a pull request that picks a version or ADR number, or has no changelog
 * fragment.
 *
 * `bun run release:check` compares the committed branch with `origin/main`. CI
 * passes `--base HEAD^1` and describes the pull request in the `PR_*`
 * environment variables. It needs no installed packages.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

import { checkPullRequest } from "./lib/releaseCheck.ts";

const git = (...args: string[]) =>
  execFileSync("git", args, { encoding: "utf8" });

const flag = process.argv.indexOf("--base");
const baseRef = flag === -1 ? "origin/main" : process.argv[flag + 1];

try {
  const base = git("merge-base", baseRef, "HEAD").trim();
  const fields = git(
    "diff",
    "--name-status",
    "--no-renames",
    "-z",
    base,
    "HEAD"
  )
    .split("\0")
    .filter(Boolean);
  const changes = [];
  for (let i = 0; i < fields.length; i += 2) {
    changes.push({ status: fields[i], path: fields[i + 1] });
  }
  const errors = checkPullRequest({
    changes,
    basePackageJson: git("show", `${base}:package.json`),
    headPackageJson: git("show", "HEAD:package.json"),
    headRef:
      process.env.PR_HEAD_REF ??
      git("rev-parse", "--abbrev-ref", "HEAD").trim(),
    fromFork: process.env.PR_FROM_FORK === "true",
    author: process.env.PR_AUTHOR ?? "",
    labels: (process.env.PR_LABELS ?? "").split(",").filter(Boolean),
    readFile: (path) => readFileSync(path, "utf8"),
  });
  for (const error of errors) {
    console.error(
      process.env.GITHUB_ACTIONS ? `::error::${error}` : `- ${error}`
    );
  }
  if (errors.length > 0) process.exitCode = 1;
  else console.log("Version, changelog and ADR numbering: OK");
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
