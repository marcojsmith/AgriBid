# 0039 - Hold guest prompts while a likely sign-in loads

Date: 2026-12-24 | Status: Accepted

## Context

Lot and sale pages render before sign-in resolves (ADR 0037), and until then every visitor looks like a guest. Signed-in buyers saw "Register to bid" for a moment.

## Decision

- While `useConvexAuth` is loading and a `__client_uat` cookie (plain or instance-suffixed) is not 0, guest-only prompts are left out (`useGuestHold`). The sale header button's place and the lot bid panel's block keep their space; the deposit lines' space is not kept. Guests have no such cookie and do not wait.
- The cookie is a hint. It only holds prompts back; it never grants access, runs a query or changes a redirect.
- The hold ends after 10 seconds, so a visitor can still register when Clerk or the server does not answer.

## Consequences

A stale cookie delays the guest prompts until sign-in resolves, usually well under a second on a fast connection, and the deposit lines then appear and shift what is below them; this is accepted, as signed-in visitors are the common case.

After the hold ends sign-in may still be loading, so nothing may redirect on `!isAuthenticated` while it loads; plain links to register are fine. New guest-only prompts on pages that render before sign-in should use the same hook. The cookie name is Clerk's own and not a documented contract: if Clerk renames it, the flash returns but nothing else breaks.
