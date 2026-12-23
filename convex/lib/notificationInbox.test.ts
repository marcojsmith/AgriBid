import { afterEach, describe, expect, it, vi } from "vitest";

import type { Id } from "../_generated/dataModel";
import { decodeInboxCursor, encodeInboxCursor } from "./notificationInbox";

const CURSOR = {
  createdAt: 1795505700744,
  id: "md75rxd7tzff1ng634yktnent58jvxnp" as Id<"notifications">,
};

describe("inbox cursor", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("round-trips in the Convex runtime, which has no Buffer", () => {
    vi.stubGlobal("Buffer", undefined);
    const encoded = encodeInboxCursor(CURSOR);
    expect(encoded).not.toBe("");
    expect(decodeInboxCursor(encoded)).toEqual(CURSOR);
  });

  it("keeps the format of cursors already sent to clients", () => {
    const issued =
      "eyJjcmVhdGVkQXQiOjE3OTU1MDU3MDA3NDQsImlkIjoibWQ3NXJ4ZDd0emZmMW5nNjM0eWt0bmVudDU4anZ4bnAifQ==";
    expect(encodeInboxCursor(CURSOR)).toBe(issued);
    expect(decodeInboxCursor(issued)).toEqual(CURSOR);
  });

  it("encodes no position as an empty string", () => {
    expect(encodeInboxCursor(null)).toBe("");
  });

  it.each([
    ["missing", null],
    ["empty", ""],
    ["not base64", "%%%"],
    ["not JSON", btoa("nope")],
    ["the wrong shape", btoa(JSON.stringify({ createdAt: "1", id: 2 }))],
  ])("starts from the top when the cursor is %s", (_name, cursor) => {
    expect(decodeInboxCursor(cursor)).toBeNull();
  });
});
