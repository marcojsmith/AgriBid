import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { ConvexError } from "convex/values";
import { useMutation } from "convex/react";
import { toast } from "sonner";
import { describe, it, expect, vi, beforeEach, type Mock } from "vitest";

import type { AdminProfile } from "@/hooks/admin/useUserManagement";

import { SuspendUserDialog } from "./SuspendUserDialog";

vi.mock("convex/react", () => ({ useMutation: vi.fn() }));
vi.mock("convex/_generated/api", () => ({
  api: {
    admin: {
      suspension: {
        suspendUser: "suspension:suspend",
        restoreUser: "suspension:restore",
      },
    },
  },
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const user: AdminProfile = {
  _id: "p1" as AdminProfile["_id"],
  userId: "user1",
  name: "Thandi Nkosi",
  role: "buyer",
  createdAt: 0,
};

describe("SuspendUserDialog", () => {
  const suspend = vi.fn();
  const restore = vi.fn();
  const onClose = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    suspend.mockResolvedValue(null);
    restore.mockResolvedValue(null);
    (useMutation as Mock).mockImplementation((path: string) =>
      path === "suspension:suspend" ? suspend : restore
    );
  });

  const type = (value: string) => {
    fireEvent.change(screen.getByLabelText("Reason"), { target: { value } });
  };

  it("renders nothing without a user", () => {
    render(<SuspendUserDialog user={null} onClose={onClose} />);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("needs a reason, then suspends and closes", async () => {
    render(<SuspendUserDialog user={user} onClose={onClose} />);
    const confirm = screen.getByRole("button", { name: "Suspend account" });
    expect(confirm).toBeDisabled();
    type("   ");
    expect(confirm).toBeDisabled();

    type("Bids not honoured");
    fireEvent.click(confirm);

    await waitFor(() => {
      expect(onClose).toHaveBeenCalled();
    });
    expect(suspend).toHaveBeenCalledWith({
      userId: "user1",
      reason: "Bids not honoured",
    });
    expect(restore).not.toHaveBeenCalled();
    expect(toast.success).toHaveBeenCalledWith("Account suspended");
  });

  it("restores a suspended account", async () => {
    render(
      <SuspendUserDialog user={{ ...user, suspendedAt: 1 }} onClose={onClose} />
    );
    type("Resolved");
    fireEvent.click(screen.getByRole("button", { name: "Restore account" }));

    await waitFor(() => {
      expect(onClose).toHaveBeenCalled();
    });
    expect(restore).toHaveBeenCalledWith({
      userId: "user1",
      reason: "Resolved",
    });
    expect(toast.success).toHaveBeenCalledWith("Account restored");
  });

  it("keeps the dialog open and shows the server's message on failure", async () => {
    suspend.mockRejectedValue(
      new ConvexError("This account is already suspended.")
    );
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    render(<SuspendUserDialog user={user} onClose={onClose} />);
    type("Reason");
    fireEvent.click(screen.getByRole("button", { name: "Suspend account" }));

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith(
        "This account is already suspended."
      );
    });
    expect(onClose).not.toHaveBeenCalled();
  });

  it("closes on Cancel", () => {
    render(<SuspendUserDialog user={user} onClose={onClose} />);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onClose).toHaveBeenCalled();
  });
});
