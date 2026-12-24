import {
  lazy,
  isValidElement,
  type ComponentType,
  type ReactNode,
} from "react";
import { matchRoutes, type RouteObject } from "react-router-dom";

/** A page module, as a dynamic `import()` returns it. */
type PageModule<P> = () => Promise<{ default: ComponentType<P> }>;

/**
 * `React.lazy` for a route page, keeping the loader so that `preloadRoute` can
 * fetch the file before the page renders.
 *
 * @param load - The page's dynamic import
 * @returns The lazy component with its loader as `preload`
 */
export function lazyPage<P = object>(load: PageModule<P>) {
  return Object.assign(lazy(load), { preload: load });
}

/**
 * Calls `preload` on every lazy page inside a route element.
 *
 * @param node - A route's element, which may wrap the page in guards
 */
function preloadElement(node: ReactNode): void {
  if (!isValidElement<{ children?: ReactNode }>(node)) return;
  const { preload } = node.type as { preload?: () => Promise<unknown> };
  if (preload) {
    // A failed load shows when the page renders and asks for the same file.
    preload().catch(() => undefined);
    return;
  }
  preloadElement(node.props.children);
}

/**
 * Fetches the files of the pages an address will show. A signed-in page sits
 * behind a guard that renders nothing until sign-in is checked, so without this
 * its file is not asked for until then. Only the code is fetched: the page does
 * not render, so none of its queries run.
 *
 * @param routes - The route table
 * @param pathname - The address being shown
 */
export function preloadRoute(routes: RouteObject[], pathname: string): void {
  for (const { route } of matchRoutes(routes, pathname) ?? []) {
    preloadElement(route.element);
  }
}
