import { clsx, type ClassValue } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";
import { ConvexError } from "convex/values";

import { safeCallbackPath } from "./registrationCopy";

/**
 * The named sizes, widths and shadows that `src/index.css` adds to the theme
 * (`--text-*`, `--container-*`, `--shadow-*`). tailwind-merge must know them:
 * otherwise it reads `text-body` as a text colour and `cn("text-body
 * text-muted-foreground")` silently drops the size. `src/lib/theme-tokens.test.ts`
 * fails when this list and `index.css` disagree.
 */
export const THEME_SCALE = {
  text: [
    "meta",
    "bar-title",
    "body",
    "lead",
    "section",
    "title",
    "title-lg",
    "title-xl",
    "title-2xl",
    "price",
    "wordmark",
    "wordmark-lg",
  ],
  container: ["page", "main", "form"],
  shadow: ["float", "toast", "chip-ring"],
} as const;

const twMerge = extendTailwindMerge({
  extend: {
    theme: {
      text: [...THEME_SCALE.text],
      container: [...THEME_SCALE.container],
      shadow: [...THEME_SCALE.shadow],
    },
  },
});

/**
 * Merges class names using tailwind-merge and clsx.
 * @param inputs - Array of class values to merge
 * @returns A merged string of class names
 */
export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/**
 * Validates that a callback URL is a safe relative path.
 * Prevents open redirect vulnerabilities by ensuring the URL starts with '/'
 * and is not a protocol-relative URL (starting with '//').
 *
 * @param url The URL to validate
 * @returns true if the URL is a safe relative path
 */
export function isValidCallbackUrl(
  url: string | null | undefined
): url is string {
  if (!url) return false;
  // Must start with / and not //
  return url.startsWith("/") && !url.startsWith("//");
}

/**
 * The sign-in address that returns the visitor to `returnTo` once they have
 * signed in. An unsafe return path (not a site-relative path) is dropped and
 * the address is plain `/login`. Return paths longer than 512 characters are dropped.
 *
 * @param returnTo - The site path to return to, e.g. `/auctions/a1`
 * @returns `/login?callbackUrl=…`, or `/login` when `returnTo` is unsafe
 */
export function signInHref(returnTo: string): string {
  return returnTo.length <= 512 && safeCallbackPath(returnTo)
    ? `/login?callbackUrl=${encodeURIComponent(returnTo)}`
    : "/login";
}

/**
 * The account creation address for "Register to bid", returning the visitor to
 * `returnTo` afterwards. The same return paths are refused as for
 * {@link signInHref}; the home page needs none.
 *
 * @param returnTo - The site path to return to, e.g. `/auction/l1`
 * @returns `/sign-up?callbackUrl=…`, or `/sign-up`
 */
export function signUpHref(returnTo: string): string {
  return returnTo !== "/" &&
    returnTo.length <= 512 &&
    safeCallbackPath(returnTo)
    ? `/sign-up?callbackUrl=${encodeURIComponent(returnTo)}`
    : "/sign-up";
}

/**
 * Extracts a user-friendly error message from various error types.
 * Safely handles ConvexError: string data is returned as is, and typed error
 * data (e.g. `{ code, message }`) yields its `message` string.
 *
 * @param error - The error to extract a message from
 * @param fallback - The fallback message if no valid message can be extracted
 * @returns A user-friendly error message string
 */
export function getErrorMessage(
  error: unknown,
  fallback = "An error occurred"
): string {
  if (error instanceof ConvexError) {
    const data: unknown = error.data;
    if (typeof data === "string") {
      return data;
    }
    if (typeof data === "object" && data !== null && "message" in data) {
      const { message } = data;
      if (typeof message === "string" && message.length > 0) return message;
    }
    return error.message || fallback;
  }
  if (error instanceof Error) {
    return error.message;
  }
  return fallback;
}
