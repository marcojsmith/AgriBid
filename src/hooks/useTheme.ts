import { useSyncExternalStore } from "react";

import {
  getResolvedTheme,
  getThemePreference,
  setThemePreference,
  subscribeToTheme,
  type ResolvedTheme,
  type ThemePreference,
} from "@/lib/theme";

/** What `useTheme` returns. */
export interface Theme {
  /** What the user picked. */
  preference: ThemePreference;
  /** The theme on screen. */
  resolved: ResolvedTheme;
  /** Saves and applies a choice. */
  setPreference: (preference: ThemePreference) => void;
}

/**
 * The theme choice and the theme on screen, re-rendering when either changes.
 * OS and cross-tab changes arrive through `startThemeSync` (started in
 * `main.tsx`).
 *
 * @returns The current theme and its setter
 */
export function useTheme(): Theme {
  const preference = useSyncExternalStore(subscribeToTheme, getThemePreference);
  const resolved = useSyncExternalStore(subscribeToTheme, getResolvedTheme);
  return { preference, resolved, setPreference: setThemePreference };
}
