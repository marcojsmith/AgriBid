import { ConvexError } from "convex/values";
import { describe, expect, it } from "vitest";

import { getRateLimit } from "./rateLimitError";

const refusal = {
  code: "RATE_LIMITED",
  message: "Too many saves. Try again in 1 second.",
  retryAfterMs: 1000,
};

describe("getRateLimit", () => {
  it("reads a limit refusal", () => {
    expect(getRateLimit(new ConvexError(refusal))).toEqual({
      message: refusal.message,
      retryAfterMs: 1000,
    });
  });

  it.each([
    ["a plain error", new Error("nope")],
    ["a message-only ConvexError", new ConvexError("nope")],
    ["another code", new ConvexError({ ...refusal, code: "OTHER" })],
    [
      "no message",
      new ConvexError({ code: "RATE_LIMITED", retryAfterMs: 1000 }),
    ],
    ["no retry time", new ConvexError({ code: "RATE_LIMITED", message: "x" })],
  ])("is null for %s", (_name, error) => {
    expect(getRateLimit(error)).toBeNull();
  });
});
