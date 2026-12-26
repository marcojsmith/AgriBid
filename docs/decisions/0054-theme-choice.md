# 0054 - Theme choice is per browser and applied before first paint

Date: 2026-12-26 | Status: Accepted

## Context

The `.dark` tokens existed but nothing set the class. The owner chose Device / Light / Dark, default Device, with the picker in the footer and the account menu.

## Decision

- The choice is stored in localStorage (`agribid-theme`), not on the account, so it works signed out and needs no schema or backend change.
- `src/lib/theme.ts` sets `.dark` and `color-scheme` on `<html>` and updates `theme-color`. No theme library.
- A small inline script in `index.html` repeats the read-and-apply logic before first paint. `src/lib/theme.test.ts` runs it against the module so they cannot drift.

## Consequences

- A person's choice does not follow them to another device.
- Adding a Content-Security-Policy later needs a hash or nonce for the inline script.
- The web app manifest keeps one (light) `theme_color`, so an installed app's splash screen stays light.
