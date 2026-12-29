import { matchRoutes, type RouteObject } from "react-router-dom";

/**
 * The route pattern that an address matches, in React Router form (for example
 * `/auction/:id`), so that every address of one page type reports the same pattern.
 *
 * The last match is the page itself: a layout route with no path comes before it.
 *
 * @param routes - The route table
 * @param pathname - The address being shown
 * @returns The matched pattern, or null when nothing in the table matches
 */
export function routePattern(
  routes: RouteObject[],
  pathname: string
): string | null {
  return matchRoutes(routes, pathname)?.at(-1)?.route.path ?? null;
}
