import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { WaitingInvoices } from "./WaitingInvoices";

const loadMore = vi.fn();
let page: { results: unknown[]; status: string };

vi.mock("convex/react", () => ({
  usePaginatedQuery: () => ({ ...page, loadMore }),
  useMutation: () => vi.fn(),
}));

describe("WaitingInvoices paging", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("loads on when a page is empty but more remain", () => {
    page = { results: [], status: "CanLoadMore" };
    const { container } = render(<WaitingInvoices enabled />);

    expect(loadMore).toHaveBeenCalledWith(20);
    expect(container).not.toBeEmptyDOMElement();
  });

  it("stays visible while that page loads, without asking again", () => {
    page = { results: [], status: "LoadingMore" };
    const { container } = render(<WaitingInvoices enabled />);

    expect(loadMore).not.toHaveBeenCalled();
    expect(container).not.toBeEmptyDOMElement();
  });

  it("is hidden only when nothing is left to load", () => {
    page = { results: [], status: "Exhausted" };
    const { container } = render(<WaitingInvoices enabled />);

    expect(container).toBeEmptyDOMElement();
    expect(loadMore).not.toHaveBeenCalled();
    expect(screen.queryByRole("heading")).toBeNull();
  });
});
