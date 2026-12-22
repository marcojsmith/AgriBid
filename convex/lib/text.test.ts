import { describe, it, expect } from "vitest";

import { orIfEmpty } from "./text";

describe("orIfEmpty", () => {
  it.each([undefined, null, ""])("uses the fallback for %j", (value) => {
    expect(orIfEmpty(value, "none")).toBe("none");
  });

  it.each(["a", " ", "0"])("keeps %j", (value) => {
    expect(orIfEmpty(value, "none")).toBe(value);
  });
});
