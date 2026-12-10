import { render, screen, fireEvent } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";

import { AuditTab } from "./AuditTab";

const mockLogs = [
  {
    _id: "log-1",
    timestamp: Date.now(),
    adminId: "admin-123",
    action: "DELETE_USER",
    targetType: "user",
    targetId: "user-456",
    details: '{"reason": "spam"}',
  },
  {
    _id: "log-2",
    timestamp: Date.now(),
    adminId: "admin-789",
    action: "UPDATE_LISTING",
    targetType: "auction",
    targetId: "auction-101",
    details: null,
  },
];

const mockPaginatedResult = {
  page: mockLogs,
  isDone: true,
  continueCursor: "",
  totalCount: 2,
  pageStatus: null,
  splitCursor: null,
};

const { mockUseQuery } = vi.hoisted(() => ({
  mockUseQuery: vi.fn(),
}));

vi.mock("convex/react", () => ({
  useQuery: mockUseQuery,
}));

describe("AuditTab", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders loading state with table skeleton", () => {
    mockUseQuery.mockReturnValue(undefined);
    render(<AuditTab />);
    expect(screen.getByRole("table")).toBeInTheDocument();
    const skeletons = screen.getAllByTestId("skeleton-timestamp");
    expect(skeletons.length).toBe(5);
  });

  it("renders empty state when no logs", () => {
    mockUseQuery.mockReturnValue({
      page: [],
      isDone: true,
      continueCursor: "",
      totalCount: 0,
      pageStatus: null,
      splitCursor: null,
    });
    render(<AuditTab />);
    expect(screen.getByText("No audit logs found")).toBeInTheDocument();
  });

  it("renders audit logs table with data", () => {
    mockUseQuery.mockReturnValue(mockPaginatedResult);
    render(<AuditTab />);
    expect(screen.getByText("Delete user")).toBeInTheDocument();
    expect(screen.getByText("Update listing")).toBeInTheDocument();
  });

  it("shortens a long admin id and keeps the full id for screen readers", () => {
    mockUseQuery.mockReturnValue({
      page: [
        {
          _id: "log-3",
          timestamp: Date.now(),
          adminId: "user_11112222abcd",
          action: "TEST",
          targetType: "user",
          targetId: "user-1",
          details: null,
        },
      ],
      isDone: true,
      continueCursor: "",
      totalCount: 1,
      pageStatus: null,
      splitCursor: null,
    });
    render(<AuditTab />);
    expect(screen.getByText("user_111…abcd")).toBeInTheDocument();
    expect(screen.getByText("user_11112222abcd")).toHaveClass("sr-only");
  });

  it("shows the signed-in admin by name", () => {
    mockUseQuery.mockReturnValue({
      ...mockPaginatedResult,
      page: [mockLogs[0]],
    });
    render(
      <AuditTab currentAdmin={{ userId: "admin-123", name: "Marco Smith" }} />
    );
    expect(screen.getByText("Marco Smith")).toBeInTheDocument();
    // The id stays available to screen readers only.
    expect(screen.getByText("admin-123")).toHaveClass("sr-only");
  });

  it("displays target type and id", () => {
    mockUseQuery.mockReturnValue(mockPaginatedResult);
    render(<AuditTab />);
    expect(screen.getByText("user-456")).toBeInTheDocument();
    expect(screen.getByText(/^User/)).toBeInTheDocument();
  });

  it("hides an empty database target", () => {
    mockUseQuery.mockReturnValue({
      ...mockPaginatedResult,
      page: [
        {
          _id: "log-sys",
          timestamp: Date.now(),
          adminId: "SYSTEM",
          action: "weekly_reset",
          targetType: "database",
          targetId: undefined,
          details: null,
        },
      ],
    });
    render(<AuditTab />);
    expect(screen.queryByText(/database/i)).not.toBeInTheDocument();
    expect(screen.getByText("System")).toBeInTheDocument();
    expect(screen.getByText("Weekly reset")).toBeInTheDocument();
  });

  it("shows every action in one sentence case", () => {
    mockUseQuery.mockReturnValue({
      ...mockPaginatedResult,
      page: ["UPDATE_SETTING", "weekly_reset", "auction_early_closure"].map(
        (action, i) => ({
          _id: `log-${String(i)}`,
          timestamp: Date.now(),
          adminId: "admin-1",
          action,
          targetType: "settings",
          targetId: "x",
          details: null,
        })
      ),
    });
    render(<AuditTab />);
    expect(screen.getByText("Update setting")).toBeInTheDocument();
    expect(screen.getByText("Weekly reset")).toBeInTheDocument();
    expect(screen.getByText("Auction early closure")).toBeInTheDocument();
  });

  it("renders pagination controls when logs exist", () => {
    mockUseQuery.mockReturnValue(mockPaginatedResult);
    render(<AuditTab />);
    expect(screen.getByText("Previous")).toBeInTheDocument();
    expect(screen.getByText("Next")).toBeInTheDocument();
  });

  it("puts Reset in the filter row, not in the pager", () => {
    mockUseQuery.mockReturnValue(mockPaginatedResult);
    render(<AuditTab />);
    const reset = screen.getByRole("button", { name: "Reset" });
    const previous = screen.getByRole("button", { name: /previous/i });
    expect(reset.parentElement).not.toBe(previous.parentElement);
    expect(reset.parentElement).toHaveTextContent(/Showing 2 of 2 entries/);
  });

  it("disables Reset button when on last page (isDone)", () => {
    mockUseQuery.mockReturnValue(mockPaginatedResult);
    render(<AuditTab />);
    const resetButton = screen.getByText("Reset").closest("button");
    expect(resetButton).toBeDisabled();
  });

  it("shows entry count", () => {
    mockUseQuery.mockReturnValue(mockPaginatedResult);
    render(<AuditTab />);
    expect(screen.getByText(/Showing 2 of 2 entries/)).toBeInTheDocument();
  });

  it("renders JSON details in expandable format", () => {
    const resultWithJson = {
      page: [mockLogs[0]],
      isDone: true,
      continueCursor: "",
      totalCount: 1,
      pageStatus: null,
      splitCursor: null,
    };
    mockUseQuery.mockReturnValue(resultWithJson);
    render(<AuditTab />);
    expect(screen.getByText("View payload")).toBeInTheDocument();
  });

  it("shows dash for null details", () => {
    mockUseQuery.mockReturnValue(mockPaginatedResult);
    render(<AuditTab />);
    const cells = screen.getAllByText("—");
    expect(cells.length).toBeGreaterThan(0);
  });

  it("folds long plain-text details into an expandable full value", () => {
    const long = "word ".repeat(40).trim();
    mockUseQuery.mockReturnValue({
      ...mockPaginatedResult,
      page: [{ ...mockLogs[1], details: long }],
    });
    render(<AuditTab />);
    expect(screen.getByText(long)).toBeInTheDocument();
    expect(screen.getByText(/show full details/)).toBeInTheDocument();
  });

  it("formats invalid json details directly", () => {
    const invalidJsonLog = {
      ...mockLogs[0],
      details: "Invalid JSON string",
    };
    mockUseQuery.mockReturnValue({
      page: [invalidJsonLog],
      isDone: true,
      continueCursor: "",
      totalCount: 1,
      pageStatus: null,
      splitCursor: null,
    });
    render(<AuditTab />);
    expect(screen.getByText("Invalid JSON string")).toBeInTheDocument();
  });

  it("handles comprehensive pagination: next, previous, and reset", () => {
    // 1. Initial State
    mockUseQuery.mockReturnValue({
      page: mockLogs,
      isDone: false,
      continueCursor: "cursor-2",
      totalCount: 100,
      pageStatus: null,
      splitCursor: null,
    });
    const { rerender } = render(<AuditTab />);

    const nextButton = screen.getByRole("button", { name: /next/i });
    const prevButton = screen.getByRole("button", { name: /previous/i });
    const resetButton = screen.getByRole("button", { name: /reset/i });

    expect(nextButton).not.toBeDisabled();
    expect(prevButton).toBeDisabled();
    expect(resetButton).toBeDisabled();

    // 2. Click Next — component calls useQuery with cursor-2 (the continueCursor from initial load)
    fireEvent.click(nextButton);

    expect(mockUseQuery).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({
        paginationOpts: expect.objectContaining({
          cursor: "cursor-2",
        }) as Record<string, unknown>,
      })
    );

    // Mock query for second page
    mockUseQuery.mockReturnValue({
      page: mockLogs,
      isDone: false,
      continueCursor: "cursor-3",
      totalCount: 100,
      pageStatus: null,
      splitCursor: null,
    });
    rerender(<AuditTab />);

    expect(nextButton).not.toBeDisabled();
    expect(prevButton).not.toBeDisabled();
    expect(resetButton).not.toBeDisabled();

    // 3. Click Previous — component calls useQuery with null cursor (back to page 0)
    fireEvent.click(prevButton);

    expect(mockUseQuery).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({
        paginationOpts: expect.objectContaining({
          cursor: null,
        }) as Record<string, unknown>,
      })
    );

    // Mock query back to first page
    mockUseQuery.mockReturnValue({
      page: mockLogs,
      isDone: false,
      continueCursor: "cursor-2",
      totalCount: 100,
      pageStatus: null,
      splitCursor: null,
    });
    rerender(<AuditTab />);

    expect(nextButton).not.toBeDisabled();
    expect(prevButton).toBeDisabled();
    expect(resetButton).toBeDisabled();

    // 4. Click Next again and then Reset
    fireEvent.click(nextButton);
    mockUseQuery.mockReturnValue({
      page: mockLogs,
      isDone: false,
      continueCursor: "cursor-3",
      totalCount: 100,
      pageStatus: null,
      splitCursor: null,
    });
    rerender(<AuditTab />);

    expect(resetButton).not.toBeDisabled();
    fireEvent.click(resetButton);

    expect(mockUseQuery).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({
        paginationOpts: expect.objectContaining({
          cursor: null,
        }) as Record<string, unknown>,
      })
    );

    mockUseQuery.mockReturnValue({
      page: mockLogs,
      isDone: false,
      continueCursor: "cursor-2",
      totalCount: 100,
      pageStatus: null,
      splitCursor: null,
    });
    rerender(<AuditTab />);

    expect(prevButton).toBeDisabled();
    expect(resetButton).toBeDisabled();
  });
});
