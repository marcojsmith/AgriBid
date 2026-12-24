import { afterEach, describe, expect, it } from "vitest";

import { clerkPreloadScript, clerkScriptUrl } from "./clerkPreload";

const keyFor = (prefix: string, host: string) =>
  `${prefix}_${btoa(`${host}$`)}`;

const URL_ =
  "https://example.clerk.accounts.dev/npm/@clerk/clerk-js@5/dist/clerk.browser.js";

/**
 * Runs the inline script as the browser would.
 *
 * @param path - The address it runs on
 * @returns The preload link it added, if any
 */
function run(path: string): HTMLLinkElement | null {
  window.history.replaceState(null, "", path);
  const script = document.createElement("script");
  script.textContent = clerkPreloadScript(URL_);
  document.head.append(script);
  return document.head.querySelector<HTMLLinkElement>('link[rel="preload"]');
}

afterEach(() => {
  document.head.innerHTML = "";
});

describe("clerkScriptUrl", () => {
  it.each([
    ["pk_test", "example.clerk.accounts.dev"],
    ["pk_live", "clerk.example.com"],
  ])("takes the host from a %s key", (prefix, host) => {
    expect(clerkScriptUrl(keyFor(prefix, host))).toBe(
      `https://${host}/npm/@clerk/clerk-js@5/dist/clerk.browser.js`
    );
  });

  it.each([undefined, "", "pk_test_", "not-a-key", "sk_test_abc"])(
    "returns null for %s",
    (key) => {
      expect(clerkScriptUrl(key)).toBeNull();
    }
  );
});

describe("clerkPreloadScript", () => {
  it.each([
    "/dashboard/bids",
    "/dashboard/listings/l1/review",
    "/admin",
    "/admin/users",
    "/account",
    "/account/seller",
    "/register",
    "/register/id",
    "/sell",
    "/notifications",
    "/support/tickets/t1",
    "/login",
    "/sign-up?callbackUrl=%2F",
  ])("preloads on %s, which waits for Clerk", (path) => {
    const link = run(path);
    expect(link?.getAttribute("href")).toBe(URL_);
    expect(link?.getAttribute("as")).toBe("script");
    expect(link?.getAttribute("crossorigin")).toBe("anonymous");
    expect(link?.getAttribute("fetchpriority")).toBe("low");
  });

  it("cannot close its own script tag from the address", () => {
    const hostile = "https://clerk.test/</script><b>";
    expect(clerkPreloadScript(hostile)).not.toContain("<");

    const script = document.createElement("script");
    window.history.replaceState(null, "", "/login");
    script.textContent = clerkPreloadScript(hostile);
    document.head.append(script);
    expect(
      document.head.querySelector('link[rel="preload"]')?.getAttribute("href")
    ).toBe(hostile);
  });

  // An earlier Clerk makes Convex hold a public page's queries for the token.
  it.each([
    "/",
    "/?lots=all",
    "/auction/1",
    "/auctions",
    "/auctions/1",
    "/sellers/a-seller",
    "/support",
    "/faq",
    "/accounting",
  ])("leaves the public page %s alone", (path) => {
    expect(run(path)).toBeNull();
  });
});
