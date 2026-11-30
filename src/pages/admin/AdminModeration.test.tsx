import React from "react";
import {
  render,
  screen,
  waitFor,
  fireEvent,
  within,
} from "@testing-library/react";
import { describe, it, expect, vi, beforeEach, type Mock } from "vitest";
import { BrowserRouter } from "react-router-dom";
import { useQuery, useMutation } from "convex/react";
import { ConvexError } from "convex/values";
import { toast } from "sonner";

import AdminModeration from "./AdminModeration";

vi.mock("@/components/admin/AdminLayout", () => ({
  AdminLayout: ({
    children,
    title,
    subtitle,
  }: {
    children: React.ReactNode;
    title: string;
    subtitle: string;
  }) => (
    <div data-testid="admin-layout">
      <h1>{title}</h1>
      <h2>{subtitle}</h2>
      {children}
    </div>
  ),
}));

// Mock convex hooks
vi.mock("convex/react", () => ({
  useQuery: vi.fn(),
  useMutation: vi.fn(),
}));

// Mock sonner toast
vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
  },
}));

// Mock useNavigate
const mockNavigate = vi.fn();
vi.mock("react-router-dom", async () => {
  const actual = await vi.importActual("react-router-dom");
  return {
    ...actual,
    useNavigate: () => mockNavigate,
  };
});

// Mock api
vi.mock("convex/_generated/api", () => ({
  api: {
    auctions: {
      getPendingLots: "auctions:getPendingLots",
      getAllPendingFlags: "auctions:getAllPendingFlags",
      mutations: {
        publish: {
          dismissFlag: "auctions/mutations/publish:dismissFlag",
        },
      },
    },
    lots: {
      mutations: {
        lifecycle: {
          approveLot: "lots/mutations/lifecycle:approveLot",
          rejectLot: "lots/mutations/lifecycle:rejectLot",
        },
      },
    },
    profileFlags: {
      getAllPendingProfileFlags: "profileFlags:getAllPendingProfileFlags",
      reviewProfileFlag: "profileFlags:reviewProfileFlag",
    },
    admin: {
      getAdminStats: "admin:getAdminStats",
    },
    errors: {
      submitErrorReport: "errors:submitErrorReport",
    },
  },
}));

const mockPendingAuctions = [
  {
    _id: "a1",
    title: "Tractor 2024",
    submittedAt: 1_764_000_000_000,
    year: 2024,
    make: "John Deere",
    location: "Iowa",
    startingPrice: 50000,
    categoryName: "Tractors",
    conditionChecklist: {
      engine: true,
      hydraulics: true,
      tires: false,
      serviceHistory: true,
    },
    images: { front: "tractor.jpg" },
  },
  {
    _id: "a3",
    title: "Old Plow",
    year: 1990,
    make: "Generic",
    location: "Ohio",
    startingPrice: 1000,
    // categoryName missing
    conditionChecklist: {
      engine: false,
      // hydraulics missing
      tires: true,
      serviceHistory: false,
    },
    images: [], // empty legacy images
  },
];

const mockPendingFlags = [
  {
    _id: "f1",
    lotId: "a2",
    lotTitle: "Flagged Harvester",
    reporterName: "Alice Reporter",
    reason: "misleading",
    details: "The price is too low for this model.",
    createdAt: Date.now(),
  },
];

const mockPendingProfileFlags = [
  {
    _id: "pf1",
    reportedUserId: "u_reported",
    reporterId: "u_reporter",
    reportedUserName: "Barend Smit",
    reporterName: "Alice Reporter",
    reason: "fake_account",
    details: "This account is impersonating a known dealer.",
    status: "pending",
    createdAt: Date.now(),
  },
];

describe("AdminModeration Page", () => {
  const mockApproveMutation = vi.fn();
  const mockRejectMutation = vi.fn();
  const mockDismissFlagMutation = vi.fn();
  const mockReviewProfileFlagMutation = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();

    // Default mock implementations
    (useQuery as Mock).mockImplementation((apiPath) => {
      if (apiPath === "auctions:getPendingLots")
        return { items: mockPendingAuctions, isTruncated: false };
      if (apiPath === "auctions:getAllPendingFlags")
        return { items: mockPendingFlags, isTruncated: false };
      if (apiPath === "profileFlags:getAllPendingProfileFlags")
        return mockPendingProfileFlags;
      if (apiPath === "admin:getAdminStats")
        return { totalUsers: 100, pendingReview: 5, liveUsers: 10 };
      return undefined;
    });

    (useMutation as Mock).mockImplementation((apiPath) => {
      if (apiPath === "lots/mutations/lifecycle:approveLot")
        return mockApproveMutation;
      if (apiPath === "lots/mutations/lifecycle:rejectLot")
        return mockRejectMutation;
      if (apiPath === "auctions/mutations/publish:dismissFlag")
        return mockDismissFlagMutation;
      if (apiPath === "profileFlags:reviewProfileFlag")
        return mockReviewProfileFlagMutation;
      return vi.fn();
    });
  });

  const renderPage = () =>
    render(
      <BrowserRouter>
        <AdminModeration />
      </BrowserRouter>
    );

  it("renders loading state when queries are undefined", () => {
    (useQuery as Mock).mockImplementation((apiPath) => {
      if (apiPath === "auctions:getPendingLots") return undefined;
      if (apiPath === "auctions:getAllPendingFlags") return undefined;
      return undefined;
    });
    renderPage();
    expect(
      screen.getByRole("status", { name: /loading/i })
    ).toBeInTheDocument();
  });

  it("renders empty state when there are no pending auctions or flags", () => {
    (useQuery as Mock).mockImplementation((apiPath) => {
      if (apiPath === "auctions:getPendingLots")
        return { items: [], isTruncated: false };
      if (apiPath === "auctions:getAllPendingFlags")
        return { items: [], isTruncated: false };
      if (apiPath === "profileFlags:getAllPendingProfileFlags") return [];
      if (apiPath === "admin:getAdminStats")
        return { totalUsers: 100, pendingReview: 0, liveUsers: 10 };
      return undefined;
    });
    renderPage();
    expect(screen.getByText(/Queue is Clear/i)).toBeInTheDocument();
    expect(
      screen.getByText(/All pending auctions have been reviewed/i)
    ).toBeInTheDocument();
  });

  it("renders pending auctions and flagged listings", () => {
    renderPage();
    expect(screen.getByText("Tractor 2024")).toBeInTheDocument();
    expect(screen.getByText("Old Plow")).toBeInTheDocument();
    expect(screen.getByText("Flagged Harvester")).toBeInTheDocument();
    expect(screen.getAllByText(/Alice Reporter/).length).toBeGreaterThan(0);

    // Check condition items for Tractor 2024
    const tractorCard = screen.getByText("Tractor 2024").closest(".group");
    expect(tractorCard).not.toBeNull();
    expect(
      within(tractorCard as HTMLElement).getAllByText("Pass")
    ).toHaveLength(3); // Engine, Hydraulics, History
    expect(
      within(tractorCard as HTMLElement).getAllByText("Fail")
    ).toHaveLength(1); // Tires

    // Check for "Unknown" category when missing
    expect(screen.getByText("Unknown")).toBeInTheDocument();

    // Check for N/A in condition items for Old Plow
    const oldPlowCard = screen.getByText("Old Plow").closest(".group");
    expect(oldPlowCard).not.toBeNull();
    expect(within(oldPlowCard as HTMLElement).getAllByText("N/A")).toHaveLength(
      1
    ); // Hydraulics missing
  });

  it("marks capped moderation queue badge counts as truncated", () => {
    (useQuery as Mock).mockImplementation((apiPath) => {
      if (apiPath === "auctions:getPendingLots") {
        return { items: mockPendingAuctions, isTruncated: true };
      }
      if (apiPath === "auctions:getAllPendingFlags") {
        return { items: mockPendingFlags, isTruncated: true };
      }
      if (apiPath === "profileFlags:getAllPendingProfileFlags") return [];
      return undefined;
    });

    renderPage();

    const flaggedHeader = screen.getByText("Flagged Listings").parentElement;
    const pendingHeader = screen.getByText("Pending Review").parentElement;
    if (!flaggedHeader || !pendingHeader) {
      throw new Error("Expected moderation queue section headers");
    }
    expect(within(flaggedHeader).getByText("1+")).toBeVisible();
    expect(within(pendingHeader).getByText("2+")).toBeVisible();
  });

  it("handles auction approval successfully", async () => {
    mockApproveMutation.mockResolvedValue({});
    renderPage();

    const approveButton = screen.getAllByRole("button", {
      name: /approve/i,
    })[0];
    fireEvent.click(approveButton);

    // The row's submittedAt goes along, so a lot changed since is refused.
    expect(mockApproveMutation).toHaveBeenCalledWith({
      lotId: "a1",
      submittedAt: 1_764_000_000_000,
    });
    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith("Lot approved");
    });
  });

  it("handles auction approval failure", async () => {
    mockApproveMutation.mockRejectedValue(new Error("Approval failed"));
    renderPage();

    const approveButton = screen.getAllByRole("button", {
      name: /approve/i,
    })[0];
    fireEvent.click(approveButton);

    expect(mockApproveMutation).toHaveBeenCalled();
    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith("Failed to approve lot");
    });
  });

  it("shows the server's reason when approval is refused", async () => {
    mockApproveMutation.mockRejectedValue(
      new ConvexError(
        "This lot changed since you opened it. Reload and review it again."
      )
    );
    renderPage();
    fireEvent.click(screen.getAllByRole("button", { name: /approve/i })[0]);
    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith(
        "This lot changed since you opened it. Reload and review it again."
      );
    });
  });

  it("handles auction rejection successfully", async () => {
    mockRejectMutation.mockResolvedValue({});
    renderPage();

    const rejectButton = screen.getAllByRole("button", { name: /reject/i })[0];
    fireEvent.click(rejectButton);

    // A reason is required before the lot can be marked not approved.
    const confirm = screen.getByRole("button", { name: "Not approved" });
    expect(confirm).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Reason"), {
      target: { value: "  The hour meter photo is unreadable.  " },
    });
    fireEvent.click(confirm);

    expect(mockRejectMutation).toHaveBeenCalledWith({
      lotId: "a1",
      reason: "The hour meter photo is unreadable.",
      submittedAt: 1_764_000_000_000,
    });
    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith(
        "Lot not approved. The seller can see why."
      );
    });
    await waitFor(() => {
      expect(
        screen.queryByRole("button", { name: "Not approved" })
      ).not.toBeInTheDocument();
    });
  });

  it("handles auction rejection failure", async () => {
    mockRejectMutation.mockRejectedValue(new Error("Rejection failed"));
    renderPage();

    const rejectButton = screen.getAllByRole("button", { name: /reject/i })[0];
    fireEvent.click(rejectButton);
    fireEvent.change(screen.getByLabelText("Reason"), {
      target: { value: "Blurry photos" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Not approved" }));

    expect(mockRejectMutation).toHaveBeenCalled();
    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith("Failed to reject lot");
    });
  });

  it("closes the not-approved dialog on cancel without rejecting", async () => {
    renderPage();
    fireEvent.click(screen.getAllByRole("button", { name: /reject/i })[0]);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => {
      expect(screen.queryByLabelText("Reason")).not.toBeInTheDocument();
    });
    expect(mockRejectMutation).not.toHaveBeenCalled();
  });

  it("handles flag dismissal successfully (with restoration)", async () => {
    mockDismissFlagMutation.mockResolvedValue({ auctionRestored: true });
    renderPage();

    const dismissButton = screen.getByRole("button", { name: /^dismiss$/i });
    fireEvent.click(dismissButton);

    // Should open AlertDialog
    const dialog = await screen.findByRole("alertdialog");
    expect(
      within(dialog).getByRole("heading", { name: "Dismiss Flag" })
    ).toBeInTheDocument();
    expect(within(dialog).getByText("Flagged Harvester")).toBeInTheDocument();

    const reasonInput = within(dialog).getByPlaceholderText(
      /Explain why this flag is being dismissed/i
    );
    fireEvent.change(reasonInput, { target: { value: "Valid listing" } });

    const confirmDismissButton = within(dialog).getByRole("button", {
      name: "Dismiss Flag",
    });
    fireEvent.click(confirmDismissButton);

    expect(mockDismissFlagMutation).toHaveBeenCalledWith({
      flagId: "f1",
      dismissalReason: "Valid listing",
    });
    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith(
        "Flag dismissed - lot restored to approved"
      );
    });
  });

  it("handles flag dismissal successfully (without restoration)", async () => {
    mockDismissFlagMutation.mockResolvedValue({ auctionRestored: false });
    renderPage();

    const dismissButton = screen.getByRole("button", { name: /^dismiss$/i });
    fireEvent.click(dismissButton);

    const dialog = await screen.findByRole("alertdialog");
    const confirmDismissButton = within(dialog).getByRole("button", {
      name: "Dismiss Flag",
    });
    fireEvent.click(confirmDismissButton);

    expect(mockDismissFlagMutation).toHaveBeenCalledWith({
      flagId: "f1",
      dismissalReason: undefined,
    });
    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith("Flag dismissed");
    });
  });

  it("handles flag dismissal failure", async () => {
    mockDismissFlagMutation.mockRejectedValue(new Error("Dismissal failed"));
    renderPage();

    const dismissButton = screen.getByRole("button", { name: /^dismiss$/i });
    fireEvent.click(dismissButton);

    const dialog = await screen.findByRole("alertdialog");
    const confirmDismissButton = within(dialog).getByRole("button", {
      name: "Dismiss Flag",
    });
    fireEvent.click(confirmDismissButton);

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith("Failed to dismiss flag");
    });
  });

  it("navigates to auction detail when 'View' or 'Details' is clicked", () => {
    renderPage();

    // From flagged auction
    const viewFlaggedButton = screen.getAllByRole("button", {
      name: /view/i,
    })[0];
    fireEvent.click(viewFlaggedButton);
    expect(mockNavigate).toHaveBeenCalledWith("/auction/a2");

    // From pending auction (ModerationCard has 'Details' button)
    const viewDetailsButton = screen.getAllByRole("button", {
      name: /details/i,
    })[0];
    fireEvent.click(viewDetailsButton);
    expect(mockNavigate).toHaveBeenCalledWith("/auction/a1");
  });

  it("closes dismiss dialog on cancel", async () => {
    renderPage();

    const dismissButton = screen.getByRole("button", { name: /^dismiss$/i });
    fireEvent.click(dismissButton);

    const dialog = await screen.findByRole("alertdialog");
    expect(
      within(dialog).getByRole("heading", { name: "Dismiss Flag" })
    ).toBeInTheDocument();

    const cancelButton = within(dialog).getByRole("button", {
      name: /cancel/i,
    });
    fireEvent.click(cancelButton);

    await waitFor(() => {
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    });
  });

  it("handles flag dismissal with empty reason (hits undefined branch)", async () => {
    mockDismissFlagMutation.mockResolvedValue({ auctionRestored: false });
    renderPage();

    const dismissButton = screen.getByRole("button", { name: /^dismiss$/i });
    fireEvent.click(dismissButton);

    const dialog = await screen.findByRole("alertdialog");
    const confirmDismissButton = within(dialog).getByRole("button", {
      name: "Dismiss Flag",
    });
    fireEvent.click(confirmDismissButton);

    await waitFor(() => {
      expect(mockDismissFlagMutation).toHaveBeenCalledWith(
        expect.objectContaining({ dismissalReason: undefined })
      );
    });
  });

  it("renders outline variant for unknown flag reasons", async () => {
    const unknownFlag = {
      _id: "flag3",
      lotId: "a1",
      reason: "unknown_reason",
      status: "pending",
      reporterName: "Reporter",
      lotTitle: "Auction",
      createdAt: Date.now(),
    };

    (useQuery as Mock).mockImplementation(
      (apiPath: string | { _path?: string } | undefined) => {
        // Handle both object and string paths
        const path = typeof apiPath === "string" ? apiPath : apiPath?._path;
        if (path === "auctions:getAllPendingFlags") {
          return { items: [unknownFlag], isTruncated: false };
        }
        if (path === "auctions:getPendingLots") {
          return { items: [], isTruncated: false };
        }
        return [];
      }
    );

    renderPage();

    // The badge should be rendered with the unknown reason text
    await waitFor(() => {
      expect(screen.getByText("unknown_reason")).toBeInTheDocument();
    });
  });

  describe("Reported Profiles section", () => {
    it("renders reported profile cards with reported user, reporter and reason", () => {
      renderPage();

      expect(screen.getByText("Reported Profiles")).toBeInTheDocument();
      expect(screen.getByText("Barend Smit")).toBeInTheDocument();
      expect(screen.getAllByText(/Alice Reporter/).length).toBeGreaterThan(0);
      // Retired reasons keep a readable label.
      expect(screen.getByText("Fake account (legacy)")).toBeInTheDocument();
      expect(
        screen.getByText("This account is impersonating a known dealer.")
      ).toBeInTheDocument();
    });

    it("marks a profile report as reviewed", async () => {
      mockReviewProfileFlagMutation.mockResolvedValue({ success: true });
      renderPage();

      fireEvent.click(screen.getByRole("button", { name: /mark reviewed/i }));

      const dialog = await screen.findByRole("alertdialog");
      expect(
        within(dialog).getByRole("heading", { name: "Review Profile Report" })
      ).toBeInTheDocument();
      expect(within(dialog).getByText("Barend Smit")).toBeInTheDocument();

      const confirmButton = within(dialog).getByRole("button", {
        name: "Mark Reviewed",
      });
      fireEvent.click(confirmButton);

      expect(mockReviewProfileFlagMutation).toHaveBeenCalledWith({
        flagId: "pf1",
        status: "reviewed",
        adminNotes: undefined,
      });
      await waitFor(() => {
        expect(toast.success).toHaveBeenCalledWith("Report marked as reviewed");
      });
    });

    it("dismisses a profile report with admin notes", async () => {
      mockReviewProfileFlagMutation.mockResolvedValue({ success: true });
      renderPage();

      fireEvent.click(screen.getByRole("button", { name: /dismiss report/i }));

      const dialog = await screen.findByRole("alertdialog");
      const notesInput = within(dialog).getByPlaceholderText(
        /Add any notes about this report/i
      );
      fireEvent.change(notesInput, {
        target: { value: "No violation found" },
      });

      const confirmButton = within(dialog).getByRole("button", {
        name: "Dismiss Report",
      });
      fireEvent.click(confirmButton);

      expect(mockReviewProfileFlagMutation).toHaveBeenCalledWith({
        flagId: "pf1",
        status: "dismissed",
        adminNotes: "No violation found",
      });
      await waitFor(() => {
        expect(toast.success).toHaveBeenCalledWith("Report dismissed");
      });
    });

    it("shows an error toast when updating a profile report fails", async () => {
      mockReviewProfileFlagMutation.mockRejectedValue(
        new Error("Update failed")
      );
      renderPage();

      fireEvent.click(screen.getByRole("button", { name: /mark reviewed/i }));

      const dialog = await screen.findByRole("alertdialog");
      const confirmButton = within(dialog).getByRole("button", {
        name: "Mark Reviewed",
      });
      fireEvent.click(confirmButton);

      await waitFor(() => {
        expect(toast.error).toHaveBeenCalledWith(
          "Failed to update report status"
        );
      });
    });

    it("closes the profile report dialog on cancel", async () => {
      renderPage();

      fireEvent.click(screen.getByRole("button", { name: /mark reviewed/i }));

      const dialog = await screen.findByRole("alertdialog");
      const cancelButton = within(dialog).getByRole("button", {
        name: /cancel/i,
      });
      fireEvent.click(cancelButton);

      await waitFor(() => {
        expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
      });
    });
  });
});
