# UI theme

Superseded. The design system, including tokens, type, spacing, components, content and imagery rules and the accessibility checklist, now lives in one place: [`design-system.md`](design-system.md). Page-level layouts are in [`pages.md`](pages.md).

Where to change things (one place each, all in `src/index.css`):

- **Colours**: HSL triples in `:root` (light) and `.dark`, exposed as `--color-*` in `@theme` (`bg-card`, `text-muted-foreground`, `bg-overlay/50`, `bg-toast/96`, ...).
- **Type sizes**: `--text-*` in `@theme` (`text-meta` 13, `text-bar-title` 14.5, `text-body` 15, `text-lead` 17, `text-section` 22, `text-title` 26, `text-title-lg` 28, `text-title-xl` 32, `text-price` 34, `text-title-2xl` 38), plus Tailwind's `text-xs` to `text-xl`.
- **Page widths**: `--container-*` in `@theme` (`max-w-page` 1200, `max-w-main` 760, `max-w-form` 480).
- **Shadows**: `--shadow-*` in `@theme` (`shadow-float`, `shadow-toast`, `shadow-chip-ring`).

The design guard in `src/lib/theme-tokens.test.ts` fails CI on palette classes, colour literals and arbitrary `text-[Npx]` / `max-w-[Npx]` in `src/`, except the allowlisted entries (each with a reason). New size, width or shadow names also go in `THEME_SCALE` in `src/lib/utils.ts` so `cn()` merges them correctly.

The old hex palette that used to be documented here did not match the app and has been removed.
