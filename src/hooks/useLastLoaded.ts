import { useState } from "react";

/** The last value that loaded, and the scope it loaded in. */
interface Loaded<T> {
  scope: string;
  value: T;
}

/**
 * Keeps the last loaded result on screen while a new read is pending, so a
 * query whose arguments change (a bigger page, a new toggle) does not blank
 * the view. A value from another scope is never kept: a different filter must
 * show its own loading state, not the previous filter's rows.
 *
 * @param value - The query result, or undefined while it loads
 * @param scope - Identifies what the result is for (e.g. the filter)
 * @returns The current result, or the last one loaded in the same scope, or undefined before any load
 */
export function useLastLoaded<T>(
  value: T | undefined,
  scope: string
): T | undefined {
  const [kept, setKept] = useState<Loaded<T> | null>(null);

  // Remember the loaded value during render (React's derived-state pattern).
  // The guard stops the update once the kept value matches. Convex's useQuery
  // returns the same object while its result is unchanged, so this settles.
  if (value !== undefined && (kept?.scope !== scope || kept.value !== value)) {
    setKept({ scope, value });
  }

  if (value !== undefined) return value;
  return kept?.scope === scope ? kept.value : undefined;
}
