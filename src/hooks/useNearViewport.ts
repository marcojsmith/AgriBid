import { useCallback, useEffect, useRef, useState } from "react";

/**
 * How near counts: 600px below the screen. The large top margin also counts an
 * element already scrolled past, so a jump to the foot of the page (which never
 * shows the element) still reports it.
 */
const NEAR_MARGIN = "100000px 0px 600px 0px";

/**
 * Tells whether an element has come near the screen, so data below the fold can
 * be loaded late. Once true it stays true. Where the browser has no
 * `IntersectionObserver` it is true as soon as the element mounts.
 *
 * Returns a callback ref, so the observer is set up whenever the element
 * mounts, even if it renders after the first paint.
 *
 * @returns `[ref, near]`: pass `ref` to the element
 */
export function useNearViewport(): [(node: Element | null) => void, boolean] {
  const [near, setNear] = useState(false);
  const observer = useRef<IntersectionObserver | null>(null);

  const ref = useCallback((node: Element | null) => {
    observer.current?.disconnect();
    observer.current = null;
    if (!node) return;
    if (typeof IntersectionObserver === "undefined") {
      setNear(true);
      return;
    }
    const next = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return;
        next.disconnect();
        setNear(true);
      },
      { rootMargin: NEAR_MARGIN }
    );
    next.observe(node);
    observer.current = next;
  }, []);

  useEffect(() => () => observer.current?.disconnect(), []);

  return [ref, near];
}
