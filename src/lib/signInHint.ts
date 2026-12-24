/**
 * Clerk's `__client_uat` cookie, plain or suffixed per instance
 * (`__client_uat_<8 base64url characters>`, `getSuffixedCookieName`).
 */
const CLIENT_UAT = /^__client_uat(_[\w-]{8})?$/;

/**
 * Whether this browser shows signs of a sign-in: a `__client_uat` cookie with a
 * value other than 0. It can be read before Clerk's script has loaded.
 *
 * It is only a hint, possibly stale or from another instance. Use it to decide
 * whether to hold a guest prompt for a moment, never to grant access, show
 * private content, run a query or redirect.
 *
 * @param cookie - The `document.cookie` string
 * @returns True when a sign-in may be about to resolve
 */
export function hasSignInHint(cookie: string): boolean {
  return cookie.split(";").some((pair) => {
    const [name, value] = pair.trim().split("=");
    return CLIENT_UAT.test(name) && Boolean(value) && value !== "0";
  });
}
