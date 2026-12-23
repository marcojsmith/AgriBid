/**
 * The origin of the Convex backend, for the `preconnect` hint that
 * `vite.config.ts` writes into `index.html`.
 *
 * @param url - The configured backend URL (`VITE_CONVEX_URL`)
 * @returns The origin of an http(s) URL, otherwise null
 */
export function convexOrigin(url: string | undefined): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" || parsed.protocol === "http:"
      ? parsed.origin
      : null;
  } catch {
    return null;
  }
}
