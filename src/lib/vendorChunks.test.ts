import { describe, expect, it } from "vitest";

import { VENDOR_GROUPS } from "./vendorChunks";

/**
 * The chunk a module would be put in.
 *
 * @param id - The module's path
 * @returns The chunk name, or undefined for app code
 */
const groupOf = (id: string) =>
  VENDOR_GROUPS.find((group) => group.test.test(id))?.name;

describe("VENDOR_GROUPS", () => {
  it.each([
    ["react", "vendor-react"],
    ["react-dom", "vendor-react"],
    ["scheduler", "vendor-react"],
    ["react-router", "vendor-router"],
    ["react-router-dom", "vendor-router"],
    ["convex", "vendor-convex"],
    ["@clerk/shared", "vendor-clerk"],
    ["swr", "vendor-clerk"],
    ["sonner", "vendor-sonner"],
  ])("puts %s in %s, on either path separator", (name, chunk) => {
    expect(groupOf(`/repo/node_modules/${name}/dist/index.js`)).toBe(chunk);
    const windows = `C:\\repo\\node_modules\\${name.replace("/", "\\")}\\index.js`;
    expect(groupOf(windows)).toBe(chunk);
  });

  it.each([
    "/repo/node_modules/react-markdown/index.js",
    "/repo/node_modules/react-helmet-async/lib/index.js",
    "/repo/node_modules/@radix-ui/react-menu/dist/index.mjs",
    "/repo/src/lib/convexOrigin.ts",
    "/repo/convex/constants.ts",
  ])("leaves %s to the bundler", (id) => {
    expect(groupOf(id)).toBeUndefined();
  });
});
