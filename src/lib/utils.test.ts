import { describe, it, expect } from "vitest";
import { ConvexError } from "convex/values";

import {
  cn,
  isValidCallbackUrl,
  getErrorMessage,
  signInHref,
  signUpHref,
} from "./utils";

describe("signInHref", () => {
  it("rejects callbacks longer than 512 characters", () => {
    expect(signInHref(`/${"a".repeat(511)}`)).not.toBe("/login");
    expect(signInHref(`/${"a".repeat(512)}`)).toBe("/login");
  });

  it("sends a guest to sign in and back to the page they came from", () => {
    expect(signInHref("/auctions/a1")).toBe(
      "/login?callbackUrl=%2Fauctions%2Fa1"
    );
  });

  it("keeps a query string inside the return path", () => {
    expect(signInHref("/auction/l1?bid=next")).toBe(
      "/login?callbackUrl=%2Fauction%2Fl1%3Fbid%3Dnext"
    );
  });

  it("drops an unsafe return path rather than redirecting off site", () => {
    expect(signInHref("/\\evil.example")).toBe("/login");
    expect(signInHref("/\t/evil.example")).toBe("/login");
    expect(signInHref("//evil.example")).toBe("/login");
    expect(signInHref("https://evil.example")).toBe("/login");
  });
});

describe("signUpHref", () => {
  it("opens account creation and keeps the return path", () => {
    expect(signUpHref("/auction/l1?bid=next")).toBe(
      "/sign-up?callbackUrl=%2Fauction%2Fl1%3Fbid%3Dnext"
    );
  });

  it("carries no return path for the home page", () => {
    expect(signUpHref("/")).toBe("/sign-up");
  });

  it.each([
    "//evil.example",
    "https://evil.example",
    "/\\evil.example",
    "/\t/evil.example",
    `/${"a".repeat(512)}`,
  ])("drops the unsafe return path %s", (url) => {
    expect(signUpHref(url)).toBe("/sign-up");
  });
});

describe("cn", () => {
  it("merges class names", () => {
    const result = cn("foo", "bar");
    expect(result).toBe("foo bar");
  });

  it("handles conditional classes", () => {
    // Annotated as boolean so the conditional-class branch of `cn` is exercised
    const isBar = false as boolean;
    const result = cn("foo", isBar && "bar", "baz");
    expect(result).toBe("foo baz");
  });

  it("handles arrays", () => {
    const result = cn(["foo", "bar"]);
    expect(result).toBe("foo bar");
  });

  it("handles objects", () => {
    const result = cn({ foo: true, bar: false });
    expect(result).toBe("foo");
  });

  it("resolves tailwind conflicts", () => {
    // p-4 and p-8 are conflicting padding classes, p-8 should win
    expect(cn("p-4 p-8")).toBe("p-8");
  });
});

describe("isValidCallbackUrl", () => {
  it("returns true for valid relative paths", () => {
    expect(isValidCallbackUrl("/dashboard")).toBe(true);
    expect(isValidCallbackUrl("/")).toBe(true);
    expect(isValidCallbackUrl("/path/to/page")).toBe(true);
  });

  it("returns false for empty string", () => {
    expect(isValidCallbackUrl("")).toBe(false);
  });

  it("returns false for null/undefined", () => {
    expect(isValidCallbackUrl(null)).toBe(false);
    expect(isValidCallbackUrl(undefined)).toBe(false);
  });

  it("returns false for absolute URLs", () => {
    expect(isValidCallbackUrl("https://example.com")).toBe(false);
    expect(isValidCallbackUrl("http://example.com")).toBe(false);
  });

  it("returns false for protocol-relative URLs", () => {
    expect(isValidCallbackUrl("//example.com")).toBe(false);
  });

  it("returns false for relative paths starting with //", () => {
    expect(isValidCallbackUrl("//path")).toBe(false);
  });
});

describe("getErrorMessage", () => {
  it("extracts message from Error", () => {
    const error = new Error("Test error");
    expect(getErrorMessage(error)).toBe("Test error");
  });

  it("extracts data from ConvexError when it's a string", () => {
    const error = new ConvexError("Convex error data");
    expect(getErrorMessage(error)).toBe("Convex error data");
  });

  it("uses the message of typed ConvexError data", () => {
    const error = new ConvexError({
      code: "SELLER_DETAILS_REQUIRED",
      message: "Add your seller details in Account before you send a lot.",
      missing: ["sellerType"],
    });
    expect(getErrorMessage(error)).toBe(
      "Add your seller details in Account before you send a lot."
    );
  });

  it("falls back to the error message when object data has no message", () => {
    const error = new ConvexError({ code: "INVALID_INPUT", message: 5 });
    expect(getErrorMessage(error)).toContain("INVALID_INPUT");
  });

  it("falls back to default fallback if ConvexError message is missing", () => {
    const error = new (class extends ConvexError<{ message?: string }> {
      constructor() {
        super({});
        this.message = "";
      }
    })();
    expect(getErrorMessage(error, "Fallback")).toBe("Fallback");
  });

  it("returns fallback for unknown error types", () => {
    expect(getErrorMessage("string error")).toBe("An error occurred");
    expect(getErrorMessage(123)).toBe("An error occurred");
    expect(getErrorMessage(null)).toBe("An error occurred");
  });

  it("uses custom fallback when provided for unknown types", () => {
    expect(getErrorMessage("string error", "Custom fallback")).toBe(
      "Custom fallback"
    );
  });

  it("handles non-Error objects with message property", () => {
    expect(getErrorMessage({ message: "Custom" }, "Fallback")).toBe("Fallback");
  });
});
