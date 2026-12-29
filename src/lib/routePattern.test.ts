import type { RouteObject } from "react-router-dom";
import { describe, expect, it } from "vitest";

import { routePattern } from "./routePattern";

/** A table shaped like the app's: absolute paths, a layout route with no path, and a catch-all. */
const routes: RouteObject[] = [
  { path: "/" },
  { path: "/auction/:id" },
  { element: null, children: [{ path: "/admin/auctions/:id" }] },
  { path: "*" },
];

describe("routePattern", () => {
  it("returns the path of a static route", () => {
    expect(routePattern(routes, "/")).toBe("/");
  });

  it("returns the pattern for an address with a value in it", () => {
    expect(routePattern(routes, "/auction/abc")).toBe("/auction/:id");
  });

  it("returns the child's pattern for a child of a layout route with no path", () => {
    expect(routePattern(routes, "/admin/auctions/abc")).toBe(
      "/admin/auctions/:id"
    );
  });

  it("returns * for an address the table does not declare", () => {
    expect(routePattern(routes, "/no/such/page")).toBe("*");
  });

  it("returns null when nothing matches and the table has no catch-all", () => {
    expect(routePattern([{ path: "/" }], "/no/such/page")).toBeNull();
  });
});
