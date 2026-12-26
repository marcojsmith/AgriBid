import fs from "node:fs";
import vm from "node:vm";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { readHslTokens } from "./color-contrast";
import {
  getResolvedTheme,
  getThemePreference,
  setThemePreference,
  startThemeSync,
  subscribeToTheme,
  THEME_COLORS,
  THEME_STORAGE_KEY,
} from "./theme";

const root = document.documentElement;

/**
 * A `prefers-color-scheme: dark` query whose answer the test can change.
 *
 * @param initialDark - Whether the OS starts in dark
 * @returns The fake `matchMedia` and its controls
 */
function fakeOs(initialDark: boolean) {
  const listeners = new Set<() => void>();
  const media = {
    matches: initialDark,
    addEventListener: (_: string, fn: () => void) => listeners.add(fn),
    removeEventListener: (_: string, fn: () => void) => listeners.delete(fn),
  };
  return {
    matchMedia: () => media as unknown as MediaQueryList,
    set(dark: boolean) {
      media.matches = dark;
      listeners.forEach((fn) => {
        fn();
      });
    },
    listenerCount: () => listeners.size,
  };
}

const metaContent = () =>
  document.querySelector('meta[name="theme-color"]')?.getAttribute("content");

const originalMatchMedia = window.matchMedia;
let stop: (() => void) | undefined;

beforeEach(() => {
  document.head.innerHTML = '<meta name="theme-color" content="#2D533B">';
});

afterEach(() => {
  stop?.();
  stop = undefined;
  vi.restoreAllMocks();
  window.matchMedia = originalMatchMedia;
  // A successful write forgets any choice kept in memory.
  setThemePreference("system");
  localStorage.clear();
  root.classList.remove("dark");
  root.style.colorScheme = "";
});

describe("theme preference", () => {
  it("defaults to Device, also for an unknown stored value", () => {
    expect(getThemePreference()).toBe("system");
    localStorage.setItem(THEME_STORAGE_KEY, "sepia");
    expect(getThemePreference()).toBe("system");
  });

  it("stores the choice and applies class, color-scheme and theme-color", () => {
    setThemePreference("dark");
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe("dark");
    expect(root).toHaveClass("dark");
    expect(root.style.colorScheme).toBe("dark");
    expect(metaContent()).toBe(THEME_COLORS.dark);

    setThemePreference("light");
    expect(root).not.toHaveClass("dark");
    expect(root.style.colorScheme).toBe("light");
    expect(metaContent()).toBe(THEME_COLORS.light);
  });

  it("follows the OS live while on Device, and ignores it otherwise", () => {
    const os = fakeOs(false);
    window.matchMedia = os.matchMedia;
    stop = startThemeSync();
    const listener = vi.fn();
    const unsubscribe = subscribeToTheme(listener);

    os.set(true);
    expect(root).toHaveClass("dark");
    expect(getResolvedTheme()).toBe("dark");
    expect(listener).toHaveBeenCalled();

    setThemePreference("light");
    os.set(false);
    os.set(true);
    expect(root).not.toHaveClass("dark");
    unsubscribe();
  });

  it("picks up a choice made in another tab", () => {
    stop = startThemeSync();
    localStorage.setItem(THEME_STORAGE_KEY, "dark");
    window.dispatchEvent(
      new StorageEvent("storage", { key: THEME_STORAGE_KEY })
    );
    expect(root).toHaveClass("dark");

    localStorage.clear();
    window.dispatchEvent(new StorageEvent("storage", { key: null }));
    expect(root).not.toHaveClass("dark");
  });

  it("ignores storage events for other keys and stops listening on cleanup", () => {
    const os = fakeOs(false);
    window.matchMedia = os.matchMedia;
    const cleanup = startThemeSync();
    localStorage.setItem(THEME_STORAGE_KEY, "dark");
    window.dispatchEvent(new StorageEvent("storage", { key: "other" }));
    expect(root).not.toHaveClass("dark");

    cleanup();
    expect(os.listenerCount()).toBe(0);
    window.dispatchEvent(
      new StorageEvent("storage", { key: THEME_STORAGE_KEY })
    );
    expect(root).not.toHaveClass("dark");
  });

  it("keeps the choice for this tab when storage cannot be used", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    expect(getThemePreference()).toBe("system");
    setThemePreference("dark");
    expect(getThemePreference()).toBe("dark");
    expect(root).toHaveClass("dark");
  });

  it("works without matchMedia or a theme-color meta", () => {
    Reflect.set(window, "matchMedia", undefined);
    document.head.innerHTML = "";
    stop = startThemeSync();
    expect(getResolvedTheme()).toBe("light");
    expect(root).not.toHaveClass("dark");
  });

  it("uses the dark page background as the dark theme-color", () => {
    const tokens = readHslTokens(
      fs.readFileSync("src/index.css", "utf-8"),
      ".dark"
    );
    const [h, s, l] = tokens.get("background") ?? [0, 0, 0];
    const channel = (n: number) => {
      const k = (n + h / 30) % 12;
      const a = (s / 100) * Math.min(l / 100, 1 - l / 100);
      const v = l / 100 - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
      return Math.round(v * 255)
        .toString(16)
        .padStart(2, "0");
    };
    expect(THEME_COLORS.dark).toBe(`#${channel(0)}${channel(8)}${channel(4)}`);
  });
});

describe("index.html boot script", () => {
  const html = fs.readFileSync("index.html", "utf-8");
  const script = /<script id="theme-boot">([\s\S]*?)<\/script>/.exec(html)?.[1];

  interface Case {
    /** The stored value; "throws" means storage is blocked. */
    stored: string | null;
    osDark: boolean;
  }

  /**
   * What the module and the boot script each leave on the page.
   *
   * @returns The class, color-scheme and theme-color
   */
  const snapshot = () => ({
    dark: root.classList.contains("dark"),
    scheme: root.style.colorScheme,
    meta: metaContent(),
  });

  const stored = [null, "light", "dark", "system", "junk", "throws"] as const;
  const cases: Case[] = stored.flatMap((s) => [
    { stored: s, osDark: false },
    { stored: s, osDark: true },
  ]);

  it("is inline in the head, after the theme-color meta", () => {
    expect(script).toBeDefined();
    const head = html.slice(0, html.indexOf("</head>"));
    expect(head.indexOf('id="theme-boot"')).toBeGreaterThan(
      head.indexOf('name="theme-color"')
    );
    expect(head).toContain(`content="${THEME_COLORS.light}"`);
  });

  it.each(cases)(
    "matches the module for stored=$stored osDark=$osDark",
    ({ stored: value, osDark }) => {
      const os = fakeOs(osDark);
      window.matchMedia = os.matchMedia;
      const keys: string[] = [];
      vm.runInNewContext(script ?? "", {
        document,
        matchMedia: os.matchMedia,
        localStorage: {
          getItem: (key: string) => {
            keys.push(key);
            if (value === "throws") throw new Error("blocked");
            return value;
          },
        },
      });
      const fromScript = snapshot();

      root.classList.remove("dark");
      root.style.colorScheme = "";
      document
        .querySelector('meta[name="theme-color"]')
        ?.setAttribute("content", "reset");
      vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
        if (value === "throws") throw new Error("blocked");
        return value;
      });
      stop = startThemeSync();

      expect(keys).toEqual([THEME_STORAGE_KEY]);
      expect(fromScript).toEqual(snapshot());
    }
  );

  it("matches the module when there is no matchMedia", () => {
    Reflect.set(window, "matchMedia", undefined);
    vm.runInNewContext(script ?? "", {
      document,
      localStorage: { getItem: () => null },
    });
    expect(snapshot()).toEqual({
      dark: false,
      scheme: "light",
      meta: THEME_COLORS.light,
    });
  });

  it("has no Content-Security-Policy to block it", () => {
    expect(fs.readFileSync("vercel.json", "utf-8")).not.toMatch(
      /content-security-policy/i
    );
    expect(html).not.toMatch(/content-security-policy/i);
  });
});
