import { useEffect, useRef } from "react";
import { useLocation } from "react-router-dom";

/**
 * The registration step last shown. Kept outside React because every step
 * mounts its own layout.
 */
let shownStep: string | null = null;

/** Forgets the last step, as on a fresh page load. For tests. */
export function resetStepFocus(): void {
  shownStep = null;
}

/**
 * When the registration step changes, scrolls to the top and moves focus to
 * the step's heading. Nothing happens on the first step shown, or when only
 * the data on the same step changes.
 *
 * @returns A ref for the heading, which needs `tabIndex={-1}`
 */
export function useStepFocus() {
  const heading = useRef<HTMLHeadingElement>(null);
  const { pathname } = useLocation();

  useEffect(() => {
    if (shownStep !== null && shownStep !== pathname) {
      window.scrollTo(0, 0);
      heading.current?.focus({ preventScroll: true });
    }
    shownStep = pathname;
  }, [pathname]);

  return heading;
}
