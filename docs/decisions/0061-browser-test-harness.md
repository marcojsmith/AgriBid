# 0061 - Browser tests run on a throwaway local backend

Date: 2026-12-26 | Status: Accepted

## Context

There were no browser tests (#530). They need a backend that is never production and starts empty, and signed-in users.

## Decision

- `bun run test:e2e` starts its own self-hosted Convex container, deploys to it, builds the app against it and deletes it afterwards. Nothing about the target is configurable.
- Users are the existing test users of the Clerk development instance, signed in with one-time tickets. No Clerk user or setting is changed.
- Plain Node with `playwright-core`, which was already a dev dependency, instead of adding `@playwright/test`.
- Not a required check or a commit hook for now.

## Consequences

Runs need Docker and the development Clerk keys, so CI (still to do in #530) needs both as well. Fixed ports allow one run at a time.
