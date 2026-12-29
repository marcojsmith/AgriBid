# DRAFT - Number versions and ADRs after merge

Date: 2026-12-29 | Status: Accepted

## Context

Parallel pull requests each picked the next version, changelog position and ADR number by hand and collided, and a version bump without a changelog entry failed the Release workflow.

## Decision

Pull requests add `docs/changelog.d/<slug>.md` (with its bump size) and `docs/decisions/draft-<slug>.md`. The `Lint` job rejects a hand-picked version, changelog edit or ADR number. After merging, a maintainer runs `bun run release:compile` on a `release/` branch and merges it as a pull request.

GitHub Actions does not commit the result to `main`: the branch requires a reviewed pull request with passing checks, which `GITHUB_TOKEN` cannot bypass, and its pushes start no CI run, so the Release workflow would not follow. Letting Actions open the pull request would need a repository setting and a personal token to get CI.

## Consequences

Numbers cannot collide and every release has notes. The release is a manual step: until someone runs it, merged changes are deployed under the previous version. Several merges can share one release. A `release/` branch is exempt from the check by name, so review still matters there.
