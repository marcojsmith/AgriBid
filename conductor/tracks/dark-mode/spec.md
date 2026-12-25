# Spec: Dark mode

## Goal

The dark tokens have existed and been contrast-tested since the design system, but nothing set the `.dark` class. Let people use dark mode, and make every screen look right in it.

## Scope

- In: a Device / Light / Dark choice (default Device), remembered per browser, in the footer and the account menu; no light flash on load; then a pass over every route in dark.
- Out: a header icon, a per-account (server) setting, new palette values.

## Acceptance criteria

- [x] Device follows the operating system live; Light and Dark override it; the choice syncs across tabs.
- [x] The first paint is already in the chosen theme.
- [x] Guests can reach the picker (footer); signed-in users also from the account menu.
- [ ] Every route is readable and correct in dark at 375, 768 and 1440 (WP2).

## Open questions

- None.
