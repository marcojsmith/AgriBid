/**
 * Recovery from stale page files. A deploy replaces the hashed `/assets/*`
 * chunks, so a tab opened before it fails to load the next lazy route. A full
 * reload fetches the new `index.html`; it is tried once per tab session.
 */

/** sessionStorage key that stops a second automatic reload. */
export const CHUNK_RELOAD_KEY = "agribid:chunk-reload";

/** The browsers' wordings for a failed dynamic import, plus Vite's CSS preload. */
const CHUNK_ERROR_PATTERN =
  /failed to fetch dynamically imported module|error loading dynamically imported module|importing a module script failed|unable to preload css/i;

/**
 * Whether an error is a page file that could not be loaded.
 *
 * @param error - The caught value
 * @returns True for a failed dynamic import
 */
export function isChunkLoadError(error: unknown): boolean {
  return error instanceof Error && CHUNK_ERROR_PATTERN.test(error.message);
}

/**
 * Reload the page for a failed dynamic import, at most once per tab session.
 * Does nothing when offline, or when sessionStorage cannot record the attempt,
 * because without the record a reload could repeat for ever.
 *
 * @param error - The caught value
 * @returns True when a reload was started
 */
export function reloadOnceForStaleChunk(error: unknown): boolean {
  if (!isChunkLoadError(error) || !navigator.onLine) return false;
  try {
    if (window.sessionStorage.getItem(CHUNK_RELOAD_KEY) !== null) return false;
    window.sessionStorage.setItem(CHUNK_RELOAD_KEY, "1");
  } catch {
    return false;
  }
  window.location.reload();
  return true;
}
