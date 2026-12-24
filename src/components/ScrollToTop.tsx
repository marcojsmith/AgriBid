import { useLayoutEffect, useRef } from "react";
import {
  NavigationType,
  useLocation,
  useNavigationType,
} from "react-router-dom";

/**
 * Starts a newly opened page at the top: the browser keeps the old scroll
 * position when the router changes the address.
 *
 * Back and forward keep the browser's own place, an address with a `#hash` is
 * left to the page, and a change to the query string alone does not scroll.
 *
 * Render it inside the routes' `Suspense` boundary, so that for a lazy page it
 * runs when the page is shown rather than when the link is pressed.
 *
 * @returns Nothing
 */
export function ScrollToTop() {
  const { pathname, hash } = useLocation();
  const navigationType = useNavigationType();
  const previousPathname = useRef(pathname);

  // A layout effect, so the new page is not painted at the old position first.
  useLayoutEffect(() => {
    if (previousPathname.current === pathname) return;
    previousPathname.current = pathname;
    if (navigationType === NavigationType.Pop || hash) return;
    window.scrollTo(0, 0);
  }, [pathname, hash, navigationType]);

  return null;
}
