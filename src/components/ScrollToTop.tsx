import { useLayoutEffect, useRef } from "react";
import {
  NavigationType,
  useLocation,
  useNavigationType,
} from "react-router-dom";

/**
 * Whether a link's history state asks to stay where the page is.
 *
 * @param state - The location's state
 * @returns True for `{ keepScroll: true }`
 */
function keepsScroll(state: unknown): boolean {
  return (
    typeof state === "object" &&
    state !== null &&
    "keepScroll" in state &&
    state.keepScroll === true
  );
}

/**
 * Starts a newly opened page at the top: the browser keeps the old scroll
 * position when the router changes the address.
 *
 * Back and forward keep the browser's own place, and a change to the query
 * string or `#hash` alone does not scroll. A link whose new page keeps the same
 * content in view passes `state={{ keepScroll: true }}`.
 *
 * A new address with a `#hash` starts at the top too: the page scrolls to its
 * target in a `useEffect`, which runs after this and so wins.
 *
 * Render it inside the routes' `Suspense` boundary, so that it does nothing
 * while the loader stands in for the first page.
 *
 * @returns Nothing
 */
export function ScrollToTop() {
  const { pathname, state } = useLocation();
  const navigationType = useNavigationType();
  const previousPathname = useRef(pathname);

  // A layout effect, so the new page is not painted at the old position first.
  useLayoutEffect(() => {
    if (previousPathname.current === pathname) return;
    previousPathname.current = pathname;
    if (navigationType === NavigationType.Pop || keepsScroll(state)) return;
    window.scrollTo(0, 0);
  }, [pathname, state, navigationType]);

  return null;
}
