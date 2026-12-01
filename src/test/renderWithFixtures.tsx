import type { ReactNode } from "react";
import { render } from "@testing-library/react";
import { ConvexProviderWithAuth } from "convex/react";
import { getFunctionName, type FunctionReference } from "convex/server";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { vi, type Mock } from "vitest";

import { BrandingProvider } from "@/contexts/BrandingProvider";
import {
  fixtureClient,
  useFixtureAuth,
  type Answers,
} from "@/pages/fixtureClient";

/**
 * Names a Convex function for an answers map.
 *
 * @param ref - The function reference
 * @returns Its name
 */
export const fnName = (
  ref: FunctionReference<"query" | "mutation">
): string => getFunctionName(ref);

/** Shows where the router is, so a test can assert a navigation. */
function Where() {
  const location = useLocation();
  return (
    <p data-testid="where">
      {location.pathname}
      {location.search}
    </p>
  );
}

/**
 * Renders a page with the real Convex hooks answered from fixtures (no
 * backend), the branding provider and a memory router. Returns spies for the
 * mutations and for the queries' arguments.
 *
 * @param options - What to render
 * @param options.path - The route pattern ("/dashboard/listings/:lotId/sale")
 * @param options.element - The page
 * @param options.url - The starting URL
 * @param options.state - Router state
 * @param options.answers - Query answers by function name
 * @returns The mutation spy and a reader of the args a query was called with
 */
export function renderWithFixtures(options: {
  path: string;
  element: ReactNode;
  url: string;
  state?: unknown;
  answers: Answers;
}): { mutation: Mock; argsOf: (name: string) => unknown[] } {
  const client = fixtureClient(options.answers);
  const mutation = vi.fn().mockResolvedValue(null);
  const watched: { name: string; args: unknown }[] = [];
  const original = client.watchQuery.bind(client);
  Object.assign(client, {
    mutation,
    watchQuery: (ref: FunctionReference<"query">, args: unknown) => {
      watched.push({ name: getFunctionName(ref), args });
      return original(ref, args as never);
    },
  });
  const url = new URL(options.url, "https://test.invalid");
  render(
    <ConvexProviderWithAuth client={client} useAuth={useFixtureAuth}>
      <BrandingProvider>
        <MemoryRouter
          initialEntries={[
            {
              pathname: url.pathname,
              search: url.search,
              state: options.state,
            },
          ]}
        >
          <Routes>
            <Route path={options.path} element={options.element} />
            <Route path="*" element={null} />
          </Routes>
          <Where />
        </MemoryRouter>
      </BrandingProvider>
    </ConvexProviderWithAuth>
  );
  return {
    mutation,
    argsOf: (name) =>
      watched.filter((w) => w.name === name).map((w) => w.args),
  };
}
