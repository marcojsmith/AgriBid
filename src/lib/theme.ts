/**
 * The light/dark theme (ADR 0054). The choice is kept per browser in
 * localStorage; "system" (shown as "Device") follows the operating system.
 *
 * `index.html` repeats the read-and-apply logic in a small inline script so the
 * first paint is already right. `theme.test.ts` runs that script and fails if it
 * drifts from this module.
 */

/** What the user picked. */
export type ThemePreference = "system" | "light" | "dark";

/** The theme actually shown. */
export type ResolvedTheme = "light" | "dark";

/** localStorage key of the choice. Also written in `index.html`. */
export const THEME_STORAGE_KEY = "agribid-theme";

/**
 * Browser chrome colour per theme: the brand green in light, the dark page
 * background (`--background`) in dark. Also written in `index.html`.
 */
export const THEME_COLORS: Record<ResolvedTheme, string> = {
  light: "#2D533B",
  dark: "#111312",
};

const DARK_QUERY = "(prefers-color-scheme: dark)";

const listeners = new Set<() => void>();

/** The choice of this tab when it could not be saved. */
let unsaved: ThemePreference | null = null;

const parsePreference = (value: string | null): ThemePreference =>
  value === "light" || value === "dark" ? value : "system";

/**
 * The stored choice.
 *
 * @returns The preference; "system" when nothing usable is stored
 */
export function getThemePreference(): ThemePreference {
  if (unsaved !== null) return unsaved;
  try {
    return parsePreference(localStorage.getItem(THEME_STORAGE_KEY));
  } catch {
    return "system";
  }
}

const darkQuery = (): MediaQueryList | undefined =>
  typeof window.matchMedia === "function"
    ? window.matchMedia(DARK_QUERY)
    : undefined;

/**
 * The theme to show for the current choice.
 *
 * @returns "dark" or "light"
 */
export function getResolvedTheme(): ResolvedTheme {
  const preference = getThemePreference();
  if (preference !== "system") return preference;
  return darkQuery()?.matches ? "dark" : "light";
}

/** Puts the current theme on the page and tells the subscribers. */
function sync(): void {
  const theme = getResolvedTheme();
  const root = document.documentElement;
  root.classList.toggle("dark", theme === "dark");
  // Native controls, scrollbars and the page canvas follow this.
  root.style.colorScheme = theme;
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute("content", THEME_COLORS[theme]);
  listeners.forEach((listener) => {
    listener();
  });
}

/**
 * Saves and applies a new choice. It still applies in this tab when storage is
 * blocked or full.
 *
 * @param preference - The new choice
 */
export function setThemePreference(preference: ThemePreference): void {
  try {
    localStorage.setItem(THEME_STORAGE_KEY, preference);
    unsaved = null;
  } catch {
    unsaved = preference;
  }
  sync();
}

/**
 * Subscribes to theme changes.
 *
 * @param listener - Called after the theme is applied
 * @returns Unsubscribes
 */
export function subscribeToTheme(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Applies the theme and keeps it current: OS changes (while on "system") and
 * choices made in other tabs. Call once when the app starts, so it also works on
 * pages that show no picker.
 *
 * @returns Stops listening
 */
export function startThemeSync(): () => void {
  const media = darkQuery();
  const onStorage = (event: StorageEvent) => {
    // A null key means storage was cleared.
    if (event.key !== null && event.key !== THEME_STORAGE_KEY) return;
    unsaved = null;
    sync();
  };
  media?.addEventListener("change", sync);
  window.addEventListener("storage", onStorage);
  sync();
  return () => {
    media?.removeEventListener("change", sync);
    window.removeEventListener("storage", onStorage);
  };
}
