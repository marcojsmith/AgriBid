/** Small string helpers shared by the backend and the app. */

/**
 * Use a fallback when a string is missing or empty.
 *
 * `??` keeps an empty string; this treats it as missing.
 *
 * @param value - The string to check
 * @param fallback - Returned when `value` is null, undefined or empty
 * @returns `value`, or `fallback`
 */
export function orIfEmpty(
  value: string | null | undefined,
  fallback: string
): string {
  return value === null || value === undefined || value === ""
    ? fallback
    : value;
}
