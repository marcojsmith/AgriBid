# 0062 - The load test acts as its bidders with the backend's admin key

Date: 2026-12-26 | Status: Accepted

## Context

The load test of the closing minutes (#530) needs hundreds of signed-in bidders. The browser tests (ADR 0061) use four Clerk test users, and Clerk users and settings must not be changed.

## Decision

- Bidders and watchers are `profiles` rows imported into a throwaway backend. Each socket acts as one of them with `setAdminAuth`, which Convex allows only with that backend's admin key. No test token issuer, and no change to app or auth code.
- The load generator is plain Node with the Convex client in worker threads; no load tool.
- Its own compose project (`agribid-load`), with the harness's ports and safety guards.

## Consequences

The run needs no Clerk keys, but sign-in token checks are not part of the measured cost. It cannot be pointed at a real deployment without that deployment's admin key and a code change, as the address is fixed.
