# 0037 - Signed-in pages fetch early and render after sign-in

Date: 2026-12-24 | Status: Accepted

## Context

On a first visit a signed-in screen waits for Clerk. Two things were fetched later than they had to be: Clerk's script, which `ClerkProvider` asks for only once the bundle has downloaded and run, and the page's own lazy chunk, which was not asked for until the sign-in guard had passed. Public pages already render and query without waiting for sign-in.

## Decision

- **Guards stay as they are.** No signed-in or admin page renders, and none of its queries run, until the guard has passed. Only its code is fetched early (`lazyPage` and `preloadRoute`, for the route being shown). The code is public static files either way.
- **Clerk's script is preloaded only on pages that wait for it:** the guarded ones, `/login` and `/sign-up`, chosen by path in a small inline script. Not on public pages, for two measured reasons. For a signed-out visitor the extra download competes with the first paint (about 0.3 s). For a signed-in one it is worse: the Convex client holds new queries while it fetches the token, so an earlier Clerk started that hold before Home's chunk had arrived, and Home's public content waited for sign-in (ready 4.7 to 5.9 s, layout shift 0.074 to 0.097).
- The URL comes from Clerk's own `clerkJsScriptUrl` and the publishable key at build time. No origin is hardcoded.

## Consequences

`ClerkProvider` takes its script address from the publishable key alone. Adding `clerkJSUrl`, `clerkJSVersion`, `proxyUrl` or `domain` to it means passing the same to `clerkScriptUrl`, or the preload fetches a file nobody uses. A new guarded route must be added to the script's path list, or it simply misses the preload. A signed-in visitor's public queries can still be held for the token when Clerk happens to load before the page asks (a quick repeat visit); this decision does not change that. A signed-out visitor to a guarded address downloads that page's chunk and is then redirected, as before.
