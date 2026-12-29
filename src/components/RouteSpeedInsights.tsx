import { SpeedInsights } from "@vercel/speed-insights/react";
import { useLocation, type RouteObject } from "react-router-dom";

import { routePattern } from "../lib/routePattern";

/**
 * Reports page speed to Vercel under the route pattern of the current address,
 * so that all lots count as one page type rather than one row per lot.
 *
 * It is given the pattern, not the address, because the dashboard would otherwise
 * group by full path. It is rendered outside the routes' `Suspense` boundary,
 * so it is mounted and reports while the page's file is still loading.
 *
 * @param props - The route table to match the address against
 * @param props.routes - The route table; its catch-all reports as `*`
 * @returns The Speed Insights script, which renders nothing
 */
export function RouteSpeedInsights({ routes }: { routes: RouteObject[] }) {
  const { pathname } = useLocation();
  return <SpeedInsights route={routePattern(routes, pathname)} />;
}
