import fs from "node:fs";
import path from "node:path";

import { contrastRatio, readHslTokens, type Hsl } from "./color-contrast";
import { THEME_SCALE } from "./utils";

/*
 * Design guard: one place for type sizes, widths and colours.
 *
 * Every `.ts`/`.tsx` file under `src/` (tests excluded) must use theme tokens
 * from `src/index.css` instead of:
 * - Tailwind palette classes (`bg-red-500`, `text-gray-600`, ...)
 * - colour literals (`#0a84ff`, `rgb(...)`, `hsl(...)`; `hsl(var(--x))` is fine)
 * - arbitrary font sizes (`text-[15px]`: use `text-body`, `text-meta`, ...)
 * - arbitrary max widths (`max-w-[1200px]`: use `max-w-page`, ...)
 *
 * The named scale is in design-system.md section 2. A value that has no token
 * is either a drift to fix or a deliberate one-off: list it below with the
 * file(s) and a reason. Entries that no longer match anything fail too, so the
 * list only shrinks.
 */

const PROJECT_ROOT = process.cwd();

interface GuardRule {
  name: string;
  pattern: RegExp;
  fix: string;
}

const GUARD_RULES: GuardRule[] = [
  {
    name: "palette class",
    pattern:
      /\b(?:bg|text|border|ring|outline|divide|decoration|shadow|accent|caret|fill|stroke|from|via|to|placeholder)-(?:gray|slate|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-\d{2,3}\b/g,
    fix: "use a semantic token (bg-success, text-destructive, bg-muted, ...)",
  },
  {
    name: "colour literal",
    pattern:
      /#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})\b|\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\((?!\s*var\()/g,
    fix: "add a token to src/index.css (both themes) and use it",
  },
  {
    name: "arbitrary font size",
    pattern: /\btext-\[(?:length:)?\d*\.?\d+(?:px|rem|em)\]/g,
    fix: "use the type scale: text-meta 13, text-sm 14, text-body 15, text-base 16, text-lead 17, text-section 22, text-title 26 (see index.css)",
  },
  {
    name: "arbitrary max width",
    pattern: /\bmax-w-\[\d*\.?\d+(?:px|rem|em)\]/g,
    fix: "use max-w-page (1200), max-w-main (760) or max-w-form (480)",
  },
];

interface AllowEntry {
  /** The exact text the rule matched. */
  match: string;
  /** Repo-relative files where it is allowed. */
  files: string[];
  /** Why it stays. */
  reason: string;
}

const BELOW_FLOOR =
  "Below the 13px floor of design-system.md section 2 on a screen not yet redesigned (badge or counter). Fix when the screen is redesigned; no token on purpose.";

const ALLOWLIST: AllowEntry[] = [
  // Colours that are not theme colours.
  {
    match: "#0a84ff",
    files: ["src/components/ds/AddToHomeScreenSheet.tsx"],
    reason:
      "Illustration of the iOS Safari Share and Add to Home Screen glyphs: Apple's system blue, not an AgriBid colour.",
  },
  {
    match: "#25D366",
    files: ["src/components/ds/WhatsAppButton.tsx"],
    reason:
      "WhatsApp brand logo colour (brand guidelines), same in both themes.",
  },
  {
    match: "#fff",
    files: ["src/components/ds/WhatsAppButton.tsx"],
    reason: "White glyph inside the WhatsApp brand logo.",
  },
  {
    match: "#ffffff",
    files: ["src/lib/image-resize.ts"],
    reason:
      "Canvas fill behind a transparent image before JPEG encoding (pixel data, not UI).",
  },
  {
    match: "hsl(",
    files: ["src/pages/DesignSystem.tsx"],
    reason: "Placeholder photo SVGs for the dev-only design-system page.",
  },
  ...[
    "#2f6b2f",
    "#3d7a3a",
    "#3f6b3a",
    "#5a6b7a",
    "#7a2d2d",
    "#8a2d2d",
    "#a33a2a",
    "#b08a2e",
  ].map((match): AllowEntry => ({
    match,
    files: ["src/pages/DesignSystemSeller.tsx"],
    reason: "Fixture photo colour for the dev-only design-system page.",
  })),
  // Font sizes the type scale does not define (listed, not tokenised).
  {
    match: "text-[21px]",
    files: ["src/components/header/Header.tsx"],
    reason:
      "Header wordmark. design-system.md says 23px; the header draws 21px. Owner to pick one size, then add a wordmark token.",
  },
  {
    match: "text-[26px]",
    files: ["src/components/Footer.tsx"],
    reason:
      "Footer wordmark. design-system.md says 23px; the footer draws 26px. Same decision as the header wordmark.",
  },
  {
    match: "text-[19px]",
    files: [
      "src/components/ds/LotCard.tsx",
      "src/components/auction/AuctionEventCard.tsx",
      "src/components/listing-wizard/steps/ReviewStep.tsx",
    ],
    reason:
      "19px is not in the type scale (card title is 16px). One-off pending an owner decision.",
  },
  {
    match: "text-[27px]",
    files: ["src/components/listing-wizard/ResumeDraft.tsx"],
    reason:
      "27px is not in the type scale (page h1 is 26px or 28px). One-off pending an owner decision.",
  },
  {
    match: "text-[11px]",
    files: [
      "src/components/auction/AuctionCard.tsx",
      "src/pages/admin/AdminLegal.tsx",
    ],
    reason: BELOW_FLOOR,
  },
  {
    match: "text-[10px]",
    files: [
      "src/components/NotificationDropdown.tsx",
      "src/components/admin/AuditTab.tsx",
      "src/components/auction/AuctionCard.tsx",
      "src/components/auction/AuctionCardThumbnail.tsx",
      "src/pages/admin/AdminLots.tsx",
    ],
    reason: BELOW_FLOOR,
  },
  {
    match: "text-[10px]",
    files: ["src/pages/Messages.tsx"],
    reason:
      "Being replaced by the Help work (feature/help-tickets); delete this entry when that lands.",
  },
  {
    match: "text-[9px]",
    files: ["src/pages/Support.tsx"],
    reason:
      "Being rewritten by the Help work (feature/help-tickets); delete this entry when that lands.",
  },
  {
    match: "text-[8px]",
    files: [
      "src/components/NotificationDropdown.tsx",
      "src/components/auction/AuctionCardThumbnail.tsx",
      "src/components/header/UserDropdown.tsx",
      "src/pages/admin/AdminLots.tsx",
    ],
    reason: BELOW_FLOOR,
  },
  // Widths the design system does not define.
  {
    match: "max-w-[1000px]",
    files: ["src/pages/register/RegisterLayout.tsx"],
    reason:
      "Register two-column grid on desktop (600px form + 320px lot card + gap). One-off.",
  },
  {
    match: "max-w-[640px]",
    files: ["src/pages/account/Account.tsx"],
    reason: "Account page column. One-off; not in the design system.",
  },
  {
    match: "max-w-[520px]",
    files: [
      "src/components/my-bids/MyBidsTabs.tsx",
      "src/pages/dashboard/MyBids.tsx",
    ],
    reason: "My bids tab strip and its skeleton on desktop. One-off.",
  },
  {
    match: "max-w-[500px]",
    files: [
      "src/components/LotBrowser.tsx",
      "src/pages/admin/AdminAnnouncements.tsx",
    ],
    reason:
      "Older screens (compact lot list, admin dialog) not yet redesigned. One-off.",
  },
  {
    match: "max-w-[360px]",
    files: ["src/components/listing-wizard/SellSideCard.tsx"],
    reason: "Sell side card on desktop. One-off.",
  },
  {
    match: "max-w-[250px]",
    files: ["src/pages/admin/AdminModeration.tsx"],
    reason: "Admin moderation empty-state text. One-off.",
  },
];

function collectSourceFiles(dir: string): string[] {
  const files: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "node_modules") continue;
      files.push(...collectSourceFiles(fullPath));
    } else if (
      entry.isFile() &&
      /\.tsx?$/.test(entry.name) &&
      !/\.(test|spec)\./.test(entry.name)
    ) {
      files.push(fullPath);
    }
  }
  return files;
}

interface GuardHit {
  file: string;
  line: number;
  match: string;
  rule: GuardRule;
}

function scanSources(): GuardHit[] {
  const hits: GuardHit[] = [];
  for (const file of collectSourceFiles(path.join(PROJECT_ROOT, "src"))) {
    const rel = path.relative(PROJECT_ROOT, file).split(path.sep).join("/");
    const lines = fs.readFileSync(file, "utf-8").split("\n");
    lines.forEach((text, i) => {
      for (const rule of GUARD_RULES) {
        for (const m of text.matchAll(rule.pattern)) {
          hits.push({ file: rel, line: i + 1, match: m[0], rule });
        }
      }
    });
  }
  return hits;
}

const isAllowed = (hit: GuardHit): boolean =>
  ALLOWLIST.some((e) => e.match === hit.match && e.files.includes(hit.file));

describe("design guard", () => {
  const hits = scanSources();

  it("finds no palette classes, colour literals or arbitrary sizes outside the allowlist", () => {
    const violations = hits.filter((h) => !isAllowed(h));
    const message = violations
      .slice(0, 30)
      .map(
        (v) =>
          `${v.file}:${String(v.line)}: ${v.rule.name} "${v.match}": ${v.rule.fix}`
      )
      .join("\n");
    expect(
      violations,
      `${String(violations.length)} design-guard violations:\n${message}\n\nUse a token, or add an allowlist entry with a reason in src/lib/theme-tokens.test.ts.`
    ).toHaveLength(0);
  });

  it("has a reason for every allowlist entry and no stale entries", () => {
    const stale: string[] = [];
    for (const entry of ALLOWLIST) {
      expect(entry.reason.trim().length).toBeGreaterThan(10);
      for (const file of entry.files) {
        if (!hits.some((h) => h.file === file && h.match === entry.match)) {
          stale.push(`${entry.match} in ${file}`);
        }
      }
    }
    expect(
      stale,
      `Allowlist entries that no longer match anything; remove them:\n${stale.join("\n")}`
    ).toEqual([]);
  });

  it("knows every named size, width and shadow in index.css (tailwind-merge)", () => {
    const theme = INDEX_CSS.slice(
      INDEX_CSS.indexOf("@theme {"),
      INDEX_CSS.indexOf("@layer base")
    );
    const found = { text: [], container: [], shadow: [] } as Record<
      keyof typeof THEME_SCALE,
      string[]
    >;
    for (const m of theme.matchAll(
      /--(text|container|shadow)-([a-z0-9-]+):/g
    )) {
      const [, kind, name] = m;
      if (kind && name && !name.includes("--")) {
        found[kind as keyof typeof THEME_SCALE].push(name);
      }
    }
    expect(found.text.sort()).toEqual([...THEME_SCALE.text].sort());
    expect(found.container.sort()).toEqual([...THEME_SCALE.container].sort());
    expect(found.shadow.sort()).toEqual([...THEME_SCALE.shadow].sort());
  });
});

const INDEX_CSS = fs.readFileSync(
  path.join(process.cwd(), "src/index.css"),
  "utf-8"
);

const readTokens = (selector: ":root" | ".dark") =>
  readHslTokens(INDEX_CSS, selector);
const contrast = contrastRatio;

const WHITE: Hsl = [0, 0, 100];
const STATUSES = ["live", "soon", "urgent", "sold", "passed"] as const;

/** [foreground token, background token] pairs that must reach AA (4.5:1). */
const TOKEN_PAIRS: [string, string][] = [
  ["foreground", "background"],
  ["card-foreground", "card"],
  ["popover-foreground", "popover"],
  ["primary-foreground", "primary"],
  ["primary", "background"],
  ["primary", "primary-soft"],
  ["foreground", "primary-soft"],
  ["btn-foreground", "btn"],
  ["secondary-foreground", "secondary"],
  ["secondary", "background"],
  ["muted-foreground", "background"],
  ["muted-foreground", "card"],
  ["muted-foreground", "muted"],
  ["foreground", "muted"],
  ["accent-foreground", "accent"],
  ["destructive-foreground", "destructive"],
  ["success-foreground", "success"],
  ["warning-foreground", "warning"],
  ["hero-foreground", "hero"],
  ["hero-muted", "hero"],
  ["destructive", "background"],
  ["destructive", "card"],
  ["success", "background"],
  ["success", "card"],
  ["warning", "background"],
  ["warning", "card"],
  ["ok-fg", "background"],
  ["ok-fg", "card"],
  ["warn-fg", "background"],
  ["warn-fg", "card"],
  ["urgent-fg", "card"],
  ["ok-fg", "ok-soft"],
  ["warn-fg", "warn-soft"],
  ["ok-fg", "muted"],
  ["warn-fg", "muted"],
  ["hero-foreground", "btn"],
  ...STATUSES.map((s): [string, string] => [`${s}-fg`, `${s}-soft`]),
  ...STATUSES.map((s): [string, string] => [`${s}-fg`, "background"]),
];

describe.each([":root", ".dark"] as const)("WCAG AA contrast (%s)", (sel) => {
  const tokens = readTokens(sel);

  it.each(TOKEN_PAIRS)("%s on %s is at least 4.5:1", (fg, bg) => {
    const fgColor = tokens.get(fg);
    const bgColor = tokens.get(bg);
    if (!fgColor || !bgColor) {
      throw new Error(`${fg} or ${bg} missing in ${sel}`);
    }
    expect(contrast(fgColor, bgColor)).toBeGreaterThanOrEqual(4.5);
  });

  it.each(["scrim", "scrim-danger"])(
    "scrim-foreground on %s is at least 4.5:1",
    (scrim) => {
      const fg = tokens.get("scrim-foreground");
      const bg = tokens.get(scrim);
      if (!fg || !bg) throw new Error(`${scrim} missing in ${sel}`);
      expect(contrast(fg, bg)).toBeGreaterThanOrEqual(4.5);
    }
  );

  it("white toast text on the toast fill is at least 4.5:1", () => {
    const toast = tokens.get("toast");
    if (!toast) throw new Error(`toast missing in ${sel}`);
    expect(contrast(WHITE, toast)).toBeGreaterThanOrEqual(4.5);
  });

  it("white text on the lot chip is at least 4.5:1", () => {
    const chip = tokens.get("chip");
    if (!chip) throw new Error(`chip missing in ${sel}`);
    expect(contrast(WHITE, chip)).toBeGreaterThanOrEqual(4.5);
  });

  it.each(STATUSES)("white text on %s-solid is at least 4.5:1", (status) => {
    const solid = tokens.get(`${status}-solid`);
    if (!solid) throw new Error(`${status}-solid missing in ${sel}`);
    expect(contrast(WHITE, solid)).toBeGreaterThanOrEqual(4.5);
  });
});

describe.each([":root", ".dark"] as const)("focus ring (%s)", (sel) => {
  const tokens = readTokens(sel);
  const ring = tokens.get("ring");
  const background = tokens.get("background");
  const btn = tokens.get("btn");

  it("is at least 3:1 (WCAG 1.4.11) against the page background", () => {
    if (!ring || !background) throw new Error("ring/background missing");
    expect(contrast(ring, background)).toBeGreaterThanOrEqual(3);
  });

  it("is at least 3:1 against the filled button it surrounds", () => {
    if (!ring || !btn) throw new Error("ring/btn missing");
    // Light: the ring is the button colour itself, separated by the 2px
    // offset gap, so only the gap (background) contrast matters there.
    if (sel === ":root") return;
    expect(contrast(ring, btn)).toBeGreaterThanOrEqual(3);
  });

  it("is applied through the --ring token with a 2px offset", () => {
    expect(INDEX_CSS).toMatch(
      /:focus-visible\s*{[^}]*outline:\s*2px solid hsl\(var\(--ring\)\);[^}]*outline-offset:\s*2px/
    );
  });
});

describe("theme token exposure", () => {
  it("exposes the new tokens as Tailwind colours and Lora as display font", () => {
    for (const name of [
      "primary-soft",
      "btn",
      "btn-foreground",
      "hero",
      "hero-foreground",
      "hero-muted",
      "ok-fg",
      "warn-fg",
      "ok-soft",
      "warn-soft",
      "watch-on",
      "chip",
      "scrim",
      "scrim-foreground",
      "scrim-danger",
      "overlay",
      "toast",
      ...STATUSES.flatMap((s) => [`${s}-solid`, `${s}-soft`, `${s}-fg`]),
    ]) {
      expect(INDEX_CSS).toContain(`--color-${name}:`);
    }
    expect(INDEX_CSS).toContain("--font-display:");
  });
});

describe.each([":root", ".dark"] as const)(
  "confirmed design values (%s)",
  (sel) => {
    const tokens = readTokens(sel);
    const light = sel === ":root";

    it("uses the darker secondary text and divider values", () => {
      expect(tokens.get("muted-foreground")).toEqual(
        light ? [24, 10, 26] : [40, 10, 82]
      );
      expect(tokens.get("border")).toEqual(light ? [24, 10, 80] : [150, 4, 26]);
      expect(tokens.get("input")).toEqual(tokens.get("border"));
    });

    it("uses the confirmed hero text values", () => {
      expect(tokens.get("hero-foreground")).toEqual([40, 30, 98]);
      expect(tokens.get("hero-muted")).toEqual(
        light ? [142, 14, 86] : [142, 14, 84]
      );
    });

    it("keeps the ok and warn aliases identical to the live and soon tokens", () => {
      expect(tokens.get("ok-soft")).toEqual(tokens.get("live-soft"));
      expect(tokens.get("ok-fg")).toEqual(tokens.get("live-fg"));
      expect(tokens.get("warn-soft")).toEqual(tokens.get("soon-soft"));
      expect(tokens.get("warn-fg")).toEqual(tokens.get("soon-fg"));
    });
  }
);
