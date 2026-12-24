import { afterEach, describe, expect, it, vi } from "vitest";

describe("loadMenus", () => {
  afterEach(() => {
    vi.doUnmock("./menus");
    vi.resetModules();
  });

  it("keeps one load, and forgets it when it fails", async () => {
    vi.doMock("./menus", () => {
      throw new Error("Failed to fetch dynamically imported module");
    });
    const { loadMenus } = await import("./loadMenus");
    const first = loadMenus();
    expect(loadMenus()).toBe(first);
    await expect(first).rejects.toThrow();

    vi.doMock("./menus", () => ({ UserDropdown: "account" }));
    const second = loadMenus();
    expect(second).not.toBe(first);
    await expect(second).resolves.toMatchObject({ UserDropdown: "account" });
    expect(loadMenus()).toBe(second);
  });
});
