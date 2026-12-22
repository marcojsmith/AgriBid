/**
 * Recovery from stale page files. A deploy replaces the hashed `/assets/*`
 * chunks, so a tab opened before it fails to load the next lazy route. A full
 * reload fetches the new `index.html`. It waits for saves still on their way,
 * and runs automatically at most once in ten minutes per tab.
 */

/** sessionStorage key holding when the last automatic reload ran (ms). */
export const CHUNK_RELOAD_KEY = "agribid:chunk-reload";

/** How long after an automatic reload before another one may run. */
export const CHUNK_RELOAD_COOLDOWN_MS = 10 * 60 * 1000;

/** The longest a reload waits for unsent work before it is abandoned. */
export const CHUNK_RELOAD_WAIT_MS = 5000;

/** How often the wait checks. The first check is one interval after the error. */
const POLL_MS = 100;

/** The browsers' wordings for a failed dynamic import, plus Vite's CSS preload. */
const CHUNK_ERROR_PATTERN =
  /failed to fetch dynamically imported module|error loading dynamically imported module|importing a module script failed|unable to preload css/i;

let hasUnsentWork: () => boolean = () => false;

/**
 * Tell the reload what it must wait for, such as Convex mutations in flight.
 *
 * @param check - Returns true while a reload would lose work
 */
export function setUnsentWorkCheck(check: () => boolean): void {
  hasUnsentWork = check;
}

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
 * Whether the last automatic reload is old enough to allow another.
 *
 * @returns True when there was none or the cooldown has passed
 */
function cooldownPassed(): boolean {
  const last = window.sessionStorage.getItem(CHUNK_RELOAD_KEY);
  if (last === null) return true;
  // An unreadable value could hide a reload that just ran.
  return (
    /^\d+$/.test(last) && Date.now() - Number(last) >= CHUNK_RELOAD_COOLDOWN_MS
  );
}

/**
 * Reload the page for a failed dynamic import once unsent work has gone. The
 * wait lets React run unmount effects first, which is where a form saves what
 * is left. No reload when offline, within the cooldown, or when sessionStorage
 * cannot record the attempt, because without the record it could repeat.
 *
 * @param error - The caught value
 * @param onAbandon - Called if a scheduled reload is given up
 * @returns A function that cancels the scheduled reload, or null when none
 *   was scheduled
 */
export function scheduleStaleChunkReload(
  error: unknown,
  onAbandon: () => void
): (() => void) | null {
  if (!isChunkLoadError(error) || !navigator.onLine) return null;
  try {
    if (!cooldownPassed()) return null;
  } catch {
    return null;
  }

  const deadline = Date.now() + CHUNK_RELOAD_WAIT_MS;
  let timer: ReturnType<typeof setTimeout>;
  const check = () => {
    if (hasUnsentWork()) {
      if (Date.now() >= deadline) onAbandon();
      else timer = setTimeout(check, POLL_MS);
      return;
    }
    if (!navigator.onLine) {
      onAbandon();
      return;
    }
    try {
      window.sessionStorage.setItem(CHUNK_RELOAD_KEY, String(Date.now()));
    } catch {
      onAbandon();
      return;
    }
    window.location.reload();
  };
  timer = setTimeout(check, POLL_MS);
  return () => {
    clearTimeout(timer);
  };
}
