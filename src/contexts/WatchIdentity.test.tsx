import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { FixtureWatchIdentity, WatchIdentityProvider } from "./WatchIdentity";
import { useWatchIdentity } from "./watchIdentityContext";

vi.mock("@/lib/auth-client", () => ({
  useSession: () => ({ data: { user: { id: "alice" } } }),
}));

describe("watch identity providers", () => {
  it("supplies the signed-in identity", () => {
    expect(
      renderHook(useWatchIdentity, { wrapper: WatchIdentityProvider }).result
        .current
    ).toBe("alice");
  });
  it("supplies an isolated fixture identity", () => {
    expect(
      renderHook(useWatchIdentity, { wrapper: FixtureWatchIdentity }).result
        .current
    ).toBe("fixture-user");
  });
});
