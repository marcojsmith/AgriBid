import { useEffect, useState } from "react";

import { hasSignInHint } from "@/lib/signInHint";

/**
 * The longest a guest prompt is held. Longer than a slow first sign-in (about
 * 6 s throttled), so it only ends the hold when Clerk or the server is not
 * answering.
 */
export const GUEST_HOLD_LIMIT_MS = 10_000;

/**
 * Whether to hold back guest-only prompts such as "Register to bid": only while
 * sign-in is loading and the browser already shows signs of a sign-in. A guest
 * is never held, and after {@link GUEST_HOLD_LIMIT_MS} nobody is, so a visitor
 * can still register or sign in when Clerk fails to load.
 *
 * @param authLoading - `isLoading` from `useConvexAuth`
 * @returns True while guest prompts should be left out, their space kept
 */
export function useGuestHold(authLoading: boolean): boolean {
  const [hinted] = useState(() => hasSignInHint(document.cookie));
  const [expired, setExpired] = useState(false);
  const waiting = authLoading && hinted;

  useEffect(() => {
    if (!waiting) return;
    const timer = setTimeout(() => {
      setExpired(true);
    }, GUEST_HOLD_LIMIT_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [waiting]);

  return waiting && !expired;
}
