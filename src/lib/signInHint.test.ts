import { describe, expect, it } from "vitest";

import { hasSignInHint } from "./signInHint";

describe("hasSignInHint", () => {
  it.each([
    ["no cookies", ""],
    ["only other cookies", "theme=dark; __session=abc"],
    ["signed out", "__client_uat=0"],
    ["signed out, suffixed too", "__client_uat=0; __client_uat_Ab-_12xY=0"],
    ["an empty value", "__client_uat="],
    ["a look-alike name", "x__client_uat=1700000000"],
    ["a longer look-alike", "__client_uat_extra_long=1700000000"],
  ])("is false for %s", (_case, cookie) => {
    expect(hasSignInHint(cookie)).toBe(false);
  });

  it.each([
    ["the plain cookie", "__client_uat=1700000000"],
    ["the suffixed cookie", "theme=dark; __client_uat_Ab-_12xY=1700000000"],
    ["one of the two", "__client_uat=0; __client_uat_Ab-_12xY=1700000000"],
  ])("is true for %s", (_case, cookie) => {
    expect(hasSignInHint(cookie)).toBe(true);
  });
});
