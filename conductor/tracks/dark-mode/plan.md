# Plan: Dark mode

Spec: [spec.md](./spec.md) · ADR: [0054](../../../docs/decisions/0054-theme-choice.md)

Models: Sonnet 5.6 for workers and coordinator; Opus reviews each diff.

## WP1: the switch (v0.89.0)

Branch: `feature/dark-mode-switch`

- [x] Theme module, `useTheme`, boot script in `index.html`, `theme-color`, global `color-scheme`
- [x] `ThemePicker` in the footer and the account menu; `/design-system` uses it

## WP2: screens in dark (v0.91.1): done (PR #606)

Branch: `fix/dark-mode-screens`

- [x] Check every route in dark at 375, 768 and 1440 and fix:
  - Clerk submit and social buttons (dark only)
  - Sonner's toasts take the toast tokens in dark; the error `Toast` uses `destructive-foreground`
  - photos `brightness(.92)` from one rule in `index.css`; `data-document` opts out
  - admin: the moderation year chip inverted over its photo; confirm buttons lost their fill on hover; text on the "Review KYC" button
  - printing: the dark tokens and `dark:` utilities are screen only
- Charts: the app has none. Clerk's user-profile UI is not used.

Noticed, not dark-mode problems (need their own change):

- `AlertDialogAction` / `AlertDialogCancel` join class names instead of merging them, so a custom fill loses to the button's hover fill in light too.
- Admin Moderation at 375: the starting price is cut off on the right.
- Admin Users shows "Showing 20 of 11 Users".
- "Unverified" (`opacity-50`) and the empty dash on Error reports are under 4.5:1 in both themes.
