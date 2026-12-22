import { useLayoutEffect, useRef, useSyncExternalStore } from "react";

/** A query's result, with loading and failure reported separately. */
export type QueryResult<T> = T | Error | undefined;

// Convex drives renders. The fallback changes only when a result or error
// commits, so it does not need a separate subscription.
const subscribeToLastResult = () => () => undefined;

/**
 * Keeps the last good result while a query with new arguments loads.
 * @param result - The latest result, error or nothing yet.
 * @returns The last good value, or undefined after an error.
 */
export function useLastResult<T>(result: QueryResult<T>): T | undefined {
  const last = useRef<T>(undefined);
  useLayoutEffect(() => {
    if (result !== undefined) {
      last.current = result instanceof Error ? undefined : result;
    }
  }, [result]);
  return useSyncExternalStore(subscribeToLastResult, () =>
    result instanceof Error ? undefined : (result ?? last.current)
  );
}
