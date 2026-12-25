# Plan: Dark mode

Spec: [spec.md](./spec.md) · ADR: [0054](../../../docs/decisions/0054-theme-choice.md)

Models: Sonnet 5.6 for workers and coordinator; Opus reviews each diff.

## WP1: the switch (v0.89.0)

Branch: `feature/dark-mode-switch`

- [x] Theme module, `useTheme`, boot script in `index.html`, `theme-color`, global `color-scheme`
- [x] `ThemePicker` in the footer and the account menu; `/design-system` uses it

## WP2: screens in dark

- [ ] Check every route in dark at 375, 768 and 1440 and fix:
  - contrast and hard-coded colours
  - photos `brightness(.92)` (design-system.md)
  - Clerk (`src/lib/clerkAppearance.ts`)
  - toasts (the `Toaster` in `src/main.tsx` has no `theme` prop)
  - charts
  - anything printable must print light
