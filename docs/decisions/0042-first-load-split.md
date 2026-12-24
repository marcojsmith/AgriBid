# 0042 - What the first download is split into

Date: 2026-12-24 | Status: Accepted

## Context

One entry file (596 kB, 180 kB gzip) held the libraries and the app, so every deploy made returning visitors download all of it again. The header's account and notification menus, and the popup libraries only they need, were in it for guests too.

## Decision

- The libraries every page needs have files of their own (`src/lib/vendorChunks.ts`). Only those belong there, because a group is downloaded whole.
- The header menus' panels load after their buttons (`src/components/header/HeaderMenus.tsx`). The buttons, the unread count, a tap and keyboard focus stay.
- A menu that cannot be loaded does not reload the page. A later tap tries the load again; if that fails too, or there is no connection, the tap goes to `/account` or `/notifications`. Leaving the page first lets a form save, and a stale file is then recovered there (`chunkReload.ts`). Reloading from the header could lose typed input.
- Toasts are not loaded lazily. About 50 modules import `sonner` directly, so it would still be downloaded on most pages, and a late toaster can miss a toast. It has its own cached file.
- The Radix and floating-ui popup code is not grouped: a group pulled it back into guests' downloads.

## Consequences

- After a deploy that changes only app code, a returning visitor downloads roughly a quarter to a third of what they did.
- A first visit is smaller for guests. A signed-in first visit is about 10 kB gzip (3%) larger, in about 25 more files, because small files compress less well.
- A dependency update changes that library's file only.
- Measure with `scripts/perf/firstload.mjs` before moving anything between files.
