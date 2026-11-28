import type { ReactNode } from "react";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { useMutation, usePaginatedQuery, useQuery } from "convex/react";
import { ConvexError } from "convex/values";
import { MemoryRouter } from "react-router-dom";
import { toast } from "sonner";
import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";

import AdminSellerBios from "./AdminSellerBios";

vi.mock("convex/react", () => ({
  usePaginatedQuery: vi.fn(),
  useQuery: vi.fn(),
  useMutation: vi.fn(),
}));
vi.mock("convex/_generated/api", () => ({
  api: {
    admin: {
      sellerBios: {
        listPendingBios: "bio:list",
        approveBio: "bio:approve",
        rejectBio: "bio:reject",
      },
    },
    sellers: { getSellerSlugByUserId: "sellers:slug" },
  },
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/components/admin/AdminLayout", () => ({
  AdminLayout: ({
    children,
    title,
  }: {
    children: ReactNode;
    title: string;
  }) => (
    <div>
      <h1>{title}</h1>
      {children}
    </div>
  ),
}));

const STALE =
  "The seller changed their text. Reload to review the new version.";

const withLive = {
  userId: "u1",
  publicName: "Du Toit Boerdery",
  bioPending: "We farm maize and run cattle near Bethlehem.",
  bioSubmittedAt: Date.UTC(2026, 10, 27, 10, 0),
  currentBio: "Family farm since 1962.",
};
const firstEdit = {
  userId: "u2",
  publicName: "Thandi N.",
  bioPending: "New seller here.",
  bioSubmittedAt: 1234,
  currentBio: undefined,
};

const mutations: Record<string, Mock> = {};

/**
 * Sets what the paginated list returns.
 *
 * @param results - The rows
 * @param status - The pagination status
 * @param loadMore - The load-more spy
 */
function setList(
  results: unknown[],
  status: "LoadingFirstPage" | "CanLoadMore" | "Exhausted" = "Exhausted",
  loadMore: Mock = vi.fn()
): void {
  (usePaginatedQuery as Mock).mockReturnValue({
    results,
    status,
    loadMore,
    isLoading: false,
  });
}

/** Renders the page inside a router. */
function renderPage(): void {
  render(
    <MemoryRouter>
      <AdminSellerBios />
    </MemoryRouter>
  );
}

/**
 * Opens the reject dialog for the first row.
 *
 * @returns The dialog element
 */
function openReject(): HTMLElement {
  fireEvent.click(screen.getAllByRole("button", { name: "Reject" })[0]);
  return screen.getByRole("dialog");
}

describe("AdminSellerBios", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    for (const key of ["bio:approve", "bio:reject"]) {
      mutations[key] = vi.fn().mockResolvedValue(null);
    }
    (useMutation as Mock).mockImplementation((ref: string) => mutations[ref]);
    (useQuery as Mock).mockReturnValue(null);
    setList([withLive]);
  });

  it("shows the live text and the pending text, labelled", () => {
    renderPage();

    expect(screen.getByText("Live text")).toBeInTheDocument();
    expect(screen.getByText("Family farm since 1962.")).toBeInTheDocument();
    expect(
      screen.getByText("New text, waiting for review")
    ).toBeInTheDocument();
    expect(
      screen.getByText("We farm maize and run cattle near Bethlehem.")
    ).toBeInTheDocument();
  });

  it("says nothing is live yet for a first About text", () => {
    setList([firstEdit]);
    renderPage();

    expect(screen.getByText("Nothing is live yet.")).toBeInTheDocument();
  });

  it("links the seller name to their page when they have one", () => {
    (useQuery as Mock).mockReturnValue("du-toit-boerdery");
    renderPage();

    expect(
      screen.getByRole("link", { name: "Du Toit Boerdery" })
    ).toHaveAttribute("href", "/sellers/du-toit-boerdery");
  });

  it("shows plain text when the seller has no public page", () => {
    renderPage();

    expect(screen.getByText("Du Toit Boerdery")).toBeInTheDocument();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });

  it("shows an empty state", () => {
    setList([]);
    renderPage();

    expect(
      screen.getByText("No About text waiting for review")
    ).toBeInTheDocument();
  });

  it("shows no rows while loading", () => {
    setList([], "LoadingFirstPage");
    renderPage();

    expect(
      screen.queryByText("No About text waiting for review")
    ).not.toBeInTheDocument();
  });

  it("loads more rows", () => {
    const loadMore = vi.fn();
    setList([withLive], "CanLoadMore", loadMore);
    renderPage();

    fireEvent.click(screen.getByRole("button", { name: "Load more" }));
    expect(loadMore).toHaveBeenCalledWith(25);
  });

  it("approves with the row's bioSubmittedAt", async () => {
    renderPage();

    fireEvent.click(screen.getByRole("button", { name: "Approve" }));

    await waitFor(() => {
      expect(mutations["bio:approve"]).toHaveBeenCalledWith({
        userId: "u1",
        bioSubmittedAt: withLive.bioSubmittedAt,
      });
    });
    expect(toast.success).toHaveBeenCalledWith("About text approved");
  });

  it("tells the admin to reload when the text changed under them", async () => {
    mutations["bio:approve"].mockRejectedValue(
      new ConvexError(
        "This About text changed since you opened it. Reload and review it again."
      )
    );
    renderPage();

    fireEvent.click(screen.getByRole("button", { name: "Approve" }));

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith(STALE);
    });
  });

  it("shows other approve errors as they are", async () => {
    mutations["bio:approve"].mockRejectedValue(
      new ConvexError("There is no About text waiting for review")
    );
    renderPage();

    fireEvent.click(screen.getByRole("button", { name: "Approve" }));

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith(
        "There is no About text waiting for review"
      );
    });
  });

  it("cannot act on a row with no submit time", () => {
    setList([{ ...withLive, bioSubmittedAt: undefined }]);
    renderPage();

    expect(screen.getByRole("button", { name: "Approve" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Reject" })).toBeDisabled();
  });

  it("explains that the seller sees the reason, and needs 3 to 300 characters", () => {
    renderPage();
    const dialog = openReject();
    const reject = within(dialog).getByRole("button", { name: "Reject text" });

    expect(
      within(dialog).getByText(/The seller sees this\./)
    ).toBeInTheDocument();
    expect(reject).toBeDisabled();

    const box = within(dialog).getByLabelText("Reason");
    fireEvent.change(box, { target: { value: "ab" } });
    expect(reject).toBeDisabled();
    expect(
      within(dialog).getByText("Give a reason of at least 3 characters.")
    ).toBeInTheDocument();

    fireEvent.change(box, { target: { value: "abc" } });
    expect(reject).toBeEnabled();

    fireEvent.change(box, { target: { value: "a".repeat(301) } });
    expect(reject).toBeDisabled();
    expect(
      within(dialog).getByText("Keep the reason to 300 characters or fewer.")
    ).toBeInTheDocument();
  });

  it("rejects with the trimmed reason and the row's bioSubmittedAt", async () => {
    renderPage();
    const dialog = openReject();

    fireEvent.change(within(dialog).getByLabelText("Reason"), {
      target: { value: "  Contains a phone number.  " },
    });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Reject text" })
    );

    await waitFor(() => {
      expect(mutations["bio:reject"]).toHaveBeenCalledWith({
        userId: "u1",
        reason: "Contains a phone number.",
        bioSubmittedAt: withLive.bioSubmittedAt,
      });
    });
    expect(toast.success).toHaveBeenCalledWith("About text rejected");
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
  });

  it("closes the dialog and says to reload when a reject is stale", async () => {
    mutations["bio:reject"].mockRejectedValue(
      new ConvexError(
        "This About text changed since you opened it. Reload and review it again."
      )
    );
    renderPage();
    const dialog = openReject();

    fireEvent.change(within(dialog).getByLabelText("Reason"), {
      target: { value: "Not suitable" },
    });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Reject text" })
    );

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith(STALE);
    });
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
  });

  it("keeps the dialog and the typed reason when a reject fails for another reason", async () => {
    mutations["bio:reject"].mockRejectedValue(new ConvexError("Network down"));
    renderPage();
    const dialog = openReject();

    fireEvent.change(within(dialog).getByLabelText("Reason"), {
      target: { value: "Not suitable" },
    });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Reject text" })
    );

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith("Network down");
    });
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(
      within(screen.getByRole("dialog")).getByLabelText("Reason")
    ).toHaveValue("Not suitable");
  });

  it("explains why a row without a submit time cannot be reviewed", () => {
    setList([{ ...withLive, bioSubmittedAt: undefined }]);
    renderPage();

    expect(screen.getByText(/no submit time/)).toBeInTheDocument();
  });

  it("does not reject when the dialog is cancelled", async () => {
    renderPage();
    const dialog = openReject();

    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    expect(mutations["bio:reject"]).not.toHaveBeenCalled();
  });
});
