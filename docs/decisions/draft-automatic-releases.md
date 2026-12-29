# DRAFT - Release automatically when fragments build up

Date: 2026-12-29 | Status: Accepted

## Context

Compiling releases by hand after merging ([ADR draft-number-releases-after-merge](draft-number-releases-after-merge.md)) is a step someone has to remember, and the compiled list reads as a pile of entries.

## Decision

An `Auto release` workflow applies fixed rules (count, age, size of change, `release: now`) and publishes through a `release/` pull request, merged with an admin's `RELEASE_TOKEN` once the required checks pass. A token other than `GITHUB_TOKEN` is needed for CI to run on that pull request and for the code owner review to be skipped.

Claude only returns highlights, a group per fragment and optionally a higher bump with a reason. Scripts assemble the section from the authors' own entries and compute the version, so a poor or failed answer cannot lose an entry, lower a bump or stop a release. The model runs in its own job without the release token.

## Consequences

Releases need no one, and merge without review: the fragments were reviewed in their own pull requests. A raised bump takes effect unreviewed, including `major`. A failing release pull request blocks later releases until someone closes or merges it.
