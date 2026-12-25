import type { ReactNode } from "react";
import { render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";

import { AdminRoute } from "@/components/admin/AdminRoute";
import { useUserProfile } from "@/hooks/useUserProfile";
import AdminFinance from "@/pages/admin/AdminFinance";

const mutation = vi.fn();
const query = vi.fn();
vi.mock("convex/react", () => ({
  useConvex: () => ({ mutation, query }),
  useMutation: () => vi.fn(),
}));
vi.mock("@/lib/auth-client", () => ({
  useSession: () => ({ data: { user: {} }, isPending: false }),
}));
vi.mock("@/hooks/useUserProfile", () => ({ useUserProfile: vi.fn() }));
vi.mock("@/components/admin/AdminLayout", () => ({
  AdminLayout: ({ children }: { children: ReactNode }) => <>{children}</>,
}));
vi.mock("@/components/admin/FinanceTab", () => ({ FinanceTab: () => null }));
vi.mock("@/components/admin/payouts/PayoutsPanel", () => ({
  PayoutsPanel: () => null,
}));

const openAs = (role: string) => {
  vi.mocked(useUserProfile).mockReturnValue({
    profile: { role },
  } as ReturnType<typeof useUserProfile>);
  render(
    <MemoryRouter initialEntries={["/admin/finance?tab=accounting"]}>
      <Routes>
        <Route element={<AdminRoute />}>
          <Route path="/admin/finance" element={<AdminFinance />} />
        </Route>
      </Routes>
    </MemoryRouter>
  );
};

describe("Accounting access", () => {
  it.each(["buyer", "seller"])("keeps a %s out", (role) => {
    openAs(role);
    expect(screen.getByText("Access Denied")).toBeInTheDocument();
    expect(screen.queryByText("Downloads (CSV)")).not.toBeInTheDocument();
    expect(mutation).not.toHaveBeenCalled();
    expect(query).not.toHaveBeenCalled();
  });

  it("opens for an admin", () => {
    openAs("admin");
    expect(screen.getByText("Downloads (CSV)")).toBeInTheDocument();
  });
});
