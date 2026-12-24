import { isValidElement, type ReactNode } from "react";
import { Navigate, type RouteObject } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";

import { AdminRoute } from "./components/admin/AdminRoute";
import { RoleProtectedRoute } from "./components/RoleProtectedRoute";
import { clerkPreloadScript } from "./lib/clerkPreload";

/*
 * The preload script picks its pages by path, apart from App's route table.
 * This holds the two together: every guarded route is matched and no public one.
 */

const table = vi.hoisted(() => ({ routes: [] as unknown[] }));
vi.mock("react-router-dom", async () => {
  const actual =
    await vi.importActual<typeof import("react-router-dom")>(
      "react-router-dom"
    );
  return {
    ...actual,
    createRoutesFromChildren: (children: ReactNode) => {
      const routes = actual.createRoutesFromChildren(children);
      table.routes = routes;
      return routes;
    },
  };
});

await import("./App");

/** Public pages that are Clerk's own forms. */
const SIGN_IN_FORMS = ["/login", "/sign-up"];

/**
 * Whether a route element holds a sign-in guard.
 *
 * @param node - The element
 * @returns True when the page is guarded
 */
function isGuard(node: ReactNode): boolean {
  if (!isValidElement<{ children?: ReactNode }>(node)) return false;
  return (
    node.type === AdminRoute ||
    node.type === RoleProtectedRoute ||
    isGuard(node.props.children)
  );
}

/**
 * Whether a route element only sends the visitor elsewhere.
 *
 * @param node - The element
 * @returns True for `Navigate` and the `...Redirect` wrappers around it
 */
function isRedirect(node: ReactNode): boolean {
  if (!isValidElement(node)) return false;
  if (node.type === Navigate) return true;
  return typeof node.type === "function" && node.type.name.endsWith("Redirect");
}

/**
 * Every page address in the table, with whether a guard stands before it.
 *
 * @param routes - The routes at this level
 * @param guarded - Whether a parent route is guarded
 * @returns The addresses, parameters filled in
 */
function pages(
  routes: RouteObject[],
  guarded = false
): { path: string; guarded: boolean }[] {
  return routes.flatMap((route) => {
    const behind = guarded || isGuard(route.element);
    if (route.children) return pages(route.children, behind);
    if (!route.path || isRedirect(route.element)) return [];
    const path = route.path
      .replaceAll(/:[^/]+/g, "x")
      .replaceAll("*", "nowhere");
    return [{ path, guarded: behind }];
  });
}

/**
 * Whether the inline script adds its preload at an address.
 *
 * @param path - The address
 * @returns True when it does
 */
function preloads(path: string): boolean {
  document.head.innerHTML = "";
  window.history.replaceState(null, "", path);
  const script = document.createElement("script");
  script.textContent = clerkPreloadScript("https://clerk.test/clerk.js");
  document.head.append(script);
  return document.head.querySelector('link[rel="preload"]') !== null;
}

describe("Clerk preload paths against the route table", () => {
  const all = pages(table.routes as RouteObject[]);

  it("reads both kinds of page from the table", () => {
    expect(all.filter((p) => p.guarded).length).toBeGreaterThan(30);
    expect(all.filter((p) => !p.guarded).length).toBeGreaterThan(10);
  });

  it.each(all)("$path (guarded: $guarded)", ({ path, guarded }) => {
    expect(preloads(path)).toBe(guarded || SIGN_IN_FORMS.includes(path));
  });
});
