import { useCallback, useSyncExternalStore } from "react";

/**
 * Returns the window.matchMedia function, or undefined when unavailable
 * (SSR or environments without matchMedia support).
 *
 * @returns The matchMedia function, or undefined if unavailable
 */
const getMatchMedia = (): ((query: string) => MediaQueryList) | undefined => {
  if (typeof window === "undefined") return undefined;
  if (typeof window.matchMedia !== "function") return undefined;
  return (query) => window.matchMedia(query);
};

/**
 * Custom hook to detect media query matches.
 *
 * Reads the match during render, so there is no layout jump.
 * @param query - The media query to match
 * @returns Whether the media query matches
 */
export function useMediaQuery(query: string) {
  const subscribe = useCallback(
    (onChange: () => void) => {
      const media = getMatchMedia()?.(query);
      media?.addEventListener("change", onChange);
      return () => {
        media?.removeEventListener("change", onChange);
      };
    },
    [query]
  );

  return useSyncExternalStore(
    subscribe,
    () => getMatchMedia()?.(query).matches ?? false
  );
}
