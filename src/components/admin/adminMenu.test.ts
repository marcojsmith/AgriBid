import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  ADMIN_NAV_GROUPS,
  findActiveAdminNav,
  useAdminNavState,
} from "./adminMenu";

const KEY = "agribid.admin.navGroup";

describe("ADMIN_NAV_GROUPS", () => {
  it("has the five groups in menu order", () => {
    expect(ADMIN_NAV_GROUPS.map((group) => group.label)).toEqual([
      "Lots and sales",
      "Money",
      "People",
      "Content",
      "System",
    ]);
  });

  it("links every admin page once, with no duplicate targets", () => {
    const targets = ADMIN_NAV_GROUPS.flatMap((group) =>
      group.items.map((item) => item.to)
    );
    expect(new Set(targets).size).toBe(targets.length);
    for (const to of [
      "/admin/lots",
      "/admin/auctions",
      "/admin/marketplace",
      "/admin/moderation",
      "/admin/equipment-catalog",
      "/admin/payments",
      "/admin/deposits",
      "/admin/finance?tab=payouts",
      "/admin/finance",
      "/admin/finance?tab=accounting",
      "/admin/fees",
      "/admin/users",
      "/admin/seller-bios",
      "/admin/support",
      "/admin/announcements",
      "/admin/faq",
      "/admin/legal",
      "/admin/seo",
      "/admin/settings",
      "/admin/business-info",
      "/admin/api-access",
      "/admin/performance",
      "/admin/audit",
      "/admin/error-reports",
    ]) {
      expect(targets).toContain(to);
    }
  });
});

describe("findActiveAdminNav", () => {
  it("treats /admin and the old /admin/dashboard as Today", () => {
    expect(findActiveAdminNav("/admin", "")).toEqual({
      groupId: null,
      to: "/admin",
    });
    expect(findActiveAdminNav("/admin/dashboard", "")).toEqual({
      groupId: null,
      to: "/admin",
    });
  });

  it.each([
    ["/admin/audit", "system", "/admin/audit"],
    ["/admin/auctions/abc", "lots-and-sales", "/admin/auctions"],
    ["/admin/error-reporting", "system", "/admin/error-reports"],
    ["/admin/users", "people", "/admin/users"],
  ])("maps %s to its group and entry", (pathname, groupId, to) => {
    expect(findActiveAdminNav(pathname, "")).toEqual({ groupId, to });
  });

  it("highlights Payouts, not Finance, on the payouts tab", () => {
    expect(
      findActiveAdminNav("/admin/finance", "?tab=payouts&view=paid")
    ).toEqual({ groupId: "money", to: "/admin/finance?tab=payouts" });
    expect(findActiveAdminNav("/admin/finance", "")).toEqual({
      groupId: "money",
      to: "/admin/finance",
    });
  });

  it("highlights Invoices on its tab and on one invoice's page", () => {
    const invoices = { groupId: "money", to: "/admin/finance?tab=invoices" };
    expect(findActiveAdminNav("/admin/finance", "?tab=invoices")).toEqual(
      invoices
    );
    expect(findActiveAdminNav("/admin/finance/invoices/doc_1", "")).toEqual(
      invoices
    );
  });

  it("highlights Accounting on the accounting tab", () => {
    expect(findActiveAdminNav("/admin/finance", "?tab=accounting")).toEqual({
      groupId: "money",
      to: "/admin/finance?tab=accounting",
    });
  });

  it("matches nothing for a page outside the menu", () => {
    expect(findActiveAdminNav("/admin/unknown", "")).toEqual({
      groupId: null,
      to: null,
    });
  });
});

describe("useAdminNavState", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("opens the group of the current page", () => {
    const { result } = renderHook(() => useAdminNavState("/admin/fees", ""));
    expect(result.current.openGroup).toBe("money");
  });

  it("on Today restores the last expanded group", () => {
    window.localStorage.setItem(KEY, "people");
    const { result } = renderHook(() => useAdminNavState("/admin", ""));
    expect(result.current.openGroup).toBe("people");
  });

  it("ignores a stored value that is not a group", () => {
    window.localStorage.setItem(KEY, "nonsense");
    const { result } = renderHook(() => useAdminNavState("/admin", ""));
    expect(result.current.openGroup).toBeNull();
  });

  it("a page's group wins over the remembered one", () => {
    window.localStorage.setItem(KEY, "people");
    const { result } = renderHook(() => useAdminNavState("/admin/audit", ""));
    expect(result.current.openGroup).toBe("system");
  });

  it("expands one group at a time and remembers the choice", () => {
    const { result } = renderHook(() => useAdminNavState("/admin", ""));
    act(() => {
      result.current.toggleGroup("content");
    });
    expect(result.current.openGroup).toBe("content");
    expect(window.localStorage.getItem(KEY)).toBe("content");
    act(() => {
      result.current.toggleGroup("money");
    });
    expect(result.current.openGroup).toBe("money");
    act(() => {
      result.current.toggleGroup("money");
    });
    expect(result.current.openGroup).toBeNull();
    expect(window.localStorage.getItem(KEY)).toBeNull();
  });

  it("opens the new page's group when the URL changes", () => {
    const { result, rerender } = renderHook(
      ({ path }) => useAdminNavState(path, ""),
      { initialProps: { path: "/admin" } }
    );
    expect(result.current.openGroup).toBeNull();
    rerender({ path: "/admin/legal" });
    expect(result.current.openGroup).toBe("content");
  });

  it("still works when storage is blocked", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    vi.spyOn(Storage.prototype, "removeItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    const { result } = renderHook(() => useAdminNavState("/admin", ""));
    expect(result.current.openGroup).toBeNull();
    act(() => {
      result.current.toggleGroup("system");
    });
    expect(result.current.openGroup).toBe("system");
    act(() => {
      result.current.toggleGroup("system");
    });
    expect(result.current.openGroup).toBeNull();
  });
});
