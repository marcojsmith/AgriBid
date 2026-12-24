import { parsePublishableKey } from "@clerk/shared/keys";
import { clerkJsScriptUrl } from "@clerk/shared/loadClerkJsScript";

/**
 * The address `ClerkProvider` will load Clerk's script from. It is built by
 * Clerk's own function, so it follows the publishable key and Clerk's major
 * version.
 *
 * @param publishableKey - `VITE_CLERK_PUBLISHABLE_KEY`
 * @returns The script URL, or null without a readable key
 */
export function clerkScriptUrl(
  publishableKey: string | undefined
): string | null {
  if (!publishableKey || !parsePublishableKey(publishableKey)) return null;
  return clerkJsScriptUrl({ publishableKey });
}

/**
 * The inline script that `vite.config.ts` writes into `index.html` to fetch
 * Clerk's script alongside the bundle: left to `ClerkProvider` it is not asked
 * for until the bundle has downloaded and run.
 *
 * It does so only on pages that wait for Clerk: the guarded ones and its own
 * sign-in forms. Never on a public page. Convex holds new queries while it
 * fetches a signed-in visitor's token, so an earlier Clerk would make the
 * page's public content wait for sign-in (ADR 0037).
 *
 * @param url - From {@link clerkScriptUrl}
 * @returns The script's source
 */
export function clerkPreloadScript(url: string): string {
  // `crossorigin` as on Clerk's own script tag, or the download is not reused.
  return `(function () {
  var waits = /^\\/(dashboard|admin|account|register|sell|notifications|support\\/tickets|login|sign-up)(\\/|$)/;
  if (!waits.test(location.pathname)) return;
  var link = document.createElement("link");
  link.setAttribute("rel", "preload");
  link.setAttribute("as", "script");
  link.setAttribute("href", ${JSON.stringify(url).replaceAll("<", "\\u003c")});
  link.setAttribute("crossorigin", "anonymous");
  link.setAttribute("fetchpriority", "low");
  document.head.appendChild(link);
})();`;
}
