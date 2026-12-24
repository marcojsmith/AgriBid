# 0039 - Hold guest prompts while a likely sign-in loads

Date: 2026-12-24 | Status: Accepted

## Context

Lot and sale pages render before sign-in resolves (ADR 0037), and until then every visitor looks like a guest. Signed-in buyers saw "Register to bid" for a moment.

## Decision

- While `useConvexAuth` is loading and a `__client_uat` cookie (plain or instance-suffixed) is not 0, guest-only prompts are left out and their space kept (`useGuestHold`). Guests have no such cookie and do not wait.
- The cookie is a hint. It only holds prompts back; it never grants access, runs a query or changes a redirect.
- The hold ends after 10 seconds, so a visitor can still register when Clerk or the server does not answer.

## Consequences

A stale cookie delays the guest button until sign-in resolves, usually well under a second on a fast connection. New guest-only prompts on pages that render before sign-in should use the same hook. The cookie name is Clerk's own and not a documented contract: if Clerk renames it, the flash returns but nothing else breaks.
