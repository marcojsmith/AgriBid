import type { ReactNode } from "react";
import { renderHook, waitFor } from "@testing-library/react";
import { ConvexProviderWithAuth } from "convex/react";
import { getFunctionName } from "convex/server";
import { api } from "convex/_generated/api";
import { describe, expect, it } from "vitest";

import { FixtureWatchIdentity } from "@/contexts/WatchIdentity";
import { fixtureClient, useFixtureAuth } from "@/pages/fixtureClient";

import { useDisplayedWatches } from "./useDisplayedWatches";

describe("displayed watches with a Convex client", () => {
  it("subscribes to the scoped query with the fixture identity", async () => {
    const requests: unknown[] = [];
    const client = fixtureClient({
      [getFunctionName(api.watchlist.getWatchedLotIdsForLots)]: (
        args: unknown
      ) => {
        requests.push(args);
        return ["l1"];
      },
    });
    const wrapper = ({ children }: { children: ReactNode }) => (
      <FixtureWatchIdentity>
        <ConvexProviderWithAuth client={client} useAuth={useFixtureAuth}>
          {children}
        </ConvexProviderWithAuth>
      </FixtureWatchIdentity>
    );
    const { result } = renderHook(
      () => useDisplayedWatches(["l1", "l2"], true),
      { wrapper }
    );
    await waitFor(() => {
      expect(result.current.watchedIds.has("l1")).toBe(true);
    });
    expect(requests).toContainEqual({
      lotIds: ["l1", "l2"],
      viewerId: "fixture-user",
    });
  });
});
