# 0056 - Queue a heart while sign-in resolves

Date: 2026-12-26 | Status: Accepted

## Context

Public lots render before authentication. A heart tap in that interval was ignored or could send a signed-in buyer to sign-in. A toggle applied under another account would reverse the wrong watch.

## Decision

Accept one pending heart per mounted view while authentication or watch status resolves, mark it busy and tell the buyer sign-in is being checked. Resolve a guest to sign-in only after authentication settles. For a signed-in buyer, wait for the identity-scoped watch query before applying an idempotent request to watch; bind the first known identity, discard the intent on a different page or account change, and expire it after ten seconds with a retry message and sign-in action. A second lot tap gets a wait message. Do not infer authentication from a cookie. Require the server to compare an optional expected viewer ID with its authenticated identity before changing a watch; older clients may omit it. Keep the existing route-specific Clerk preload.

## Consequences

A tap does not promise a completed watch; completion still depends on authentication and the backend. Navigation and account switches cancel pending work. A timed-out tap needs a retry, and only one pending intent is accepted per view. No migration or new configuration is required.
