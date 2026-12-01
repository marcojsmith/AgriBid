import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { api } from "convex/_generated/api";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  countsFor,
  makeListingRow,
  mockupRows,
} from "@/components/my-listings/fixtures";
import { showToast } from "@/components/ds/showToast";
import { fnName, renderWithFixtures } from "@/test/renderWithFixtures";
import type { Answers } from "@/pages/fixtureClient";

import MyListings from "./MyListings";

vi.mock("@/components/ds/showToast", () => ({ showToast: vi.fn() }));

const NOW = Date.now();
const LIST = fnName(api.myListings.listMyLots);
const GET_LOT = fnName(api.myListings.getMyLot);
const COUNTS = fnName(api.myListings.getMyListingCounts);
const BUSINESS = fnName(api.admin.getBusinessInfo);
const SETTINGS = fnName(api.sell.getSellSettings);

/**
 * Business info with (or without) the AgriBid WhatsApp number.
 *
 * @param whatsapp - The number, or null
 * @returns The answer
 */
function business(whatsapp: string | null) {
  return {
    businessName: "AgriBid",
    businessDescription: null,
    streetAddress: null,
    addressLocality: null,
    addressCountry: null,
    postalCode: null,
    telephone: null,
    email: null,
    website: null,
    logoUrl: null,
    sameAs: null,
    registrationNo: null,
    vatNo: null,
    whatsapp,
  };
}

/**
 * Renders the page.
 *
 * @param answers - Query answers
 * @param url - Starting URL
 * @param state - Router state
 * @returns The spies
 */
function renderPage(
  answers: Answers,
  url = "/dashboard/listings",
  state?: unknown
) {
  return renderWithFixtures({
    path: "/dashboard/listings",
    element: <MyListings />,
    url,
    state,
    answers: { [BUSINESS]: business("+27 83 700 0000"), ...answers },
  });
}

/**
 * Answers for a board of rows.
 *
 * @param rows - The rows the list returns
 * @param totalAll - Override the All count
 * @param hasMore - Whether the list has more
 * @returns The answers
 */
function board(
  rows = mockupRows(NOW, null),
  totalAll?: number,
  hasMore = false
): Answers {
  return {
    [COUNTS]: countsFor(mockupRows(NOW, null), totalAll),
    [LIST]: { rows, hasMore, limitReached: false, minPhotos: 8 },
  };
}

describe("MyListings", () => {
  beforeEach(() => {
    vi.mocked(showToast).mockClear();
  });

  it("shows a skeleton while the counts load", () => {
    renderPage({});
    expect(
      screen.getByRole("status", { name: "Loading your lots" })
    ).toBeInTheDocument();
  });

  it("opens on To do and groups the lots under what the seller must do", () => {
    const todo = mockupRows(NOW, null).slice(0, 3);
    const { argsOf } = renderPage(board(todo));
    expect(argsOf(LIST).at(-1)).toEqual({ filter: "todo", limit: 20 });
    expect(screen.getByRole("tab", { name: /^To do/ })).toHaveAttribute(
      "aria-selected",
      "true"
    );
    const headings = screen
      .getAllByRole("heading", { level: 2 })
      .map((h) => h.textContent);
    expect(headings).toEqual(["Your decision", "Not approved", "Drafts"]);
    expect(
      screen.getByRole("link", { name: "Review top bid" })
    ).toHaveAttribute("href", "/dashboard/listings/lot_jx110/review");
    expect(
      screen.getByRole("link", { name: "Edit and send again" })
    ).toHaveAttribute("href", "/sell?edit=lot_landini135");
    expect(screen.getByRole("link", { name: "Continue" })).toHaveAttribute(
      "href",
      "/sell?edit=lot_jx45t"
    );
    expect(screen.getByText("Under consideration")).toBeInTheDocument();
    expect(screen.queryByText("Not approved", { selector: "span" })).toBeNull();
    expect(
      screen.getByRole("link", { name: "Sell equipment" })
    ).toHaveAttribute("href", "/sell?new=1");
    // Up to 12 lots: no dealer tools.
    expect(screen.queryByRole("searchbox")).toBeNull();
  });

  it("keeps the line breaks in a Not approved reason", () => {
    const reason =
      "Replace the blurred hour-meter photo.\nAdd the cab interior.";
    const rows = [
      makeListingRow({
        lotId: "lot_returned" as never,
        title: "Landini Landpower 135",
        status: "rejected",
        rejectionReason: reason,
        canResubmit: true,
      }),
    ];
    renderPage({ ...board(rows), [COUNTS]: countsFor(rows) });
    const text = screen.getByText((_, el) => el?.textContent === reason, {
      selector: "p",
    });
    expect(text).toHaveClass("whitespace-pre-wrap");
  });

  it("follows ?filter= and puts a new filter in the URL", () => {
    const { argsOf } = renderPage(board(), "/dashboard/listings?filter=closed");
    expect(argsOf(LIST).at(-1)).toMatchObject({ filter: "closed" });
    fireEvent.click(screen.getByRole("tab", { name: /^In progress/ }));
    expect(screen.getByTestId("where")).toHaveTextContent(
      "/dashboard/listings?filter=progress"
    );
  });

  it("shows every group on All, with relist through WhatsApp", () => {
    renderPage(board(), "/dashboard/listings?filter=all");
    expect(
      screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent)
    ).toEqual([
      "Your decision",
      "Not approved",
      "Drafts",
      "In a sale",
      "Waiting for approval",
      "Approved",
      "Sold",
      "Unsold",
    ]);
    const relist = screen.getByRole("link", { name: "Relist" });
    expect(relist.getAttribute("href")).toMatch(
      /^https:\/\/wa\.me\/27837000000\?text=Hi%20AgriBid/
    );
    expect(screen.getAllByRole("link", { name: "View lot" })).toHaveLength(2);
    expect(screen.getAllByRole("link", { name: "Sale details" })).toHaveLength(
      2
    );
    expect(screen.getByText("Waiting for a sale")).toBeInTheDocument();
    expect(screen.getByText("Collection arranged")).toBeInTheDocument();
    expect(screen.getByText("Collection after payment")).toBeInTheDocument();
  });

  it("hides Relist when no WhatsApp number is set", () => {
    renderPage(
      { ...board(), [BUSINESS]: business(null) },
      "/dashboard/listings?filter=closed"
    );
    expect(screen.queryByRole("link", { name: "Relist" })).toBeNull();
  });

  it("welcomes a first-time seller with one Sell equipment action", () => {
    renderPage({
      [COUNTS]: { all: 0, todo: 0, progress: 0, closed: 0, capped: false },
      [LIST]: { rows: [], hasMore: false, limitReached: false, minPhotos: 8 },
    });
    expect(screen.getByText("No lots yet")).toBeInTheDocument();
    expect(
      screen.getAllByRole("link", { name: "Sell equipment" })
    ).toHaveLength(1);
    expect(screen.queryByRole("tablist")).toBeNull();
  });

  it("says when a filter is empty", () => {
    renderPage(
      {
        [COUNTS]: { all: 1, todo: 1, progress: 0, closed: 0, capped: false },
        [LIST]: { rows: [], hasMore: false, limitReached: false, minPhotos: 8 },
      },
      "/dashboard/listings?filter=closed"
    );
    expect(screen.getByText("Nothing in Closed.")).toBeInTheDocument();
  });

  it("lands from Sell with the banner, the sent lot first and every pill", () => {
    const rows = [
      makeListingRow({ lotId: "lot_draft" as never, title: "Case JX45T" }),
      makeListingRow({
        lotId: "lot_sent" as never,
        title: "New Holland T6070",
        status: "pending_review",
        startingPrice: 400_000,
        reservePrice: 450_000,
      }),
    ];
    renderPage(
      {
        ...board(rows),
        [COUNTS]: countsFor(rows),
        [SETTINGS]: { approvalBusinessDays: 2 },
      },
      "/dashboard/listings",
      { sentForApproval: true, lotId: "lot_sent" }
    );
    expect(screen.getByText("Sent for approval")).toBeInTheDocument();
    expect(
      screen.getByText(
        "We check it within 2 business days and tell you here. Then we add it to the next sale."
      )
    ).toBeInTheDocument();
    const articles = screen.getAllByRole("article");
    expect(articles[0]).toHaveAccessibleName("New Holland T6070");
    expect(
      within(articles[0]).getByText("Waiting for approval")
    ).toBeInTheDocument();
    expect(within(articles[1]).getByText("Draft")).toBeInTheDocument();
    // The just-sent view's draft action is the filled one.
    expect(screen.getByRole("link", { name: "Continue" })).toHaveAttribute(
      "data-variant",
      "default"
    );
    expect(
      screen.getByRole("link", { name: "Sell another machine" })
    ).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Sell equipment" })).toBeNull();
    expect(screen.getByRole("tab", { name: /^All/ })).toHaveAttribute(
      "aria-selected",
      "true"
    );
  });

  it("says the review time is unknown until the setting loads", () => {
    renderPage(board([]), "/dashboard/listings", { sentForApproval: true });
    expect(
      screen.getByText(
        "We check it and tell you here. Then we add it to the next sale."
      )
    ).toBeInTheDocument();
  });

  it("gives a dealer search, sort, the table header and Show more", async () => {
    const rows = mockupRows(NOW, null).slice(0, 6);
    const { argsOf } = renderPage(
      board(rows, 60, true),
      "/dashboard/listings?filter=all"
    );
    expect(screen.getByText("Sale activity")).toBeInTheDocument();
    expect(screen.getByText("Showing 6 of 60 lots")).toBeInTheDocument();
    // Flat list: every row wears its pill.
    expect(screen.getByText("Not approved")).toBeInTheDocument();
    expect(argsOf(LIST).at(-1)).toEqual({
      filter: "all",
      limit: 20,
      sort: "attention",
    });

    fireEvent.click(screen.getByRole("button", { name: "Show more" }));
    expect(argsOf(LIST).at(-1)).toMatchObject({ limit: 40 });

    fireEvent.change(screen.getByRole("combobox"), {
      target: { value: "newest" },
    });
    expect(screen.getByTestId("where")).toHaveTextContent("sort=newest");
    expect(argsOf(LIST).at(-1)).toMatchObject({ sort: "newest", limit: 20 });

    fireEvent.change(screen.getByRole("combobox"), {
      target: { value: "attention" },
    });
    expect(screen.getByTestId("where")).not.toHaveTextContent("sort=");

    fireEvent.change(screen.getByRole("searchbox"), {
      target: { value: "deere" },
    });
    await waitFor(() => {
      expect(screen.getByTestId("where")).toHaveTextContent("q=deere");
    });
    expect(argsOf(LIST).at(-1)).toMatchObject({ search: "deere" });
    expect(screen.getByText("Showing 6 lots")).toBeInTheDocument();

    fireEvent.change(screen.getByRole("searchbox"), { target: { value: " " } });
    await waitFor(() => {
      expect(screen.getByTestId("where")).not.toHaveTextContent("q=");
    });
  });

  it("stops offering Show more once the list is at its limit", () => {
    const rows = mockupRows(NOW, null).slice(0, 6);
    renderPage(
      {
        ...board(rows, 260, true),
        [LIST]: { rows, hasMore: true, limitReached: true, minPhotos: 8 },
      },
      "/dashboard/listings?filter=all"
    );
    expect(screen.queryByRole("button", { name: "Show more" })).toBeNull();
    expect(
      screen.getByText("Search or pick a filter to find the rest.")
    ).toBeInTheDocument();
  });

  it("shows the lot just sent even when it is not among the loaded rows", () => {
    const rows = [
      makeListingRow({ lotId: "lot_draft" as never, title: "Case JX45T" }),
    ];
    const sentRow = makeListingRow({
      lotId: "lot_sent" as never,
      title: "New Holland T6070",
      status: "pending_review",
    });
    const { argsOf } = renderPage(
      {
        ...board(rows),
        [COUNTS]: countsFor([...rows, sentRow]),
        [SETTINGS]: { approvalBusinessDays: 2 },
        [GET_LOT]: sentRow,
      },
      "/dashboard/listings",
      { sentForApproval: true, lotId: "lot_sent" }
    );
    expect(argsOf(GET_LOT).at(-1)).toEqual({ lotId: "lot_sent" });
    const articles = screen.getAllByRole("article");
    expect(articles).toHaveLength(2);
    expect(articles[0]).toHaveAccessibleName("New Holland T6070");
  });

  it("says when a search finds nothing", () => {
    renderPage({ ...board([], 60) }, "/dashboard/listings?filter=all&q=zzz");
    expect(screen.getByText("No lots match your search.")).toBeInTheDocument();
  });

  it("withdraws a lot from review after confirming, back to Drafts", async () => {
    const { mutation } = renderPage(
      board(),
      "/dashboard/listings?filter=progress"
    );
    fireEvent.click(screen.getByRole("button", { name: "Withdraw" }));
    const sheet = await screen.findByRole("dialog", {
      name: "Withdraw from review?",
    });
    expect(
      within(sheet).getByText(
        "New Holland T6070 moves back to Draft. Your photos and details are saved."
      )
    ).toBeInTheDocument();
    fireEvent.click(
      within(sheet).getByRole("button", { name: "Withdraw lot" })
    );
    await waitFor(() => {
      expect(
        screen.getByText("Withdrawn. Saved as a draft.")
      ).toBeInTheDocument();
    });
    expect(mutation.mock.calls[0]?.[1]).toEqual({ lotId: "lot_t6070" });
    await waitFor(() => {
      expect(screen.getByTestId("where")).toHaveTextContent("?filter=todo");
    });
  });

  it("keeps the lot in review when the seller changes their mind", async () => {
    const { mutation } = renderPage(
      board(),
      "/dashboard/listings?filter=progress"
    );
    fireEvent.click(screen.getByRole("button", { name: "Withdraw" }));
    const sheet = await screen.findByRole("dialog");
    fireEvent.click(
      within(sheet).getByRole("button", { name: "Keep in review" })
    );
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    expect(mutation).not.toHaveBeenCalled();
  });

  it("shows the server's words when a withdraw fails", async () => {
    const { mutation } = renderPage(
      board(),
      "/dashboard/listings?filter=progress"
    );
    mutation.mockRejectedValueOnce(new Error("It was just approved."));
    fireEvent.click(screen.getByRole("button", { name: "Withdraw" }));
    const sheet = await screen.findByRole("dialog");
    fireEvent.click(
      within(sheet).getByRole("button", { name: "Withdraw lot" })
    );
    await waitFor(() => {
      expect(showToast).toHaveBeenCalledWith("It was just approved.", "error");
    });
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });
});
