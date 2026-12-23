import { describe, expect, it } from "vitest";

import { convexOrigin } from "./convexOrigin";

describe("convexOrigin", () => {
  it("drops the path of an https URL", () => {
    expect(convexOrigin("https://convex.example.com/api/1?x=2")).toBe(
      "https://convex.example.com"
    );
  });

  it("accepts http with a port", () => {
    expect(convexOrigin("http://localhost:3210")).toBe("http://localhost:3210");
  });

  it.each([undefined, "", "not a URL", "ws://convex.example.com"])(
    "returns null for %s",
    (url) => {
      expect(convexOrigin(url)).toBeNull();
    }
  );
});
